import pg from 'pg'
import type { Knex } from 'knex'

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

/** Open a new client. The caller ends it. */
export async function connect(
  config: ConnectionConfig,
  options: ConnectOptions = {}
): Promise<pg.Client> {
  const client = new pg.Client(pgConfig(config, options))
  // An idle client whose server goes away emits 'error'; without a listener that kills the process.
  client.on('error', () => {})
  await client.connect()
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

/** knex settings built from the same helper, so knex never falls back to the environment either. */
export function knexConfig(
  config: ConnectionConfig,
  extra: Omit<Knex.Config, 'client' | 'connection'> = {}
): Knex.Config {
  return {
    ...extra,
    client: 'pg',
    connection: pgConfig(config) as Knex.PgConnectionConfig,
    pool: { min: 0, max: 1 },
  }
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
