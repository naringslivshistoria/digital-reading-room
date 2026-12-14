/**
 * Fix 1, proof F4 (spec 01-database-package-review-fixes_1, goal 3): the 2-second lock limit is a
 * startup setting of the migrate connection only. A probe migration, run by db:migrate from a copy
 * of the package, sees lock_timeout = 2s; the same probe on a connection without the option sees
 * 0, so it can tell the two apart. db:check afterwards is OK, because no login carries the
 * setting. Control: the same value stored on the owner login by a superuser is reported by
 * db:check.
 *
 * Runs on a server of its own (accepted default 5.4.8): the probe's row in knex_migrations would
 * break Spec 01's proof 17 on the shared server.
 */
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import knex, { type Knex } from 'knex'
import { ownerConnection } from '../src/config'
import { knexConfig } from '../src/connection'
import { runMigrations } from '../src/migrate'
import { runSetup } from '../src/setup'
import {
  cliEnvFor,
  makePackageCopy,
  newPasswords,
  ownerConfigFor,
  runCli,
  setupConfigFor,
  startBareContainer,
  withConnection,
  type PackageCopy,
  type TestServer,
} from './harness'

const OWNER = 'foretagskallan_owner'
const PROBE = '20261211000000_probe_lock_timeout.js'
/** The probe writes the lock_timeout it sees to the file this variable names. */
const PROBE_OUT_ENV = 'FORETAGSKALLAN_TEST_PROBE_OUT'

const PROBE_SOURCE = `'use strict'
const fs = require('node:fs')

exports.up = async function up(knex) {
  const result = await knex.raw("SELECT current_setting('lock_timeout') AS value")
  fs.writeFileSync(process.env.${PROBE_OUT_ENV}, result.rows[0].value)
}

exports.down = async function down() {
  throw new Error('not reversible: write a new migration')
}
`

const loadMigration = createRequire(__filename)

describe('F4: lock_timeout = 2s is a startup setting of the migrate connection only', () => {
  let server: TestServer
  let copy: PackageCopy
  const passwords = newPasswords()

  beforeAll(async () => {
    server = await startBareContainer()
    await runSetup(setupConfigFor(server, passwords))
    await runMigrations(ownerConfigFor(server, passwords.owner))
    copy = makePackageCopy({ [PROBE]: PROBE_SOURCE })
  }, 120_000)

  afterAll(() => {
    copy?.remove()
    delete process.env[PROBE_OUT_ENV]
  })

  it('the probe can tell the two values apart: 0 on a connection without the option, 2s with it (nothing kept)', async () => {
    const probe = loadMigration(path.join(copy.migrationsDirectory, PROBE)) as {
      up: (db: Knex) => Promise<void>
    }
    const out = path.join(copy.root, 'probe-in-process.txt')
    process.env[PROBE_OUT_ENV] = out
    const seen: string[] = []
    for (const options of [{}, { lockTimeoutSeconds: 2 }]) {
      const db = knex(
        knexConfig(
          ownerConnection(ownerConfigFor(server, passwords.owner)),
          {},
          options
        )
      )
      try {
        const trx = await db.transaction()
        try {
          await probe.up(trx)
        } finally {
          await trx.rollback()
        }
      } finally {
        await db.destroy()
      }
      seen.push(fs.readFileSync(out, 'utf8'))
    }
    expect(seen).toEqual(['0', '2s'])
  })

  it('during db:migrate the probe sees lock_timeout = 2s, and db:check afterwards is OK', async () => {
    const out = path.join(copy.root, 'probe-db-migrate.txt')
    const migrate = await runCli(
      'db:migrate',
      { ...cliEnvFor(server, passwords), [PROBE_OUT_ENV]: out },
      { packageRoot: copy.root }
    )
    expect(migrate.stderr).toBe('')
    expect(migrate.lines).toEqual([
      `applied: ${PROBE}`,
      'migrate: 1 migration(s) applied',
    ])
    expect(migrate.exitCode).toBe(0)
    expect(fs.readFileSync(out, 'utf8')).toBe('2s')

    const check = await runCli('db:check', cliEnvFor(server, passwords))
    expect(check.stderr).toBe('')
    expect(check.lines).toEqual(['catalogue check: OK'])
    expect(check.exitCode).toBe(0)
  })

  it('control: a superuser storing lock_timeout = 2s on the owner login makes db:check report the setting', async () => {
    const asSuperuser = (sql: string) =>
      withConnection('superuser', (client) => client.query(sql), {
        server,
        database: 'postgres',
      })
    try {
      await asSuperuser(`ALTER ROLE ${OWNER} SET lock_timeout = '2s'`)
      const check = await runCli('db:check', cliEnvFor(server, passwords))
      expect(check.stderr).toBe('')
      expect(check.lines).toEqual([
        `difference: unexpected: login ${OWNER} has setting lock_timeout=2s`,
        'catalogue check: 1 difference(s)',
      ])
      expect(check.exitCode).toBe(1)
    } finally {
      await asSuperuser(`ALTER ROLE ${OWNER} RESET lock_timeout`)
    }
    const after = await runCli('db:check', cliEnvFor(server, passwords))
    expect(after.lines).toEqual(['catalogue check: OK'])
    expect(after.exitCode).toBe(0)
  })
})
