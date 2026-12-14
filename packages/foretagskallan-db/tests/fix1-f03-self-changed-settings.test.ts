/**
 * Fix 1, proof F3 (spec 01-database-package-review-fixes_1, goal 2): the limit on self-changed
 * settings. PostgreSQL lets a login store a setting on itself, so the reader can remove its own
 * statement timeout. db:check then reports it, and db:setup puts the listed value back. The reader
 * cannot store a setting on another login.
 */
import { expectPgError } from './access/helpers'
import {
  cliEnvFor,
  mainCatalogueDifferences,
  mainServer,
  runCli,
  withConnection,
} from './harness'

const READER = 'foretagskallan_reader'
const WRITER = 'foretagskallan_writer'

/** Put the reader's listed statement timeout back, whatever state a failed test left. */
async function repairReaderTimeout(): Promise<void> {
  await withConnection(
    'superuser',
    (client) =>
      client.query(`ALTER ROLE ${READER} SET statement_timeout = '10s'`),
    { database: 'postgres' }
  )
}

describe('F3: the reader can store a setting on itself; db:check reports it and db:setup repairs it', () => {
  afterAll(async () => {
    await repairReaderTimeout()
  })

  it('as the reader, ALTER ROLE on itself is accepted, a new session shows 0, db:check exits 1 naming the setting, and after db:setup the check is OK', async () => {
    try {
      await withConnection('reader', (client) =>
        client.query(`ALTER ROLE ${READER} SET statement_timeout = 0`)
      )

      const shown = await withConnection(
        'reader',
        async (client) =>
          (
            await client.query<{ statement_timeout: string }>(
              'SHOW statement_timeout'
            )
          ).rows[0].statement_timeout
      )
      expect(shown).toBe('0')

      const check = await runCli('db:check', cliEnvFor(mainServer()))
      expect(check.stderr).toBe('')
      expect(check.lines).toEqual([
        `difference: wrong: login ${READER} has setting statement_timeout=0, the list says 10s`,
        'catalogue check: 1 difference(s)',
      ])
      expect(check.exitCode).toBe(1)

      const setup = await runCli('db:setup', cliEnvFor(mainServer()))
      expect(setup.stderr).toBe('')
      expect(setup.lines).toEqual([
        `change: login ${READER}: set statement_timeout = 10s`,
        'setup: 1 change(s)',
      ])
      expect(setup.exitCode).toBe(0)

      const after = await runCli('db:check', cliEnvFor(mainServer()))
      expect(after.stderr).toBe('')
      expect(after.lines).toEqual(['catalogue check: OK'])
      expect(after.exitCode).toBe(0)
    } finally {
      await repairReaderTimeout()
    }
  })

  it('control: as the reader, the same statement against the writer is refused', async () => {
    try {
      await withConnection('reader', (client) =>
        expectPgError(
          () => client.query(`ALTER ROLE ${WRITER} SET statement_timeout = 0`),
          '42501',
          'permission denied to alter role'
        )
      )
      expect(await mainCatalogueDifferences()).toEqual([])
    } finally {
      await withConnection(
        'superuser',
        (client) =>
          client.query(`ALTER ROLE ${WRITER} RESET statement_timeout`),
        { database: 'postgres' }
      )
    }
  })

  it('leaves the shared database matching the closed list', async () => {
    expect(await mainCatalogueDifferences()).toEqual([])
  })
})
