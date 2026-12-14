/**
 * The setup script (spec Goal 3), run by hand as a superuser. It reads the server's state,
 * compares it with the closed list, and only then issues statements: one per difference, each
 * followed by one `change: ` line. It never drops anything, never changes the password of a
 * login that exists, and never grants anything outside the list. Last, it compares each login's
 * stored password with the one in its config, in this process, and fails on a mismatch.
 */
import pg from 'pg'
import {
  DATABASE_NAME,
  LOGIN_KEYS,
  LOGIN_NAMES,
  LOGINS,
  type LoginKey,
  type LoginName,
} from './constants'
import { ENV, superuserConnection, type SetupConfig } from './config'
import {
  connect,
  ident,
  literal,
  queryRows,
  type Queryable,
} from './connection'
import {
  diffDatabase,
  diffDefaultPrivileges,
  diffExtensions,
  diffLogins,
  diffMemberships,
  diffSchemas,
  diffSettings,
  expectedAttributeClause,
  type Deviation,
} from './deviations'
import {
  compareStoredPassword,
  isPrintableAscii,
  MAX_SCRAM_ITERATIONS,
  scramSha256Verifier,
} from './scram'

export class SetupError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SetupError'
  }
}

/** Why a login's stored password does not match the one in the config. */
export type PasswordMismatchReason =
  | { kind: 'different' }
  | { kind: 'none' }
  | { kind: 'not-scram' }
  | { kind: 'above-cap'; iterations: number }

export interface PasswordMismatch {
  key: LoginKey
  login: LoginName
  reason: PasswordMismatchReason
}

/** The variable that holds each login's password, for the mismatch lines. */
const PASSWORD_VARIABLE: Readonly<Record<LoginKey, string>> = {
  owner: ENV.ownerPassword,
  writer: ENV.writerPassword,
  reader: ENV.readerPassword,
}

function mismatchLine(key: LoginKey, reason: PasswordMismatchReason): string {
  const prefix = `password mismatch: ${LOGINS[key]}: `
  switch (reason.kind) {
    case 'different':
      return `${prefix}the stored password is different from ${PASSWORD_VARIABLE[key]}`
    case 'none':
      return `${prefix}no password is stored`
    case 'not-scram':
      return `${prefix}the stored password is not SCRAM-SHA-256`
    case 'above-cap':
      return `${prefix}the stored verifier has ${reason.iterations} iterations, above the cap of ${MAX_SCRAM_ITERATIONS}`
  }
}

/**
 * Thrown by runSetup, after every other repair and after its `change:` and count lines, when a
 * login's stored password does not match its config. Setup changed no password. `lines` are the
 * lines for stderr: one per mismatched login (owner, writer, reader order), then what to do.
 */
export class PasswordMismatchError extends SetupError {
  readonly lines: readonly string[]

  constructor(
    readonly mismatches: readonly PasswordMismatch[],
    /** The changes the run made before it failed, as in SetupResult. */
    readonly changes: readonly string[]
  ) {
    super(mismatchLines(mismatches).join('\n'))
    this.name = 'PasswordMismatchError'
    this.lines = mismatchLines(mismatches)
  }
}

function mismatchLines(mismatches: readonly PasswordMismatch[]): string[] {
  return [
    ...mismatches.map((m) => mismatchLine(m.key, m.reason)),
    'setup: no password was changed; rotate each password named above by hand (see "Rotating a password" in the package README)',
  ]
}

/**
 * Compare each login's stored password with its config, here in this process. The query
 * carries only the login names: neither a password nor a verifier is ever sent to the server,
 * so neither can reach its log. Returns the mismatches in owner, writer, reader order.
 */
