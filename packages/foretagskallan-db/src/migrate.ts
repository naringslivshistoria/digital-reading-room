import knex from 'knex'
import { MIGRATIONS_DIRECTORY } from './constants'
import { ownerConnection, type OwnerConfig } from './config'
import { knexConfig } from './connection'

export interface MigrateResult {
  /** The migration files applied by this run, in order. */
  applied: string[]
}

/**
 * "Migrate to latest", as the owner login. The migrations directory is resolved from this
 * file's location. Prints `applied: <file>` per migration, then
 * `migrate: N migration(s) applied` or `migrate: already at latest`.
 */
export async function runMigrations(
  config: OwnerConfig,
  log: (line: string) => void = () => {}
): Promise<MigrateResult> {
  const db = knex(
    knexConfig(ownerConnection(config), {
      migrations: { directory: MIGRATIONS_DIRECTORY, loadExtensions: ['.js'] },
    })
  )
  try {
    const [, applied] = (await db.migrate.latest()) as [number, string[]]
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
