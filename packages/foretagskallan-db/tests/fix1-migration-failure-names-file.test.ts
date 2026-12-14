/**
 * Fix 1, follow-up: a migration that fails is named. A probe migration whose `up` runs
 * SELECT 1/0: db:migrate, from a copy of the package with the probe, exits 1 with one stderr line
 * naming the probe and carrying Postgres's message. Control: a copy without the probe, on the same
 * fully migrated server, exits 0.
 *
 * Also: db:unlock refuses, and creates nothing, when knex's lock table does not exist (only
 * db:setup has run). Control: after db:migrate, db:unlock exits 0.
 *
 * Runs on a server of its own (accepted default 5.4.8).
 */
import { runSetup } from '../src/setup'
import {
  cliEnvFor,
  makePackageCopy,
  newPasswords,
  runCli,
  setupConfigFor,
  startBareContainer,
  withConnection,
  type PackageCopy,
  type TestServer,
} from './harness'

const PROBE = '20261212000000_probe_throws.js'
const PROBE_SOURCE = `'use strict'

exports.up = async function up(knex) {
  await knex.raw('SELECT 1/0')
}

exports.down = async function down() {
  throw new Error('not reversible: write a new migration')
}
`

describe('a failing migration is named; db:unlock refuses without a lock table', () => {
  let server: TestServer
  let probeCopy: PackageCopy | undefined
  let plainCopy: PackageCopy | undefined
  const passwords = newPasswords()

  beforeAll(async () => {
    server = await startBareContainer()
    await runSetup(setupConfigFor(server, passwords))
  }, 120_000)

  afterAll(() => {
    probeCopy?.remove()
    plainCopy?.remove()
  })

  async function lockTableExists(): Promise<boolean> {
    return withConnection(
      'superuser',
      async (client) =>
        (
          await client.query<{ exists: boolean }>(
            `SELECT to_regclass('public.knex_migrations_lock') IS NOT NULL AS exists`
          )
        ).rows[0].exists,
      { server }
    )
  }

  it('db:unlock refuses when knex lock table does not exist, and creates nothing', async () => {
    expect(await lockTableExists()).toBe(false)

    const result = await runCli('db:unlock', cliEnvFor(server, passwords))

    expect(result.stdout).toBe('')
    expect(result.stderr).toBe(
      "unlock refused: knex's lock table does not exist\n"
    )
    expect(result.exitCode).toBe(1)
    expect(await lockTableExists()).toBe(false)
  })

  it('control: after db:migrate, db:unlock exits 0 with the lock not set', async () => {
    const migrate = await runCli('db:migrate', cliEnvFor(server, passwords))
    expect(migrate.stderr).toBe('')
    expect(migrate.exitCode).toBe(0)
    expect(await lockTableExists()).toBe(true)

    const result = await runCli('db:unlock', cliEnvFor(server, passwords))

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe("unlock: knex's migration lock was not set\n")
    expect(result.exitCode).toBe(0)
  })

  it('db:migrate with a probe that runs SELECT 1/0 exits 1 with one line naming the probe', async () => {
    probeCopy = makePackageCopy({ [PROBE]: PROBE_SOURCE })

    const result = await runCli('db:migrate', cliEnvFor(server, passwords), {
      packageRoot: probeCopy.root,
    })

    expect(result.stdout).toBe('')
    expect(result.stderr).toBe(
      `migrate failed: migration ${PROBE} failed: SELECT 1/0 - division by zero\n`
    )
    expect(result.exitCode).toBe(1)
  })

  it('control: a copy without the probe, on the same server, is already at latest', async () => {
    plainCopy = makePackageCopy({})

    const result = await runCli('db:migrate', cliEnvFor(server, passwords), {
      packageRoot: plainCopy.root,
    })

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe('migrate: already at latest\n')
    expect(result.exitCode).toBe(0)
  })
})
