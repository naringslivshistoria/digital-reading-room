/**
 * Proof 14 (Goal 5, second form): the catalogue check as a read-only command, `db:check`, run
 * as the owner login from environment variables alone. It exits 0 on a freshly built database,
 * exits non-zero naming the difference after a superuser adds a right outside the list, and
 * writes nothing.
 *
 * "Writes nothing" is observed as the server's next transaction id: any write in any database
 * of the server needs a transaction id, so an unchanged next id across the run means the run
 * wrote nothing. It runs on a server of its own with autovacuum off, so that no background
 * analyze takes a transaction id during the run; a known write shows that the instrument moves.
 */
import pg from 'pg'
import { checkAsOwner } from '../src/check'
import { runMigrations } from '../src/migrate'
import { runSetup } from '../src/setup'
import {
  cliEnvFor,
  inRolledBackTransaction,
  mainCatalogueDifferences,
  mainServer,
  newPasswords,
  ownerConfigFor,
  runCli,
  setupConfigFor,
  startBareContainer,
  withConnection,
  type TestServer,
} from './harness'

describe('Proof 14: db:check is a read-only command that fails on a difference', () => {
  let server: TestServer
  const passwords = newPasswords()

  beforeAll(async () => {
    server = await startBareContainer({ serverFlags: ['-c', 'autovacuum=off'] })
    await runSetup(setupConfigFor(server, passwords))
    await runMigrations(ownerConfigFor(server, passwords.owner))
  }, 120_000)

  /** The next transaction id of the server, read without taking one. */
  const nextXid = () =>
    withConnection(
      'superuser',
      async (client) =>
        (
          await client.query<{ xmax: string }>(
            `SELECT pg_snapshot_xmax(pg_current_snapshot())::text AS xmax`
          )
        ).rows[0].xmax,
      { server, database: 'postgres' }
    )

  it('exits 0 on the freshly built database, and the next transaction id is unchanged across the run', async () => {
    const before = await nextXid()
    const result = await runCli('db:check', cliEnvFor(server, passwords))
    const after = await nextXid()
    expect(result.stderr).toBe('')
    expect(result.lines).toEqual(['catalogue check: OK'])
    expect(result.exitCode).toBe(0)
    expect(after).toBe(before)
  })

  it('the real code path (checkAsOwner, which db:check calls) runs in a read-only session: it opens with default_transaction_read_only=on and runs the whole check inside BEGIN READ ONLY … ROLLBACK', async () => {
    // Observe the client checkAsOwner opens itself: record every statement it sends, and on its
    // first catalogue query read the session's state on that same client.
    const original = pg.Client.prototype.query as unknown as (
      this: pg.Client,
      ...args: unknown[]
    ) => Promise<pg.QueryResult>
    const statements: string[] = []
    const observed: { session_default: string; transaction: string }[] = []
    const spy = jest
      .spyOn(pg.Client.prototype, 'query')
      .mockImplementation(function (this: pg.Client, ...args: unknown[]) {
        const text =
          typeof args[0] === 'string'
            ? args[0]
            : String((args[0] as { text?: string } | undefined)?.text)
        statements.push(text)
        const forward = () => original.apply(this, args)
        if (statements.length !== 2) return forward()
        return original
          .call(
            this,
            `SELECT current_setting('default_transaction_read_only') AS session_default,
                    current_setting('transaction_read_only') AS transaction`
          )
          .then((result) => {
            observed.push(result.rows[0] as (typeof observed)[number])
            return forward()
          })
      } as never)
    let differences: Awaited<ReturnType<typeof checkAsOwner>>
    try {
      differences = await checkAsOwner(ownerConfigFor(server, passwords.owner))
    } finally {
      spy.mockRestore()
    }
    expect(differences).toEqual([])
    expect(statements[0]).toBe('BEGIN READ ONLY')
    expect(statements.at(-1)).toBe('ROLLBACK')
    expect(statements.length).toBeGreaterThan(10)
    expect(observed).toEqual([{ session_default: 'on', transaction: 'on' }])
  })

  it('control: the instrument moves on a write (a superuser GRANT takes a transaction id)', async () => {
    const before = await nextXid()
    await withConnection(
      'superuser',
      async (client) => {
        await client.query('GRANT UPDATE ON chunks TO foretagskallan_reader')
        await client.query('REVOKE UPDATE ON chunks FROM foretagskallan_reader')
      },
      { server }
    )
    const after = await nextXid()
    expect(BigInt(after)).toBeGreaterThan(BigInt(before))
  })

  it('control: a write in a session opened the way checkAsOwner opens it is refused with 25006; in a normal owner session it works', async () => {
    const write = 'CREATE TABLE public.proof_14_probe (x int)'
    // The owner may run this statement in a normal session (rolled back).
    await withConnection(
      'owner',
      (client) =>
        inRolledBackTransaction(client, async () => {
          await client.query(write)
        }),
      { server, passwords }
    )
    // In a session with default_transaction_read_only=on and in BEGIN READ ONLY, it is refused.
    await withConnection(
      'owner',
      async (client) => {
        await expect(client.query(write)).rejects.toMatchObject({
          code: '25006',
          message: 'cannot execute CREATE TABLE in a read-only transaction',
        })
        await client.query('BEGIN READ ONLY')
        await expect(client.query(write)).rejects.toMatchObject({
          code: '25006',
          message: 'cannot execute CREATE TABLE in a read-only transaction',
        })
        await client.query('ROLLBACK')
        await expect(
          client.query(`INSERT INTO query_log (finish_reason) VALUES ('stop')`)
        ).rejects.toMatchObject({
          code: '25006',
          message: 'cannot execute INSERT in a read-only transaction',
        })
      },
      { server, passwords, readOnly: true }
    )
  })

  it('exits non-zero with a difference line naming a right a superuser committed outside the list, and 0 again after it is revoked', async () => {
    await withConnection(
      'superuser',
      (client) =>
        client.query('GRANT UPDATE ON chunks TO foretagskallan_reader'),
      { server }
    )
    try {
      const before = await nextXid()
      const failing = await runCli('db:check', cliEnvFor(server, passwords))
      const after = await nextXid()
      expect(failing.exitCode).not.toBe(0)
      expect(failing.exitCode).not.toBeNull()
      expect(failing.lines).toContain(
        'difference: unexpected: foretagskallan_reader has UPDATE on table public.chunks'
      )
      expect(failing.lines).toContain(
        'difference: unexpected: foretagskallan_reader effectively has UPDATE on table public.chunks'
      )
      expect(failing.lines.at(-1)).toMatch(
        /^catalogue check: \d+ difference\(s\)$/
      )
      expect(after).toBe(before)
    } finally {
      await withConnection(
        'superuser',
        (client) =>
          client.query('REVOKE UPDATE ON chunks FROM foretagskallan_reader'),
        { server }
      )
    }

    const passing = await runCli('db:check', cliEnvFor(server, passwords))
    expect(passing.lines).toEqual(['catalogue check: OK'])
    expect(passing.exitCode).toBe(0)
  })

  it('exits 0 on the shared main database too, and leaves it matching the closed list', async () => {
    const result = await runCli('db:check', cliEnvFor(mainServer()))
    expect(result.lines).toEqual(['catalogue check: OK'])
    expect(result.exitCode).toBe(0)
    expect(await mainCatalogueDifferences()).toEqual([])
  })
})
