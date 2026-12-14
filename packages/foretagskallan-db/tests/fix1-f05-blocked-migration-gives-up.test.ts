/**
 * Fix 1, proof F5 (spec 01-database-package-review-fixes_1, goal 3): a blocked migration gives
 * up. A writer holds an open transaction that has inserted into chunks; a probe migration runs
 * ALTER TABLE chunks ADD COLUMN, which needs an ACCESS EXCLUSIVE lock. db:migrate, from a copy of
 * the package with the probe, exits 1 within 5 seconds of its process start with one stderr line
 * naming the probe, and leaves knex's lock free. After the writer commits, a rerun applies the
 * probe. Control: while db:migrate runs, its session is seen waiting on a lock, so the lock limit,
 * not something else, ended it.
 *
 * Runs on a server of its own (accepted default 5.4.8).
 */
import type pg from 'pg'
import { runMigrations } from '../src/migrate'
import { runSetup } from '../src/setup'
import {
  cliEnvFor,
  connectAs,
  insertTestChunks,
  makePackageCopy,
  newPasswords,
  ownerConfigFor,
  runCli,
  runCliWatchingLockWaits,
  setupConfigFor,
  startBareContainer,
  withConnection,
  type PackageCopy,
  type TestServer,
} from './harness'

const PROBE = '20261211000000_probe_add_column.js'
const PROBE_SOURCE = `'use strict'

exports.up = async function up(knex) {
  await knex.raw('ALTER TABLE chunks ADD COLUMN f5_probe integer')
}

exports.down = async function down() {
  throw new Error('not reversible: write a new migration')
}
`
/** F5 owns document ids 5000000–5999999 on its own server. */
const F5_DOCUMENT = 5_000_000

describe('F5: a migration blocked on a lock gives up after 2 seconds', () => {
  let server: TestServer
  let copy: PackageCopy
  let writer: pg.Client | undefined
  const passwords = newPasswords()

  beforeAll(async () => {
    server = await startBareContainer()
    await runSetup(setupConfigFor(server, passwords))
    await runMigrations(ownerConfigFor(server, passwords.owner))
    copy = makePackageCopy({ [PROBE]: PROBE_SOURCE })
  }, 120_000)

  afterAll(async () => {
    await writer?.end().catch(() => {})
    copy?.remove()
  })

  async function lockTable(): Promise<{ is_locked: number }[]> {
    return withConnection(
      'superuser',
      async (client) =>
        (
          await client.query<{ is_locked: number }>(
            'SELECT is_locked FROM knex_migrations_lock'
          )
        ).rows,
      { server }
    )
  }

  it('db:migrate exits 1 within 5 seconds naming the probe, its session waited on a lock, knex lock stays free; after the writer commits a rerun applies the probe', async () => {
    writer = await connectAs('writer', { server, passwords })
    await writer.query('BEGIN')
    expect(
      await insertTestChunks(writer, [
        { documentId: F5_DOCUMENT, accessPaths: ['F5'] },
      ])
    ).toBe(1)

    const blocked = await runCliWatchingLockWaits(
      server,
      'owner',
      'db:migrate',
      cliEnvFor(server, passwords),
      { packageRoot: copy.root }
    )

    expect(blocked.stdout).toBe('')
    expect(blocked.stderr).toBe(
      `migrate failed: migration ${PROBE} waited more than 2 seconds for a lock and was stopped; ` +
        'rerun the deploy once the blocking transaction has ended\n'
    )
    expect(blocked.exitCode).toBe(1)
    expect(blocked.elapsedMs).toBeLessThan(5_000)
    // Control: the migrate session was seen waiting on a lock.
    expect(blocked.lockWaitPids.length).toBeGreaterThan(0)
    expect(await lockTable()).toEqual([{ is_locked: 0 }])

    await writer.query('COMMIT')
    await writer.end()
    writer = undefined

    const rerun = await runCli('db:migrate', cliEnvFor(server, passwords), {
      packageRoot: copy.root,
    })
    expect(rerun.stderr).toBe('')
    expect(rerun.lines).toEqual([
      `applied: ${PROBE}`,
      'migrate: 1 migration(s) applied',
    ])
    expect(rerun.exitCode).toBe(0)
    expect(await lockTable()).toEqual([{ is_locked: 0 }])
  })
})