async function passwordMismatches(
  db: Queryable,
  config: SetupConfig
): Promise<PasswordMismatch[]> {
  const rows = await queryRows<{ name: string; password: string | null }>(
    db,
    `SELECT rolname AS name, rolpassword AS password FROM pg_authid WHERE rolname = ANY($1::text[])`,
    [LOGIN_NAMES]
  )
  const mismatches: PasswordMismatch[] = []
  for (const key of LOGIN_KEYS) {
    const login = LOGINS[key]
    const row = rows.find((r) => r.name === login)
    if (!row) throw new SetupError(`internal: login ${login} does not exist`)
    const comparison = compareStoredPassword(
      row.password,
      config.passwords[key]
    )
    if (comparison.kind !== 'match')
      mismatches.push({ key, login, reason: comparison })
  }
  return mismatches
}

export interface SetupResult {
  /** The change lines, without the `change: ` prefix, in the order they were made. */
  changes: string[]
}

/**
 * Settings that, inside the login's transaction, keep its statement out of the server log, each
 * sent as its own query: statement logging, the statement on error, duration logging, sampled
 * duration logging, and the parse, rewrite and plan trees (which hold the statement's constants).
 */
const NO_STATEMENT_LOGGING = [
  `SET LOCAL log_statement = 'none'`,
  `SET LOCAL log_min_error_statement = 'panic'`,
  `SET LOCAL log_min_duration_statement = -1`,
  `SET LOCAL log_min_duration_sample = -1`,
  `SET LOCAL debug_print_parse = off`,
  `SET LOCAL debug_print_rewritten = off`,
  `SET LOCAL debug_print_plan = off`,
] as const

/**
 * Create one login with its password. This is the only statement that carries a password, and
 * it carries the SCRAM-SHA-256 verifier, never the clear password. It runs in its own
 * transaction that first turns off every way the statement could be logged (NO_STATEMENT_LOGGING,
 * one query each), so that not even the verifier reaches the server log, whether the statement
 * succeeds or fails. Whether a transaction is sampled for logging (log_transaction_sample_rate)
 * is decided when it starts, so that one is set to 0 for the session before BEGIN and reset
 * afterwards. On failure the transaction is rolled back and the error message is scrubbed of
 * the password and the verifier. Needs a superuser connection outside any transaction.
 */
export async function createLoginRole(
  db: Queryable,
  login: LoginName,
  clearPassword: string
): Promise<void> {
  if (!isPrintableAscii(clearPassword)) {
    throw new SetupError(
      `the password for ${login} must be non-empty printable ASCII`
    )
  }
  const verifier = scramSha256Verifier(clearPassword)
  const scrub = (text: string): string =>
    text
      .split(verifier)
      .join('[verifier]')
      .split(clearPassword)
      .join('[password]')
  await db.query('SET log_transaction_sample_rate = 0')
  try {
    await db.query('BEGIN')
    try {
      for (const statement of NO_STATEMENT_LOGGING) await db.query(statement)
      await db.query(
        `CREATE ROLE ${ident(login)} WITH ${expectedAttributeClause()} PASSWORD ${literal(verifier)}`
      )
      await db.query('COMMIT')
    } catch (error) {
      await db.query('ROLLBACK').catch(() => {})
      const message = error instanceof Error ? error.message : String(error)
      throw new SetupError(`could not create login ${login}: ${scrub(message)}`)
    }
  } finally {
    await db.query('RESET log_transaction_sample_rate')
  }
}

/** Fails unless the connected role is a superuser. Returns its name. */
export async function preflight(db: Queryable): Promise<string> {
  const [row] = await queryRows<{ name: string; superuser: boolean }>(
    db,
    `SELECT rolname AS name, rolsuper AS superuser FROM pg_roles WHERE rolname = current_user`
  )
  if (!row?.superuser) {
    throw new SetupError(
      `the connected role ${row?.name ?? '(unknown)'} is not a superuser; setup needs one`
    )
  }
  return row.name
}

function passwordProblems(config: SetupConfig): string[] {
  const problems: string[] = []
  if (!isPrintableAscii(config.superuser.password))
    problems.push('the superuser password must be non-empty printable ASCII')
  for (const key of LOGIN_KEYS) {
    if (!isPrintableAscii(config.passwords[key]))
      problems.push(
        `the password for ${LOGINS[key]} must be non-empty printable ASCII`
      )
  }
  return problems
}

