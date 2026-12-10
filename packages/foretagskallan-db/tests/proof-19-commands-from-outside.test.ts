/**
 * Proof 19 (Goal 9): another package can build a test database without importing code. From a
 * directory outside the package, with only environment variables set, `db:setup`, `db:migrate`
 * and `db:check` run in that order on a bare server through pnpm, and exit 0.
 *
 * The child processes inherit this run's hostile environment (PG*, DATABASE_URL pointing at the
 * decoy); only the FORETAGSKALLAN_DB_* variables are set for the bare server.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PACKAGE_ROOT } from '../src/constants'
import {
  cliEnvFor,
  mainCatalogueDifferences,
  newPasswords,
  runCli,
  startBareContainer,
  withConnection,
} from './harness'

describe('Proof 19: setup, migrate and check run from outside the package with environment variables alone', () => {
  let outside: string

  beforeAll(() => {
    outside = fs.mkdtempSync(
      path.join(os.tmpdir(), 'proof-19-another-package-')
    )
    expect(path.relative(PACKAGE_ROOT, outside).startsWith('..')).toBe(true)
  })

  afterAll(() => {
    fs.rmSync(outside, { recursive: true, force: true })
  })

  it('db:setup, db:migrate and db:check via pnpm, in that order, on a bare server, each exit 0', async () => {
    const server = await startBareContainer()
    const passwords = newPasswords()
    const env = cliEnvFor(server, passwords)

    const setup = await runCli('db:setup', env, { via: 'pnpm', cwd: outside })
    expect(setup.stderr).toBe('')
    expect(setup.exitCode).toBe(0)
    expect(setup.lines.at(-1)).toMatch(/^setup: \d+ change\(s\)$/)
    expect(
      setup.lines.slice(0, -1).every((line) => line.startsWith('change: '))
    ).toBe(true)

    const migrate = await runCli('db:migrate', env, {
      via: 'pnpm',
      cwd: outside,
    })
    expect(migrate.stderr).toBe('')
    expect(migrate.exitCode).toBe(0)
    expect(migrate.lines).toEqual([
      'applied: 20261208120000_chunks.js',
      'applied: 20261208120100_query_log.js',
      'migrate: 2 migration(s) applied',
    ])

    const check = await runCli('db:check', env, { via: 'pnpm', cwd: outside })
    expect(check.stderr).toBe('')
    expect(check.lines).toEqual(['catalogue check: OK'])
    expect(check.exitCode).toBe(0)

    // The database the commands built is real: the tables exist and the owner owns them.
    await withConnection(
      'owner',
      async (client) => {
        const { rows } = await client.query(
          `SELECT c.relname AS name FROM pg_class c WHERE c.relname IN ('chunks', 'query_log')
              AND pg_get_userbyid(c.relowner) = 'foretagskallan_owner' ORDER BY 1`
        )
        expect(rows).toEqual([{ name: 'chunks' }, { name: 'query_log' }])
      },
      { server, passwords }
    )

    // By absolute path with tsx, the working directory still outside: the migrations directory
    // is found from the file's location, not from the working directory.
    const directMigrate = await runCli('db:migrate', env, {
      via: 'direct',
      cwd: outside,
    })
    expect(directMigrate.stderr).toBe('')
    expect(directMigrate.lines).toEqual(['migrate: already at latest'])
    expect(directMigrate.exitCode).toBe(0)

    const directCheck = await runCli('db:check', env, {
      via: 'direct',
      cwd: outside,
    })
    expect(directCheck.lines).toEqual(['catalogue check: OK'])
    expect(directCheck.exitCode).toBe(0)

    // Nothing was written into the outside directory.
    expect(fs.readdirSync(outside)).toEqual([])
  }, 180_000)

  it('leaves the shared database matching the closed list', async () => {
    expect(await mainCatalogueDifferences()).toEqual([])
  })
})
