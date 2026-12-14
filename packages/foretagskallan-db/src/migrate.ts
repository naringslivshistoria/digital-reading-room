import type { Knex } from 'knex'
import { MIGRATE_LOCK_TIMEOUT_SECONDS, MIGRATIONS_DIRECTORY } from './constants'
import { ownerConnection, type OwnerConfig } from './config'
import { openKnex } from './connection'

export interface MigrateResult {
  /** The migration files applied by this run, in order. */
  applied: string[]
}

/**
 * Thrown by `runMigrations` when a run fails for a reason it can name: a migration stopped by
 * the lock limit, knex's migration lock that could not be taken, or a migration that failed
 * (named, with the original error as `cause`). The message is one line, the part a CLI prints
 * after `migrate failed: `.
 */
export class MigrateError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'MigrateError'
  }
}

/** knex's own name for the error it throws when it cannot take its migration lock. */
const KNEX_LOCK_ERROR_NAME = 'MigrationLocked'
/** SQLSTATE lock_not_available: raised when a lock wait runs past lock_timeout. */
const LOCK_NOT_AVAILABLE = '55P03'
/** knex's warning that names the migration that was running when a batch failed. */
const FAILED_MIGRATION_WARNING = /^migration file "(.+)" failed$/

function errorName(error: unknown): string | undefined {
  return error instanceof Error ? error.name : undefined
}

function sqlState(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error))
    return undefined
  return typeof error.code === 'string' ? error.code : undefined
}

/**
 * The line for a run that could not take knex's lock, from the lock table as it is after the
 * run's transaction rolled back. A plain SELECT is not blocked by another run's row lock.
 */
async function lockFailureMessage(db: Knex): Promise<string> {
  const result = await db.raw<{ rows: { is_locked: number | null }[] }>(
    'SELECT is_locked FROM public.knex_migrations_lock'
  )
  const rows = result.rows
  if (rows.length !== 1) {
    return `knex's lock table holds ${rows.length} rows; repair it by hand (see the README)`
  }
  if (rows[0].is_locked === 0) {
    return "another migrate run is in progress, or a killed run's session is still open; rerun when it has ended"
  }
  return "knex's migration lock is set. If no migrate run is live, free it with db:unlock"
}

/**
 * "Migrate to latest", as the owner login. The migrations directory is resolved from this
 * file's location. Prints `applied: <file>` per migration, then
 * `migrate: N migration(s) applied` or `migrate: already at latest`.
 *
 * The connection waits at most MIGRATE_LOCK_TIMEOUT_SECONDS for any one lock (a startup
 * setting of this connection only). Nothing knex logs reaches stdout or stderr. A migration
 * stopped by that limit, and a run that cannot take knex's migration lock, reject with a
 * MigrateError whose message says what happened and what to do. A failure to connect rejects with
 * a ConnectionFailedError, a refused password with a LoginRefusedError (as `connect` does). Any
 * other failure of a migration knex named rejects with a MigrateError
 * `migration <file> failed: <message>`, the original error as its `cause`; a failure with no
 * migration named rejects with knex's own error.
 */
export async function runMigrations(
  config: OwnerConfig,
  log: (line: string) => void = () => {}
): Promise<MigrateResult> {
  // The migration knex names in its "failed" warning: knex's errors do not carry the file name.
  let failedMigration: string | undefined
  const ignore = (): void => {}
  const db = openKnex(
    ownerConnection(config),
    {
      migrations: {
        directory: MIGRATIONS_DIRECTORY,
        loadExtensions: ['.js'],
      },
      log: {
        warn: (message: unknown) => {
          const match =
            typeof message === 'string'
              ? FAILED_MIGRATION_WARNING.exec(message)
              : null
          if (match) failedMigration = match[1]
        },
        error: ignore,
        deprecate: ignore,
        debug: ignore,
      },
    },
    { lockTimeoutSeconds: MIGRATE_LOCK_TIMEOUT_SECONDS }
  )
  try {
    let applied: string[]
    try {
      ;[, applied] = (await db.migrate.latest()) as [number, string[]]
    } catch (error) {
      if (errorName(error) === KNEX_LOCK_ERROR_NAME) {
        let message: string
        try {
          message = await lockFailureMessage(db)
        } catch {
          throw error
        }
        throw new MigrateError(message)
      }
      if (sqlState(error) === LOCK_NOT_AVAILABLE && failedMigration) {
        throw new MigrateError(
          `migration ${failedMigration} waited more than ${MIGRATE_LOCK_TIMEOUT_SECONDS} seconds for a lock and was stopped; ` +
            'rerun the deploy once the blocking transaction has ended'
        )
      }
      if (failedMigration) {
        const message = error instanceof Error ? error.message : String(error)
        throw new MigrateError(
          `migration ${failedMigration} failed: ${message}`,
          {
            cause: error,
          }
        )
      }
      throw error
    }
    for (const name of applied) log(`applied: ${name}`)
    log(
      applied.length === 0
        ? 'migrate: already at latest'
        : `migrate: ${applied.length} migration(s) applied`
    )
    return { applied }
  } finally {
    await db.destroy()
  }
}