/**
 * Make the server match the parts of the closed list that only a superuser can set: the three
 * logins (attributes, settings, memberships), the database (owner, rights), and inside it the
 * extension, the schema's rights and the default privileges. Prints each change through `log`
 * as `change: …`, and last `setup: no change` or `setup: N change(s)`. Then, if a login's
 * stored password does not match its config (different, none, not SCRAM-SHA-256, or a verifier
 * above MAX_SCRAM_ITERATIONS), throws PasswordMismatchError. It never changes a stored password.
 */
export async function runSetup(
  config: SetupConfig,
  log: (line: string) => void = () => {}
): Promise<SetupResult> {
  const problems = passwordProblems(config)
  if (problems.length > 0) throw new SetupError(problems.join('\n'))

  const changes: string[] = []
  const apply = async (
    connections: { maintenance: Queryable; database?: Queryable },
    deviations: Deviation[]
  ) => {
    for (const d of deviations) {
      if (!d.repair) continue
      if (d.repair.type === 'create-login') {
        const key = LOGIN_KEYS.find(
          (k) => LOGINS[k] === (d.repair as { login: LoginName }).login
        )
        if (!key) throw new SetupError(`unknown login ${d.repair.login}`)
        await createLoginRole(
          connections.maintenance,
          d.repair.login,
          config.passwords[key]
        )
      } else {
        const target =
          d.repair.connection === 'database'
            ? connections.database
            : connections.maintenance
        if (!target)
          throw new SetupError(
            `internal: no connection to ${DATABASE_NAME} for: ${d.repair.change}`
          )
        try {
          await target.query(d.repair.sql)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          throw new SetupError(`could not ${d.repair.change}: ${message}`)
        }
      }
      changes.push(d.repair.change)
      log(`change: ${d.repair.change}`)
    }
  }

  let maintenance: pg.Client | undefined
  let database: pg.Client | undefined
  let mismatches: PasswordMismatch[]
  try {
    maintenance = await connect(superuserConnection(config))
    const superuser = await preflight(maintenance)
    const m = { maintenance }

    // The logins: create what is missing, then attributes, settings and memberships.
    await apply(
      m,
      (await diffLogins(maintenance)).filter(
        (d) => d.repair?.type === 'create-login'
      )
    )
    await apply(m, await diffLogins(maintenance))
    await apply(m, await diffSettings(maintenance))
    await apply(m, await diffMemberships(maintenance))

    // The database: create it if missing (owned by the connected superuser), then owner and rights.
    await apply(m, await diffDatabase(maintenance, superuser))
    await apply(m, await diffDatabase(maintenance, superuser))

    // Inside our database: extension, schema rights, default privileges.
    database = await connect(superuserConnection(config, DATABASE_NAME))
    const both = { maintenance, database }
    await apply(both, await diffExtensions(database))
    await apply(both, await diffSchemas(database))
    await apply(both, await diffDefaultPrivileges(database))

    // Verify: everything the setup owns now matches the list.
    const remaining = [
      ...(await diffLogins(maintenance)),
      ...(await diffSettings(maintenance)),
      ...(await diffMemberships(maintenance)),
      ...(await diffDatabase(maintenance, superuser)),
      ...(await diffExtensions(database)),
      ...(await diffSchemas(database)),
      ...(await diffDefaultPrivileges(database)),
    ].filter((d) => d.repair)
    if (remaining.length > 0) {
      throw new SetupError(
        `setup could not make the server match the list:\n${remaining.map((d) => `  ${d.message}`).join('\n')}`
      )
    }

    // The passwords: compared here, never changed.
    mismatches = await passwordMismatches(maintenance, config)
  } finally {
    await database?.end().catch(() => {})
    await maintenance?.end().catch(() => {})
  }
  log(
    changes.length === 0
      ? 'setup: no change'
      : `setup: ${changes.length} change(s)`
  )
  if (mismatches.length > 0)
    throw new PasswordMismatchError(mismatches, changes)
  return { changes }
}
