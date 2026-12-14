/**
 * Review fixes 1, F2 (goal 7, with Spec 01's proofs 2 and 16 as changed): a password mismatch
 * fails setup, names exactly the mismatched logins, changes no stored password, and puts no
 * password and no verifier in setup's output or in the server log.
 *
 * On a server of the test's own that logs every statement (`-c log_statement=all`), set up with
 * known passwords: `db:setup` with a different reader password, then with all three different,
 * each exits 1 naming exactly those logins; the stored verifiers are byte-identical afterwards;
 * the original passwords still log in and the different ones are refused. Then neither stream
 * of any run, nor the server log, holds a password used or any stored verifier (read from
 * pg_authid), while the log does hold setup's own read of pg_authid. The library function
 * runSetup throws PasswordMismatchError in the same case, so its callers fail too.
 *
 * Control: with the original passwords, `setup: no change`, exit 0.
 */
import crypto from 'node:crypto'
import { ENV } from '../src/config'
import { LOGIN_KEYS, LOGINS, type LoginKey } from '../src/constants'
import { PasswordMismatchError, runSetup } from '../src/setup'
import {
  cliEnvFor,
  connectAs,
  newPasswords,
  runCli,
  setupConfigFor,
  startBareContainer,
  waitForLogText,
  withConnection,
  type CliResult,
  type TestServer,
} from './harness'

const LAST_LINE =
  'setup: no password was changed; rotate each password named above by hand (see "Rotating a password" in the package README)'

const PASSWORD_VARIABLE: Readonly<Record<LoginKey, string>> = {
  owner: ENV.ownerPassword,
  writer: ENV.writerPassword,
  reader: ENV.readerPassword,
}

const differentLine = (key: LoginKey) =>
  `password mismatch: ${LOGINS[key]}: the stored password is different from ${PASSWORD_VARIABLE[key]}`

describe('F2: a password mismatch fails setup, changes nothing, and leaks no password or verifier', () => {
  let server: TestServer
  const original = newPasswords()
  const different = newPasswords()
  /** The verifiers setup stored for the three logins (owner, writer, reader). */
  let verifiers: string[] = []
  /** Every run's result, searched for secrets at the end. */
  const results: CliResult[] = []

  const storedVerifiers = () =>
    withConnection(
      'superuser',
      async (client) => {
        const { rows } = await client.query<{
          name: string
          password: string
        }>(
          `SELECT rolname AS name, rolpassword AS password FROM pg_authid WHERE rolname LIKE 'foretagskallan%'`
        )
        return LOGIN_KEYS.map(
          (key) => rows.find((row) => row.name === LOGINS[key])?.password ?? ''
        )
      },
      { server, database: 'postgres' }
    )

  const secrets = () => [
    ...Object.values(original),
    ...Object.values(different),
    server.superuserPassword,
    ...verifiers,
  ]

  /** Each original password still logs in; each password in `refused` is refused for its login. */
  async function expectOriginalsLogIn(refused: readonly LoginKey[]) {
    for (const key of LOGIN_KEYS) {
      const client = await connectAs(key, { server, passwords: original })
      await client.end()
    }
    for (const key of refused) {
      await expect(
        connectAs(key, { server, passwords: different })
      ).rejects.toMatchObject({
        code: '28P01',
        message: `password authentication failed for user "${LOGINS[key]}"`,
      })
    }
  }

  beforeAll(async () => {
    server = await startBareContainer({
      serverFlags: ['-c', 'log_statement=all'],
    })
    await runSetup(setupConfigFor(server, original))
    verifiers = await storedVerifiers()
    for (const verifier of verifiers)
      expect(verifier).toMatch(/^SCRAM-SHA-256\$4096:/)
  }, 120_000)

  it('a different reader password: exit 1 naming only the reader; no stored password changes', async () => {
    const result = await runCli(
      'db:setup',
      cliEnvFor(server, { ...original, reader: different.reader })
    )
    results.push(result)
    expect(result.stderr.split('\n').filter(Boolean)).toEqual([
      differentLine('reader'),
      LAST_LINE,
    ])
    expect(result.exitCode).toBe(1)
    expect(result.lines).toEqual(['setup: no change'])
    expect(await storedVerifiers()).toEqual(verifiers)
    await expectOriginalsLogIn(['reader'])
  })

  it('all three passwords different: exit 1 naming the three logins in order; no stored password changes', async () => {
    const result = await runCli('db:setup', cliEnvFor(server, different))
    results.push(result)
    expect(result.stderr.split('\n').filter(Boolean)).toEqual([
      differentLine('owner'),
      differentLine('writer'),
      differentLine('reader'),
      LAST_LINE,
    ])
    expect(result.exitCode).toBe(1)
    expect(result.lines).toEqual(['setup: no change'])
    expect(await storedVerifiers()).toEqual(verifiers)
    await expectOriginalsLogIn(LOGIN_KEYS)
  })

  it('the library function throws PasswordMismatchError on a mismatch, after its count line, so library callers fail too', async () => {
    const lines: string[] = []
    const run = runSetup(
      setupConfigFor(server, { ...original, writer: different.writer }),
      (line) => lines.push(line)
    )
    await expect(run).rejects.toBeInstanceOf(PasswordMismatchError)
    await expect(run).rejects.toMatchObject({
      name: 'PasswordMismatchError',
      lines: [differentLine('writer'), LAST_LINE],
      changes: [],
    })
    expect(lines).toEqual(['setup: no change'])
    expect(await storedVerifiers()).toEqual(verifiers)
  })

  it('control: with the original passwords, setup: no change, exit 0', async () => {
    const result = await runCli('db:setup', cliEnvFor(server, original))
    results.push(result)
    expect(result.stderr).toBe('')
    expect(result.exitCode).toBe(0)
    expect(result.lines).toEqual(['setup: no change'])
  })

  it("no run's stdout or stderr holds a password or a verifier", () => {
    expect(results).toHaveLength(3)
    for (const result of results) {
      const found = secrets().filter(
        (secret) =>
          result.stdout.includes(secret) || result.stderr.includes(secret)
      )
      expect(found).toEqual([])
      expect(result.stdout).not.toContain('SCRAM-SHA-256$')
      expect(result.stderr).not.toContain('SCRAM-SHA-256$')
    }
  })

  it('the server log (every statement) shows setup reading pg_authid, and holds no password or verifier', async () => {
    const sentinel = `fix1-f02-sentinel-${crypto.randomBytes(6).toString('hex')}`
    await withConnection(
      'superuser',
      (client) => client.query(`SELECT $1::text AS sentinel`, [sentinel]),
      { server, database: 'postgres' }
    )
    const log = await waitForLogText(server, sentinel)
    // The log is the full statement log, including the statement that read the stored passwords.
    expect(log).toContain(
      'SELECT rolname AS name, rolpassword AS password FROM pg_authid WHERE rolname = ANY($1::text[])'
    )
    expect(log).toContain(
      'ALTER ROLE "foretagskallan_reader" SET "statement_timeout"'
    )
    expect(secrets().filter((secret) => log.includes(secret))).toEqual([])
    expect(log).not.toContain('SCRAM-SHA-256$')
  })
})
