/**
 * Proof 2 (spec section 6, Goal 3): the setup script converges, and repairs only by tightening.
 * It never changes the password of a login that exists, whatever the environment says. Changed
 * by review fixes 1 (goal 7, F2): with a different password in the environment, setup now exits
 * 1 naming that login, and still changes no password.
 */
import { ENV } from '../src/config'
import { runSetup } from '../src/setup'
import {
  cliEnvFor,
  connectAs,
  mainCatalogueDifferences,
  mainServer,
  newPasswords,
  runCli,
  setupConfigFor,
  testPasswords,
  withConnection,
} from './harness'

const READER = 'foretagskallan_reader'
const WRITER = 'foretagskallan_writer'

/** Undo anything this file did to the shared database, whatever state a failed test left. Returns the changes. */
async function repairMainServer(): Promise<string[]> {
  return (await runSetup(setupConfigFor(mainServer()))).changes
}

describe('Proof 2: the setup script converges and repairs only by tightening', () => {
  afterAll(async () => {
    // Nothing is left to repair: the tests' own db:setup runs undid every change.
    expect(await repairMainServer()).toEqual([])
  })

  it('a second run on the built database exits 0 and prints no change line', async () => {
    const result = await runCli('db:setup', cliEnvFor(mainServer()))
    expect(result.stderr).toBe('')
    expect(result.exitCode).toBe(0)
    expect(result.lines.filter((line) => line.startsWith('change:'))).toEqual(
      []
    )
    expect(result.lines).toEqual(['setup: no change'])
  })

  it('after a superuser loosens the reader three ways, the next run prints exactly those three changes and the check passes again', async () => {
    try {
      await withConnection(
        'superuser',
        async (client) => {
          await client.query(`ALTER ROLE ${READER} BYPASSRLS`)
          await client.query(`ALTER ROLE ${READER} RESET statement_timeout`)
          await client.query(`GRANT ${WRITER} TO ${READER}`)
        },
        { database: 'postgres' }
      )

      // The three deviations are real and the catalogue check sees each of them.
      const before = await mainCatalogueDifferences()
      expect(before).toEqual(
        expect.arrayContaining([
          `wrong: login ${READER} has BYPASSRLS, the list says NOBYPASSRLS`,
          `missing: login ${READER} lacks setting statement_timeout=10s`,
          `unexpected: ${READER} is a member of ${WRITER} (granted by postgres)`,
        ])
      )

      const result = await runCli('db:setup', cliEnvFor(mainServer()))
      expect(result.stderr).toBe('')
      expect(result.exitCode).toBe(0)
      const changes = result.lines.filter((line) => line.startsWith('change:'))
      expect(changes).toHaveLength(3)
      expect([...changes].sort()).toEqual(
        [
          `change: login ${READER}: set NOBYPASSRLS`,
          `change: login ${READER}: set statement_timeout = 10s`,
          `change: revoke membership of ${READER} in ${WRITER} (granted by postgres)`,
        ].sort()
      )
      expect(result.lines.at(-1)).toBe('setup: 3 change(s)')

      expect(await mainCatalogueDifferences()).toEqual([])
      await withConnection(
        'superuser',
        async (client) => {
          const { rows } = await client.query<{
            bypass: boolean
            config: string[]
            memberships: number
          }>(
            `SELECT r.rolbypassrls AS bypass, r.rolconfig AS config,
                    (SELECT count(*)::int FROM pg_auth_members m WHERE m.member = r.oid) AS memberships
               FROM pg_roles r WHERE r.rolname = $1`,
            [READER]
          )
          expect(rows).toHaveLength(1)
          expect(rows[0].bypass).toBe(false)
          expect([...rows[0].config].sort()).toEqual([
            'idle_in_transaction_session_timeout=10s',
            'statement_timeout=10s',
          ])
          expect(rows[0].memberships).toBe(0)
        },
        { database: 'postgres' }
      )
    } finally {
      await repairMainServer()
    }
  })

  it('a run with a different reader password exits 1 naming the reader and changes nothing: the original password still logs in, the different one is refused', async () => {
    const original = testPasswords()
    const different = { ...original, reader: newPasswords().reader }
    expect(different.reader).not.toBe(original.reader)

    const verifierHash = () =>
      withConnection(
        'superuser',
        async (client) =>
          (
            await client.query<{ hash: string }>(
              `SELECT md5(rolpassword) AS hash FROM pg_authid WHERE rolname = $1`,
              [READER]
            )
          ).rows[0].hash,
        { database: 'postgres' }
      )
    const storedBefore = await verifierHash()

    const result = await runCli('db:setup', {
      ...cliEnvFor(mainServer(), different),
      [ENV.readerPassword]: different.reader,
    })
    expect(result.stderr.split('\n').filter(Boolean)).toEqual([
      `password mismatch: ${READER}: the stored password is different from ${ENV.readerPassword}`,
      'setup: no password was changed; rotate each password named above by hand (see "Rotating a password" in the package README)',
    ])
    expect(result.exitCode).toBe(1)
    expect(result.lines).toEqual(['setup: no change'])
    expect(await verifierHash()).toBe(storedBefore)

    // From the host, over TCP (127.0.0.1 and the published port): the original password works…
    const reader = await connectAs('reader', { passwords: original })
    try {
      const { rows } = await reader.query<{ me: string; tcp: boolean }>(
        `SELECT current_user AS me, inet_client_addr() IS NOT NULL AS tcp`
      )
      expect(rows).toEqual([{ me: READER, tcp: true }])
    } finally {
      await reader.end()
    }
    // …and the value from the second run's environment is refused.
    await expect(
      connectAs('reader', { passwords: different })
    ).rejects.toMatchObject({
      code: '28P01',
      message: `password authentication failed for user "${READER}"`,
    })
  })

  it('leaves the shared database matching the closed list', async () => {
    expect(await mainCatalogueDifferences()).toEqual([])
  })
})
