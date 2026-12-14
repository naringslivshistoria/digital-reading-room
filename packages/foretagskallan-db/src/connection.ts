import pg from 'pg'
import knex, { type Knex } from 'knex'

/**
 * Everything needed to open one connection. Every field is required: node-pg silently
 * falls back to PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE (and more) for any field
 * left out, so no connection in this package is ever opened without all of them.
 */
export interface ConnectionConfig {
  host: string
  port: number
  user: string
  password: string
  database: string
}

export interface ConnectOptions {
  /** Open the session with default_transaction_read_only=on. */
  readOnly?: boolean
  /**
   * Open the session with lock_timeout set to this many whole seconds, as a startup setting
   * (`-c lock_timeout=Ns`). Only the migrate connection uses it.
   */
  lockTimeoutSeconds?: number
}

/**
 * The only place that builds node-pg connection settings. Besides the five fields it also
 * sets every other field that node-pg would otherwise read from a PG* variable when left
 * empty (ssl from PGSSLMODE, options from PGOPTIONS, application_name from PGAPPNAME,
 * client_encoding from PGCLIENTENCODING, connect_timeout from PGCONNECT_TIMEOUT).
 */
export function pgConfig(
  config: ConnectionConfig,
  options: ConnectOptions = {}
): pg.ClientConfig {
  for (const field of ['host', 'user', 'password', 'database'] as const) {
    if (typeof config[field] !== 'string' || config[field] === '') {
      throw new Error(`connection config: ${field} is missing`)
    }
  }
  if (
    !Number.isInteger(config.port) ||
    config.port < 1 ||
    config.port > 65535
  ) {
    throw new Error('connection config: port is missing or not a port number')
  }
  const serverOptions = ['-c search_path=public']
  if (options.readOnly)
    serverOptions.push('-c default_transaction_read_only=on')
  if (options.lockTimeoutSeconds !== undefined) {
    if (
      !Number.isInteger(options.lockTimeoutSeconds) ||
      options.lockTimeoutSeconds < 1
    ) {
      throw new Error(
        'connection options: lockTimeoutSeconds must be a whole number of seconds, at least 1'
      )
    }
    serverOptions.push(`-c lock_timeout=${options.lockTimeoutSeconds}s`)
  }
  return {
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    ssl: false,
    options: serverOptions.join(' '),
    application_name: 'foretagskallan-db',
    client_encoding: 'UTF8',
    connectionTimeoutMillis: 10_000,
  }
}

/** SQLSTATE invalid_password: the server refused the login's password, or the login does not exist. */
export const INVALID_PASSWORD = '28P01'

/**
 * Opening a connection failed before the server answered: refused, unresolved, unreachable,
 * timed out, or closed during start-up. Such an error has no SQLSTATE. The host and port are the
 * package's own config, never node-pg's. `reason` is node-pg's message, else its error code, else
 * empty; it never holds a password. The message is one line.
 */
export class ConnectionFailedError extends Error {
  constructor(
    readonly host: string,
    readonly port: number,
    readonly reason: string,
    options: { cause: unknown }
  ) {
    super(
      `could not connect to the server at ${host}:${port}` +
        (reason === '' ? '' : ` (${reason})`),
      options
    )
    this.name = 'ConnectionFailedError'
  }
}

/**
 * The server refused a login's password (SQLSTATE 28P01). PostgreSQL gives the same answer for a
 * wrong password and for a login that does not exist. The message and `code` are the server's.
 */
export class LoginRefusedError extends Error {
  readonly code = INVALID_PASSWORD
  constructor(
    readonly user: string,
    cause: pg.DatabaseError
  ) {
    super(cause.message, { cause })
    this.name = 'LoginRefusedError'
  }
}

function connectFailureReason(error: unknown): string {
  if (error instanceof Error && error.message !== '') return error.message
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = error.code
    if ((typeof code === 'string' || typeof code === 'number') && code !== '')
      return String(code)
  }
  return ''
}

/**
 * The one place that classifies an error from opening a connection. An error the server sent
 * (a node-pg DatabaseError, which carries a SQLSTATE) passes through, except 28P01, which becomes
 * a LoginRefusedError. Any other error was raised before the server answered and becomes a
 * ConnectionFailedError naming the configured host and port.
 */
function connectError(error: unknown, config: ConnectionConfig): Error {
  if (error instanceof pg.DatabaseError) {
    return error.code === INVALID_PASSWORD
      ? new LoginRefusedError(config.user, error)
      : error
  }
  return new ConnectionFailedError(
    config.host,
    config.port,
    connectFailureReason(error),
    { cause: error }
  )
}

/**
 * Open a new client. The caller ends it. A failure to connect rejects with a
 * ConnectionFailedError, a refused password with a LoginRefusedError, and any other error from the
 * server with node-pg's own error.
 */
export async function connect(
  config: ConnectionConfig,
  options: ConnectOptions = {}
): Promise<pg.Client> {
  const client = new pg.Client(pgConfig(config, options))
  // An idle client whose server goes away emits 'error'; without a listener that kills the process.
  client.on('error', () => {})
  try {
    await client.connect()
  } catch (error) {
    throw connectError(error, config)
  }
  return client
}

/** A pool with at most `max` connections, built from the same settings. */
export function createPool(
  config: ConnectionConfig,
  max: number,
  options: ConnectOptions = {}
): pg.Pool {
  const pool = new pg.Pool({ ...pgConfig(config, options), max })
  pool.on('error', () => {})
  return pool
}

/**
 * knex settings built from the same helper, so knex never falls back to the environment either.
 * `options` become the connection's startup settings, as for `connect`.
 */
export function knexConfig(
  config: ConnectionConfig,
  extra: Omit<Knex.Config, 'client' | 'connection'> = {},
  options: ConnectOptions = {}
): Knex.Config {
  return {
    ...extra,
    client: 'pg',
    connection: pgConfig(config, options) as Knex.PgConnectionConfig,
    pool: { min: 0, max: 1 },
  }
}

/**
 * A knex instance built from knexConfig, whose every new connection fails the way `connect` does:
 * with a ConnectionFailedError or a LoginRefusedError.
 */
export function openKnex(
  config: ConnectionConfig,
  extra: Omit<Knex.Config, 'client' | 'connection'> = {},
  options: ConnectOptions = {}
): Knex {
  const db = knex(knexConfig(config, extra, options))
  const client: Knex.Client = db.client
  const acquire = client.acquireRawConnection.bind(client)
  client.acquireRawConnection = () =>
    acquire().catch((error: unknown) => {
      throw connectError(error, config)
    })
  return db
}

/** Run `work` with a new client and always end the client. */
export async function withClient<T>(
  config: ConnectionConfig,
  work: (client: pg.Client) => Promise<T>,
  options: ConnectOptions = {}
): Promise<T> {
  const client = await connect(config, options)
  try {
    return await work(client)
  } finally {
    await client.end().catch(() => {})
  }
}

/** Quote an SQL identifier. */
export function ident(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"'
}

/** Quote an SQL string literal (standard_conforming_strings is on in every supported version). */
export function literal(value: string): string {
  return "'" + value.replace(/'/g, "''") + "'"
}

/** Anything that can run a query: a client or a pool client, possibly inside an open transaction. */
export type Queryable = Pick<pg.ClientBase, 'query'>

/** Run one query and return its rows. */
export async function queryRows<T extends pg.QueryResultRow>(
  db: Queryable,
  sql: string,
  params: unknown[] = []
): Promise<T[]> {
  const result = await db.query<T>(sql, params)
  return result.rows
}
