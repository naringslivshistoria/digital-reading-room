/**
 * Fix 1, proof F11 (spec 01-database-package-review-fixes_1, goal 9): a refused owner login
 * (28P01) names both causes. On a bare server, where the owner login does not exist, db:migrate
 * and db:check exit 1 with one stderr line naming a wrong password and a missing login. After
 * db:setup and db:migrate, a wrong owner password gives the same line for db:migrate, db:check
 * and db:unlock. Control: the right password exits 0 for each.
 *
 * Runs on a server of its own: the bare state is the point.
 */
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

const NAMES: Record<CliScript, string> = {
  'db:setup': 'setup',
  'db:migrate': 'migrate',
  'db:check': 'catalogue check',
  'db:unlock': 'unlock',
}

function refusedLine(script: CliScript): string {
  return (
    `${NAMES[script]} failed: the server refused the password of foretagskallan_owner (28P01): ` +
    'either FORETAGSKALLAN_DB_OWNER_PASSWORD is wrong, or the login does not exist on this ' +
    'server because db:setup has not run there\n'
  )
}

describe('F11: a refused owner login names both causes', () => {
  let server: TestServer
  const passwords = newPasswords()
  const wrongOwnerPassword = newPasswords().owner

  beforeAll(async () => {
    server = await startBareContainer()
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
      { server, database: 'postgres' }
    )
  }

  async function expectRefused(
    script: CliScript,
    ownerPassword: string
  ): Promise<void> {
    const result = await runCli(script, {
      ...cliEnvFor(server, passwords),
      [ENV.ownerPassword]: ownerPassword,
    })
    expect({
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
    }).toEqual({ exitCode: 1, stdout: '', stderr: refusedLine(script) })
  }

  for (const script of ['db:migrate', 'db:check'] as const) {
    it(`on a bare server, ${script} exits 1 with the 28P01 line`, async () => {
      await expectRefused(script, passwords.owner)
    })
  }

  describe('after db:setup and db:migrate', () => {
    beforeAll(async () => {
      for (const script of ['db:setup', 'db:migrate'] as const) {
        const result = await runCli(script, cliEnvFor(server, passwords))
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

    for (const script of ['db:migrate', 'db:check', 'db:unlock'] as const) {
      it(`a wrong owner password: ${script} exits 1 with the same line`, async () => {
        await expectRefused(script, wrongOwnerPassword)
      })
    }

    const expected = {
      'db:migrate': 'migrate: already at latest\n',
      'db:check': 'catalogue check: OK\n',
      'db:unlock': "unlock: knex's migration lock was not set\n",
    } as const

    for (const script of ['db:migrate', 'db:check', 'db:unlock'] as const) {
      it(`control: the right password, ${script} exits 0`, async () => {
        await waitForNoOwnerSessions()
        const result = await runCli(script, cliEnvFor(server, passwords))
        expect({
          exitCode: result.exitCode,
          stdout: result.stdout,
          stderr: result.stderr,
        }).toEqual({ exitCode: 0, stdout: expected[script], stderr: '' })
      })
    }
  })
})
