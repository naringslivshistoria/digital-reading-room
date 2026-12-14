/**
 * Fix 1, proof F10 (spec 01-database-package-review-fixes_1, goal 9): a connection failure gives
 * one clear line. db:setup, db:migrate, db:check and db:unlock against a closed port, once with
 * host 127.0.0.1 and once with localhost: each exits 1, prints nothing on stdout, and prints one
 * stderr line that names the host and port from the package's own config, and no password from
 * the environment in either stream. Control: the same four commands against a working, migrated
 * server of the test's own exit 0 and print their usual result on stdout.
 */
import net from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { ENV } from '../src/config'
import { LOGINS } from '../src/constants'
import {
  cliEnvFor,
  newPasswords,
  runCli,
  startBareContainer,
  withConnection,
  type CliScript,
  type TestServer,
} from './harness'
import { randomSecret } from './harness/containers'

const COMMANDS: readonly { script: CliScript; name: string }[] = [
  { script: 'db:setup', name: 'setup' },
  { script: 'db:migrate', name: 'migrate' },
  { script: 'db:check', name: 'catalogue check' },
  { script: 'db:unlock', name: 'unlock' },
]

/** A port on 127.0.0.1 that nothing listens on: bound by a server, then closed. */
function closedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        reject(new Error('no port'))
        return
      }
      server.close(() => resolve(address.port))
    })
  })
}

describe('F10: a connection failure gives one clear line', () => {
  const passwords = newPasswords()
  const superuserPassword = randomSecret()
  const secrets = [
    passwords.owner,
    passwords.writer,
    passwords.reader,
    superuserPassword,
  ]
  let port: number

  beforeAll(async () => {
    port = await closedPort()
  })

  for (const host of ['127.0.0.1', 'localhost']) {
    for (const { script, name } of COMMANDS) {
      it(`${script} against a closed port on ${host}: exit 1, stdout empty, one stderr line naming ${host} and the port`, async () => {
        const result = await runCli(script, {
          [ENV.host]: host,
          [ENV.port]: String(port),
          [ENV.superuser]: 'postgres',
          [ENV.superuserPassword]: superuserPassword,
          [ENV.superuserDatabase]: 'postgres',
          [ENV.ownerPassword]: passwords.owner,
          [ENV.writerPassword]: passwords.writer,
          [ENV.readerPassword]: passwords.reader,
        })
        const prefix = `${name} failed: could not connect to the server at ${host}:${port}`
        expect(result.exitCode).toBe(1)
        expect(result.stdout).toBe('')
        expect(result.stderr.endsWith('\n')).toBe(true)
        const lines = result.stderr.slice(0, -1).split('\n')
        expect(lines).toHaveLength(1)
        const [line] = lines
        expect(line === prefix || line.startsWith(`${prefix} (`)).toBe(true)
        if (line !== prefix) expect(line.endsWith(')')).toBe(true)
        for (const secret of secrets) {
          expect(result.stdout).not.toContain(secret)
          expect(result.stderr).not.toContain(secret)
        }
      })
    }
  }

  describe('control: a working, migrated server', () => {
    let server: TestServer
    const serverPasswords = newPasswords()

    beforeAll(async () => {
      server = await startBareContainer()
      const env = cliEnvFor(server, serverPasswords)
      for (const script of ['db:setup', 'db:migrate'] as const) {
        const result = await runCli(script, env)
        expect({
          script,
          exitCode: result.exitCode,
          stderr: result.stderr,
        }).toEqual({
          script,
          exitCode: 0,
          stderr: '',
        })
      }
    }, 120_000)

    /** Wait until no owner session is connected (a finished command's backend may linger). */
    async function waitForNoOwnerSessions(): Promise<void> {
      await withConnection(
        'superuser',
        async (client) => {
          const deadline = Date.now() + 10_000
          for (;;) {
            const { rows } = await client.query<{ n: number }>(
              `SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename = $1 AND datname = 'foretagskallan'`,
              [LOGINS.owner]
            )
            if (rows[0].n === 0) return
            if (Date.now() > deadline)
              throw new Error('owner sessions still connected')
            await sleep(100)
          }
        },
        { server }
      )
    }

    const expected: Record<CliScript, string> = {
      'db:setup': 'setup: no change\n',
      'db:migrate': 'migrate: already at latest\n',
      'db:check': 'catalogue check: OK\n',
      'db:unlock': "unlock: knex's migration lock was not set\n",
    }

    for (const { script } of COMMANDS) {
      it(`${script} exits 0 and prints its usual result`, async () => {
        await waitForNoOwnerSessions()
        const result = await runCli(script, cliEnvFor(server, serverPasswords))
        expect({
          exitCode: result.exitCode,
          stdout: result.stdout,
          stderr: result.stderr,
        }).toEqual({ exitCode: 0, stdout: expected[script], stderr: '' })
      })
    }
  })
})
