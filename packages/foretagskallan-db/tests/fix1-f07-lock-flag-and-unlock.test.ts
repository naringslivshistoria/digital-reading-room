/**
 * Fix 1, proof F7 (spec 01-database-package-review-fixes_1, goal 4): a set flag in knex's lock
 * table, and db:unlock. With the flag set, db:migrate exits 1 naming db:unlock. db:unlock refuses,
 * names the session and changes nothing while another owner session is connected; once it has
 * closed, db:unlock frees the lock, and a second db:unlock says it was not set. With two rows in
 * the lock table, db:migrate and db:unlock both name the row count and change nothing. The lock
 * table's row count never drops. Control: before the flag is set, db:migrate exits 0.
 *
 * Every read of the lock table and of pg_stat_activity is done as the superuser, so the only owner
 * sessions are the ones the test means: the commands' own, and the one it opens on purpose.
 *
 * Runs on a server of its own (accepted default 5.4.8): a second row in the lock table would
 * break Spec 01's proof 17 on the shared server.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import type pg from 'pg'
import { runMigrations } from '../src/migrate'
import { runSetup } from '../src/setup'
import {
  cliEnvFor,
  connectAs,
  newPasswords,
  ownerConfigFor,
  runCli,
  setupConfigFor,
  startBareContainer,
  withConnection,
  type TestServer,
} from './harness'

const OWNER = 'foretagskallan_owner'
const LOCK_SET =
  "migrate failed: knex's migration lock is set. If no migrate run is live, free it with db:unlock\n"
const MIGRATE_TWO_ROWS =
  "migrate failed: knex's lock table holds 2 rows; repair it by hand (see the README)\n"
const UNLOCK_TWO_ROWS =
  "unlock refused: knex's lock table holds 2 rows; repair it by hand (see the README)\n"
const FREED = "unlock: freed knex's migration lock\n"
const NOT_SET = "unlock: knex's migration lock was not set\n"

describe('F7: a set lock flag, db:unlock and its refusals', () => {
  let server: TestServer
  const passwords = newPasswords()
  /** The lock table's row count after each step. */
  const rowCounts: number[] = []

  beforeAll(async () => {
    server = await startBareContainer()
    await runSetup(setupConfigFor(server, passwords))
    await runMigrations(ownerConfigFor(server, passwords.owner))
  }, 120_000)

  function asSuperuser<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
    return withConnection('superuser', work, { server })
  }

  /** The lock table's rows, in index order; also records the row count. */
  async function lockRows(): Promise<{ index: number; is_locked: number }[]> {
    const rows = await asSuperuser(
      async (client) =>
        (
          await client.query<{ index: number; is_locked: number }>(
            'SELECT index, is_locked FROM knex_migrations_lock ORDER BY index'
          )
        ).rows
    )
    rowCounts.push(rows.length)
    return rows
  }

  /** Wait until no owner session is connected to foretagskallan (a closed client's backend may linger). */
  async function waitForNoOwnerSessions(timeoutMs = 10_000): Promise<void> {
    await asSuperuser(async (client) => {
      const deadline = Date.now() + timeoutMs
      for (;;) {
        const { rows } = await client.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename = $1 AND datname = 'foretagskallan'`,
          [OWNER]
        )
        if (rows[0].n === 0) return
        if (Date.now() > deadline)
          throw new Error('owner sessions are still connected')
        await sleep(50)
      }
    })
  }

  const env = () => cliEnvFor(server, passwords)

  it('control, the flag, the refusal beside another owner session, freed, not set, and two rows', async () => {
    // Control: with the flag clear, db:migrate exits 0.
    expect(await lockRows()).toEqual([{ index: 1, is_locked: 0 }])
    const control = await runCli('db:migrate', env())
    expect(control.stderr).toBe('')
    expect(control.lines).toEqual(['migrate: already at latest'])
    expect(control.exitCode).toBe(0)

    // The owner sets the flag.
    await withConnection(
      'owner',
      (client) => client.query('UPDATE knex_migrations_lock SET is_locked = 1'),
      { server, passwords }
    )
    expect(await lockRows()).toEqual([{ index: 1, is_locked: 1 }])

    const locked = await runCli('db:migrate', env())
    expect(locked.stdout).toBe('')
    expect(locked.stderr).toBe(LOCK_SET)
    expect(locked.exitCode).toBe(1)
    expect(await lockRows()).toEqual([{ index: 1, is_locked: 1 }])

    // With another owner session connected, db:unlock refuses, names it, and changes nothing.
    await waitForNoOwnerSessions()
    const other = await connectAs('owner', { server, passwords })
    const otherPid = (
      await other.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
    ).rows[0].pid
    const otherStarted = await asSuperuser(
      async (client) =>
        (
          await client.query<{ backend_start: Date }>(
            'SELECT backend_start FROM pg_stat_activity WHERE pid = $1',
            [otherPid]
          )
        ).rows[0].backend_start
    )
    const refused = await runCli('db:unlock', env()).finally(() => other.end())
    expect(refused.stdout).toBe('')
    expect(refused.stderr).toBe(
      `unlock refused: other sessions of ${OWNER} are connected to foretagskallan; rerun when they have ended\n` +
        `  pid ${otherPid}, application foretagskallan-db, started ${otherStarted.toISOString()}\n`
    )
    expect(refused.exitCode).toBe(1)
    expect(await lockRows()).toEqual([{ index: 1, is_locked: 1 }])

    // Once it has closed, db:unlock frees the lock.
    await waitForNoOwnerSessions()
    const freed = await runCli('db:unlock', env())
    expect(freed.stderr).toBe('')
    expect(freed.stdout).toBe(FREED)
    expect(freed.exitCode).toBe(0)
    expect(await lockRows()).toEqual([{ index: 1, is_locked: 0 }])

    // A second db:unlock: not set.
    await waitForNoOwnerSessions()
    const notSet = await runCli('db:unlock', env())
    expect(notSet.stderr).toBe('')
    expect(notSet.stdout).toBe(NOT_SET)
    expect(notSet.exitCode).toBe(0)
    expect(await lockRows()).toEqual([{ index: 1, is_locked: 0 }])

    const migrated = await runCli('db:migrate', env())
    expect(migrated.stderr).toBe('')
    expect(migrated.lines).toEqual(['migrate: already at latest'])
    expect(migrated.exitCode).toBe(0)

    // A second row in the lock table.
    await asSuperuser((client) =>
      client.query('INSERT INTO knex_migrations_lock (is_locked) VALUES (0)')
    )
    expect(await lockRows()).toEqual([
      { index: 1, is_locked: 0 },
      { index: 2, is_locked: 0 },
    ])
    const twoRows = await runCli('db:migrate', env())
    expect(twoRows.stdout).toBe('')
    expect(twoRows.stderr).toBe(MIGRATE_TWO_ROWS)
    expect(twoRows.exitCode).toBe(1)
    expect(await lockRows()).toEqual([
      { index: 1, is_locked: 0 },
      { index: 2, is_locked: 0 },
    ])

    // Both flags set, so a change by db:unlock would show.
    await asSuperuser((client) =>
      client.query('UPDATE knex_migrations_lock SET is_locked = 1')
    )
    expect(await lockRows()).toEqual([
      { index: 1, is_locked: 1 },
      { index: 2, is_locked: 1 },
    ])
    await waitForNoOwnerSessions()
    const unlockTwoRows = await runCli('db:unlock', env())
    expect(unlockTwoRows.stdout).toBe('')
    expect(unlockTwoRows.stderr).toBe(UNLOCK_TWO_ROWS)
    expect(unlockTwoRows.exitCode).toBe(1)
    expect(await lockRows()).toEqual([
      { index: 1, is_locked: 1 },
      { index: 2, is_locked: 1 },
    ])

    // db:migrate on the same two set rows names the row count too.
    const twoRowsSet = await runCli('db:migrate', env())
    expect(twoRowsSet.stdout).toBe('')
    expect(twoRowsSet.stderr).toBe(MIGRATE_TWO_ROWS)
    expect(twoRowsSet.exitCode).toBe(1)
    expect(await lockRows()).toHaveLength(2)

    // The row count never dropped.
    for (let i = 1; i < rowCounts.length; i++) {
      expect(rowCounts[i]).toBeGreaterThanOrEqual(rowCounts[i - 1])
    }
    expect(rowCounts[0]).toBe(1)
    expect(rowCounts[rowCounts.length - 1]).toBe(2)
  }, 60_000)
})
