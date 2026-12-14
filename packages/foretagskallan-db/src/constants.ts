import path from 'node:path'

/**
 * The one pinned image, used by the local build command, the tests and (later) CI.
 * PostgreSQL 17.12 with pgvector 0.8.7, multi-arch index digest.
 */
export const POSTGRES_IMAGE =
  'pgvector/pgvector:0.8.7-pg17@sha256:b513c48566e4777cd3370451400000c78eda6a08131d68f4c31d4a76f27bd8fd'

/** The three logins. The names are final (architecture.md section 3). */
export const LOGINS = {
  owner: 'foretagskallan_owner',
  writer: 'foretagskallan_writer',
  reader: 'foretagskallan_reader',
} as const

export type LoginKey = keyof typeof LOGINS
export type LoginName = (typeof LOGINS)[LoginKey]
export const LOGIN_KEYS: readonly LoginKey[] = ['owner', 'writer', 'reader']
export const LOGIN_NAMES: readonly LoginName[] = LOGIN_KEYS.map(
  (key) => LOGINS[key]
)

export const DATABASE_NAME = 'foretagskallan'
export const SCHEMA_NAME = 'public'

/** The package root, resolved from this file's location, never from the working directory. */
export const PACKAGE_ROOT = path.resolve(__dirname, '..')
export const MIGRATIONS_DIRECTORY = path.join(PACKAGE_ROOT, 'migrations')

/**
 * The longest "migrate to latest" waits for any one lock, in seconds (spec fix 1, D3). A startup
 * setting of the migrate connection only, never a login setting.
 */
export const MIGRATE_LOCK_TIMEOUT_SECONDS = 2
