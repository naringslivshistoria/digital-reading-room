/**
 * Proof 15: a missing password stops the setup script before it creates anything. On a bare
 * server, with one login-password variable unset (each of the three in turn), `db:setup` exits
 * non-zero and no foretagskallan* login and no foretagskallan database exist. Control: with all
 * three set, the same command on the same server creates them.
 *
 * The variable is removed explicitly (value undefined): the test process's environment holds a
 * hostile value for every FORETAGSKALLAN_DB_* variable, pointing at the decoy.
 */
import { ENV } from '../src/config'
import {
  cliEnvFor,
  mainCatalogueDifferences,
  newPasswords,
  runCli,
  startBareContainer,
  withConnection,
  type TestServer,
} from './harness'

const PASSWORD_VARIABLES = [
  ENV.ownerPassword,
  ENV.writerPassword,
  ENV.readerPassword,
] as const

describe('Proof 15: a missing password stops the setup script before it creates anything', () => {
  let server: TestServer
  const passwords = newPasswords()

  beforeAll(async () => {
    server = await startBareContainer()
  }, 120_000)

  /** Every foretagskallan* login and database on the bare server. */
  const ours = () =>
    withConnection(
      'superuser',
      async (client) =>
        (
          await client.query<{ what: string }>(
            `SELECT 'login ' || rolname AS what FROM pg_roles WHERE rolname LIKE 'foretagskallan%'
             UNION ALL SELECT 'database ' || datname FROM pg_database WHERE datname LIKE 'foretagskallan%'
             ORDER BY 1`
          )
        ).rows.map((row) => row.what),
      { server, database: 'postgres' }
    )

  it.each(PASSWORD_VARIABLES)(
    'with %s unset, db:setup exits non-zero and creates nothing',
    async (variable) => {
      expect(await ours()).toEqual([])
      const result = await runCli('db:setup', {
        ...cliEnvFor(server, passwords),
        [variable]: undefined,
      })
      expect(result.exitCode).not.toBe(0)
      expect(result.exitCode).not.toBeNull()
      expect(result.stderr.split('\n').filter(Boolean)).toEqual([
        `missing environment variable: ${variable}`,
      ])
      expect(result.lines).toEqual([])
      expect(await ours()).toEqual([])
    }
  )

  it('control: with all three set, the same command on the same server creates the three logins and the database', async () => {
    expect(await ours()).toEqual([])
    const result = await runCli('db:setup', cliEnvFor(server, passwords))
    expect(result.stderr).toBe('')
    expect(result.exitCode).toBe(0)
    expect(await ours()).toEqual([
      'database foretagskallan',
      'login foretagskallan_owner',
      'login foretagskallan_reader',
      'login foretagskallan_writer',
    ])
  })

  it('leaves the shared database matching the closed list', async () => {
    expect(await mainCatalogueDifferences()).toEqual([])
  })
})
