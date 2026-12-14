/**
 * db:unlock (spec fix 1, goal 4): free knex's migration lock left set by a killed run. Runs as
 * the owner, with the package's normal connection (no lock limit). It only ever runs
 * `UPDATE knex_migrations_lock SET is_locked = 0 WHERE is_locked <> 0`, never removes a row, and
 * changes nothing while another session of the owner login is connected to our database, or
 * while the lock table does not hold exactly one row.
 */
import { DATABASE_NAME, LOGINS } from './constants'
import { ownerConnection, type OwnerConfig } from './config'
import { queryRows, withClient, type Queryable } from './connection'

/** Another session of the owner login connected to our database. */
export interface OwnerSession {
  pid: number
  /** Empty when the session set none. */
  applicationName: string
  backendStart: Date
}

export type UnlockOutcome =
  | { status: 'freed' }
  | { status: 'not set' }
  | { status: 'refused'; reason: 'other sessions'; sessions: OwnerSession[] }
  | { status: 'refused'; reason: 'no lock table' }
  | { status: 'refused'; reason: 'row count'; rows: number }

async function otherOwnerSessions(db: Queryable): Promise<OwnerSession[]> {
  const rows = await queryRows<{
    pid: number
    application_name: string | null
    backend_start: Date
  }>(
    db,
    `SELECT pid, application_name, backend_start
       FROM pg_stat_activity
      WHERE usename = $1 AND datname = $2 AND pid <> pg_backend_pid()
      ORDER BY pid`,
    [LOGINS.owner, DATABASE_NAME]
  )
  return rows.map((row) => ({
    pid: row.pid,
    applicationName: row.application_name ?? '',
    backendStart: row.backend_start,
  }))
}

/**
 * Free knex's migration lock, or say why not. All in one transaction: the lock row is locked
 * before the update, and the sessions are looked at again once it is, so a run that connected
 * in between is seen too.
 */
export async function unlockMigrations(
  config: OwnerConfig
): Promise<UnlockOutcome> {
  return withClient(ownerConnection(config), async (client) => {
    await client.query('BEGIN')
    try {
      const outcome = await unlockInTransaction(client)
      await client.query(outcome.status === 'refused' ? 'ROLLBACK' : 'COMMIT')
      return outcome
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    }
  })
}

async function unlockInTransaction(db: Queryable): Promise<UnlockOutcome> {
  const sessions = await otherOwnerSessions(db)
  if (sessions.length > 0)
    return { status: 'refused', reason: 'other sessions', sessions }

  const [table] = await queryRows<{ exists: boolean }>(
    db,
    `SELECT to_regclass('public.knex_migrations_lock') IS NOT NULL AS exists`
  )
  if (!table.exists) return { status: 'refused', reason: 'no lock table' }

  // FOR UPDATE: a migrate run that starts now waits for this transaction before taking the lock.
  const lockRows = await queryRows(
    db,
    'SELECT is_locked FROM public.knex_migrations_lock FOR UPDATE'
  )
  if (lockRows.length !== 1)
    return { status: 'refused', reason: 'row count', rows: lockRows.length }

  // pg_stat_activity is read once per transaction unless the snapshot is cleared.
  await db.query('SELECT pg_stat_clear_snapshot()')
  const lateSessions = await otherOwnerSessions(db)
  if (lateSessions.length > 0)
    return {
      status: 'refused',
      reason: 'other sessions',
      sessions: lateSessions,
    }

  const result = await db.query(
    'UPDATE public.knex_migrations_lock SET is_locked = 0 WHERE is_locked <> 0'
  )
  return (result.rowCount ?? 0) > 0
    ? { status: 'freed' }
    : { status: 'not set' }
}

/** The lines db:unlock prints, and its exit code. */
export function formatUnlockOutcome(outcome: UnlockOutcome): {
  exitCode: number
  stdout: string[]
  stderr: string[]
} {
  switch (outcome.status) {
    case 'freed':
      return {
        exitCode: 0,
        stdout: ["unlock: freed knex's migration lock"],
        stderr: [],
      }
    case 'not set':
      return {
        exitCode: 0,
        stdout: ["unlock: knex's migration lock was not set"],
        stderr: [],
      }
    case 'refused':
      return { exitCode: 1, stdout: [], stderr: refusalLines(outcome) }
  }
}

function refusalLines(
  outcome: Extract<UnlockOutcome, { status: 'refused' }>
): string[] {
  switch (outcome.reason) {
    case 'other sessions':
      return [
        `unlock refused: other sessions of ${LOGINS.owner} are connected to ${DATABASE_NAME}; rerun when they have ended`,
        ...outcome.sessions.map(
          (s) =>
            `  pid ${s.pid}, application ${s.applicationName || '(none)'}, started ${s.backendStart.toISOString()}`
        ),
      ]
    case 'no lock table':
      return ["unlock refused: knex's lock table does not exist"]
    case 'row count':
      return [
        `unlock refused: knex's lock table holds ${outcome.rows} rows; repair it by hand (see the README)`,
      ]
  }
}
