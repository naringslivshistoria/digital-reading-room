/**
 * Fix 1, proof F6 (spec 01-database-package-review-fixes_1, goal 4): a second run during a live
 * run. A transactional probe migration runs pg_sleep(10). While the first db:migrate is inside it,
 * a second db:migrate exits 1 within 5 seconds of its own start with the "another migrate run is
 * in progress" line. The first run then finishes, and knex_migrations holds exactly one row per
 * migration file. Control: the second run's session is seen waiting on a lock before it exits.
 *
 * Runs on a server of its own (accepted default 5.4.8).
 */
import fs from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { runMigrations } from '../src/migrate'
import { runSetup } from '../src/setup'
import {
  cliEnvFor,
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

const PROBE = '20261211000000_probe_sleep.js'
const PROBE_SOURCE = `'use strict'

exports.up = async function up(knex) {
  await knex.raw('SELECT pg_sleep(10)')
}

exports.down = async function down() {
  throw new Error('not reversible: write a new migration')
}
`

describe('F6: a second db:migrate during a live run fails fast with a clear line', () => {
  let server: TestServer
  let copy: PackageCopy
  const passwords = newPasswords()

  beforeAll(async () => {
    server = await startBareContainer()
    await runSetup(setupConfigFor(server, passwords))
    await runMigrations(ownerConfigFor(server, passwords.owner))
    copy = makePackageCopy({ [PROBE]: PROBE_SOURCE })
  }, 120_000)

  afterAll(() => {
    copy?.remove()
  })

  /** The pid of the owner session running the probe's pg_sleep, once it is running. */
  async function firstRunPid(timeoutMs = 20_000): Promise<number> {
    return withConnection(
      'superuser',
      async (client) => {
        const deadline = Date.now() + timeoutMs
        for (;;) {
          const { rows } = await client.query<{ pid: number }>(
            `SELECT pid FROM pg_stat_activity
              WHERE usename = 'foretagskallan_owner' AND state = 'active'
                AND query LIKE '%pg_sleep(10)%'`
          )
          if (rows.length === 1) return rows[0].pid
          if (Date.now() > deadline)
            throw new Error('the first run did not reach the probe in time')
          await sleep(50)
        }
      },
      { server, database: 'postgres' }
    )
  }

  it('the second run exits 1 within 5 seconds after waiting on a lock; the first run finishes and every file is recorded once', async () => {
    const first = runCli('db:migrate', cliEnvFor(server, passwords), {
      packageRoot: copy.root,
    })
    const firstPid = await firstRunPid()

    const second = await runCliWatchingLockWaits(
      server,
      'owner',
      'db:migrate',
      cliEnvFor(server, passwords),
      { packageRoot: copy.root }
    )
    expect(second.stdout).toBe('')
    expect(second.stderr).toBe(
      "migrate failed: another migrate run is in progress, or a killed run's session is still open; rerun when it has ended\n"
    )
    expect(second.exitCode).toBe(1)
    expect(second.elapsedMs).toBeLessThan(5_000)
    // Control: a session other than the first run's was seen waiting on a lock.
    expect(second.lockWaitPids.filter((pid) => pid !== firstPid)).not.toEqual(
      []
    )

    const firstResult = await first
    expect(firstResult.stderr).toBe('')
    expect(firstResult.lines).toEqual([
      `applied: ${PROBE}`,
      'migrate: 1 migration(s) applied',
    ])
    expect(firstResult.exitCode).toBe(0)

    const recorded = await withConnection(
      'superuser',
      async (client) =>
        (
          await client.query<{ name: string; n: number }>(
            'SELECT name, count(*)::int AS n FROM knex_migrations GROUP BY name ORDER BY name'
          )
        ).rows,
      { server }
    )
    const files = fs
      .readdirSync(copy.migrationsDirectory)
      .filter((file) => file.endsWith('.js'))
      .sort()
    expect(files).toHaveLength(3)
    expect(recorded).toEqual(files.map((name) => ({ name, n: 1 })))
  }, 60_000)
})
