/**
 * Proof 16: no password is in git, and none reaches the server log. The servers here log every
 * statement (`-c log_statement=all`), which is harsher than the default. The first server also
 * logs in every other way a statement can reach the log: sampled durations, sampled
 * transactions, and the parse, rewrite and plan trees (SAMPLING_FLAGS).
 *
 * (a) Control: a plain failing CREATE ROLE … PASSWORD issued by the test does reach the log, so
 *     the search below can find a password when there is one.
 * (a') Control on the first server: a successful CREATE ROLE … PASSWORD wrapped only in the three
 *     settings the setup script used before (log_statement, log_min_error_statement,
 *     log_min_duration_statement) still reaches the log, through the sampling and parse-tree
 *     flags.
 * (b) Two db:setup runs: the first creates the logins, the second runs with other values and
 *     (since review fixes 1, goal 7) exits 1 naming all three logins, changing no password. A
 *     third run with the first values is the control: no change, exit 0.
 * (c) The password-bearing statement itself forced to fail: createLoginRole for a login that
 *     already exists.
 * (d) A whole run forced to fail part-way, after the logins were created: on a second server,
 *     the database exists with ALLOW_CONNECTIONS false.
 * Then the logs of both servers hold none of the password values used, none of the verifiers
 * stored on the first server, and no SCRAM verifier at all, and the package directory
 * (node_modules aside) holds none of the values either.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ENV } from '../src/config'
import { LOGIN_KEYS, PACKAGE_ROOT, type LoginKey } from '../src/constants'
import { createLoginRole } from '../src/setup'
import {
  cliEnvFor,
  connectAs,
  mainCatalogueDifferences,
  newPasswords,
  runCli,
  startBareContainer,
  waitForLogText,
  withConnection,
  type CliResult,
  type TestServer,
} from './harness'

const LOG_FLAGS = ['-c', 'log_statement=all'] as const

/** Every other way a successful statement reaches the log (on the first server). */
const SAMPLING_FLAGS = [
  '-c',
  'log_min_duration_sample=0',
  '-c',
  'log_statement_sample_rate=1',
  '-c',
  'log_transaction_sample_rate=1',
  '-c',
  'debug_print_parse=on',
  '-c',
  'debug_print_rewritten=on',
  '-c',
  'debug_print_plan=on',
] as const

/** Every file under `root`, node_modules aside, whose content contains one of `values`. */
function filesContaining(
  root: string,
  values: readonly string[]
): { file: string; value: string }[] {
  const hits: { file: string; value: string }[] = []
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) {
        const content = fs.readFileSync(full, 'latin1')
        for (const value of values)
          if (content.includes(value)) hits.push({ file: full, value })
      }
    }
  }
  walk(root)
  return hits
}

/** Make sure everything the server logged so far is in `docker logs`: log a sentinel and wait for it. */
async function flushedLog(server: TestServer): Promise<string> {
  const sentinel = `proof-16-sentinel-${crypto.randomBytes(6).toString('hex')}`
  await withConnection(
    'superuser',
    (client) => client.query(`SELECT $1::text AS sentinel`, [sentinel]),
    {
      server,
      database: 'postgres',
    }
  )
  return waitForLogText(server, sentinel)
}

const values = (passwords: Readonly<Record<LoginKey, string>>) => [
  passwords.owner,
  passwords.writer,
  passwords.reader,
]

function expectNoValueIn(result: CliResult, secrets: readonly string[]) {
  for (const secret of secrets) {
    expect(result.stdout).not.toContain(secret)
    expect(result.stderr).not.toContain(secret)
  }
  expect(result.stdout).not.toContain('SCRAM-SHA-256$')
  expect(result.stderr).not.toContain('SCRAM-SHA-256$')
}

describe('Proof 16: no password is in git, and none reaches the server log', () => {
  let first: TestServer
  let second: TestServer
  const firstRun = newPasswords()
  const secondRun = newPasswords()
  const forcedStatement = newPasswords()
  const partWay = newPasswords()
  /** The verifiers stored on the first server by the first db:setup run, read in (b). */
  let firstVerifiers: string[] = []

  /** The stored password of each login on the first server, read as the superuser. */
  const storedOnFirst = () =>
    withConnection(
      'superuser',
      async (client) =>
        (
          await client.query<{ password: string }>(
            `SELECT rolpassword AS password FROM pg_authid WHERE rolname LIKE 'foretagskallan%' ORDER BY rolname`
          )
        ).rows.map((row) => row.password),
      { server: first, database: 'postgres' }
    )

  beforeAll(async () => {
    ;[first, second] = await Promise.all([
      startBareContainer({ serverFlags: [...LOG_FLAGS, ...SAMPLING_FLAGS] }),
      startBareContainer({ serverFlags: LOG_FLAGS }),
    ])
  }, 120_000)

  it("(a') control: on the first server, a successful CREATE ROLE … PASSWORD wrapped only in the three old settings does appear in the log", async () => {
    const controlValue = `proof-16-sampled-${crypto.randomBytes(9).toString('hex')}`
    await withConnection(
      'superuser',
      async (client) => {
        await client.query('BEGIN')
        await client.query(`SET LOCAL log_statement = 'none'`)
        await client.query(`SET LOCAL log_min_error_statement = 'panic'`)
        await client.query(`SET LOCAL log_min_duration_statement = -1`)
        await client.query(
          `CREATE ROLE proof_16_sampled LOGIN PASSWORD '${controlValue}'`
        )
        await client.query('COMMIT')
      },
      { server: first, database: 'postgres' }
    )
    const log = await waitForLogText(first, controlValue)
    expect(log).toContain(controlValue)
  })

  it('(a) control: a plain failing CREATE ROLE … PASSWORD from the test does appear in the log', async () => {
    const controlValue = `proof-16-control-${crypto.randomBytes(9).toString('hex')}`
    await withConnection(
      'superuser',
      async (client) => {
        await expect(
          client.query(
            `CREATE ROLE pg_proof_16_control LOGIN PASSWORD '${controlValue}'`
          )
        ).rejects.toMatchObject({
          code: '42939',
          message: 'role name "pg_proof_16_control" is reserved',
        })
      },
      { server: first, database: 'postgres' }
    )
    const log = await waitForLogText(first, controlValue)
    expect(log).toContain(controlValue)
  })

  it('the setup script has no built-in password: with all three variables unset it exits non-zero naming each', async () => {
    const result = await runCli('db:setup', {
      ...cliEnvFor(first, firstRun),
      [ENV.ownerPassword]: undefined,
      [ENV.writerPassword]: undefined,
      [ENV.readerPassword]: undefined,
    })
    expect(result.exitCode).not.toBe(0)
    expect(result.exitCode).not.toBeNull()
    expect(result.stderr.split('\n').filter(Boolean)).toEqual([
      `missing environment variable: ${ENV.ownerPassword}`,
      `missing environment variable: ${ENV.writerPassword}`,
      `missing environment variable: ${ENV.readerPassword}`,
    ])
  })

  it('(b) two db:setup runs: the first creates the logins, the second exits 1 naming all three and changes no password; neither prints a password', async () => {
    const created = await runCli('db:setup', cliEnvFor(first, firstRun))
    expect(created.stderr).toBe('')
    expect(created.exitCode).toBe(0)
    expect(created.lines).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^change: create login foretagskallan_owner /),
      ])
    )
    expectNoValueIn(created, [...values(firstRun), first.superuserPassword])

    firstVerifiers = await storedOnFirst()
    expect(firstVerifiers).toHaveLength(3)

    const again = await runCli('db:setup', cliEnvFor(first, secondRun))
    expect(again.stderr.split('\n').filter(Boolean)).toEqual([
      `password mismatch: foretagskallan_owner: the stored password is different from ${ENV.ownerPassword}`,
      `password mismatch: foretagskallan_writer: the stored password is different from ${ENV.writerPassword}`,
      `password mismatch: foretagskallan_reader: the stored password is different from ${ENV.readerPassword}`,
      'setup: no password was changed; rotate each password named above by hand (see "Rotating a password" in the package README)',
    ])
    expect(again.exitCode).toBe(1)
    expect(again.lines).toEqual(['setup: no change'])
    expectNoValueIn(again, [
      ...values(secondRun),
      first.superuserPassword,
      ...firstVerifiers,
    ])

    // No stored password changed: the first run's values still log in, the second run's are refused.
    expect(await storedOnFirst()).toEqual(firstVerifiers)
    for (const key of LOGIN_KEYS) {
      const client = await connectAs(key, {
        server: first,
        passwords: firstRun,
      })
      await client.end()
      await expect(
        connectAs(key, { server: first, passwords: secondRun })
      ).rejects.toMatchObject({ code: '28P01' })
    }

    // Control: with the first run's values, the same command changes nothing and exits 0.
    const control = await runCli('db:setup', cliEnvFor(first, firstRun))
    expect(control.stderr).toBe('')
    expect(control.exitCode).toBe(0)
    expect(control.lines).toEqual(['setup: no change'])
    expectNoValueIn(control, [
      ...values(firstRun),
      first.superuserPassword,
      ...firstVerifiers,
    ])
  })

  it('(c) createLoginRole for a login that already exists fails, and its error carries neither the password nor the verifier', async () => {
    const client = await connectAs('superuser', {
      server: first,
      database: 'postgres',
    })
    const sampleRate = async () =>
      (
        await client.query<{ rate: string }>(
          `SELECT current_setting('log_transaction_sample_rate') AS rate`
        )
      ).rows[0].rate
    try {
      // The first server samples every transaction; createLoginRole turns that off for its
      // own transaction only, and puts the session's value back afterwards.
      expect(await sampleRate()).toBe('1')
      const failure = createLoginRole(
        client,
        'foretagskallan_owner',
        forcedStatement.owner
      )
      await expect(failure).rejects.toMatchObject({
        name: 'SetupError',
        message:
          'could not create login foretagskallan_owner: role "foretagskallan_owner" already exists',
      })
      const message = await failure.then(
        () => '',
        (error: unknown) =>
          error instanceof Error ? error.message : String(error)
      )
      expect(message).not.toContain(forcedStatement.owner)
      expect(message).not.toContain('SCRAM-SHA-256$')
      // The connection is usable afterwards: the transaction was rolled back.
      expect((await client.query('SELECT 1 AS one')).rows).toEqual([{ one: 1 }])
      expect(await sampleRate()).toBe('1')
    } finally {
      await client.end()
    }
  })

  it('(d) a run forced to fail part-way, after the logins were created, exits non-zero', async () => {
    await withConnection(
      'superuser',
      (client) =>
        client.query(
          'CREATE DATABASE foretagskallan WITH ALLOW_CONNECTIONS false'
        ),
      {
        server: second,
        database: 'postgres',
      }
    )
    const result = await runCli('db:setup', cliEnvFor(second, partWay))
    expect(result.exitCode).not.toBe(0)
    expect(result.exitCode).not.toBeNull()
    expect(result.stderr).toContain(
      'database "foretagskallan" is not currently accepting connections'
    )
    expectNoValueIn(result, [...values(partWay), second.superuserPassword])

    // Part-way: the three logins were created before the run failed.
    const logins = await withConnection(
      'superuser',
      async (client) =>
        (
          await client.query<{ name: string }>(
            `SELECT rolname AS name FROM pg_roles WHERE rolname LIKE 'foretagskallan%' ORDER BY 1`
          )
        ).rows.map((row) => row.name),
      { server: second, database: 'postgres' }
    )
    expect(logins).toEqual([
      'foretagskallan_owner',
      'foretagskallan_reader',
      'foretagskallan_writer',
    ])
  })

  it('the logs of both servers hold no password value used and no SCRAM verifier', async () => {
    const secrets = [
      ...values(firstRun),
      ...values(secondRun),
      ...values(forcedStatement),
      ...values(partWay),
      first.superuserPassword,
      second.superuserPassword,
      ...firstVerifiers,
    ]
    expect(firstVerifiers).toHaveLength(3)
    const failures = new Map([
      [first, 'ERROR:  role "foretagskallan_owner" already exists'],
      [
        second,
        'FATAL:  database "foretagskallan" is not currently accepting connections',
      ],
    ])
    for (const server of [first, second]) {
      const log = await flushedLog(server)
      // The log is the full statement log: it shows the setup's own statements and the forced failure.
      expect(log).toContain(
        'ALTER ROLE "foretagskallan_reader" SET "statement_timeout"'
      )
      expect(log).toContain(failures.get(server))
      const found = secrets.filter((secret) => log.includes(secret))
      expect(found).toEqual([])
      expect(log).not.toContain('SCRAM-SHA-256$')
    }
  })

  it('the package directory holds none of the password values (the search finds a value where there is one)', () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'proof-16-'))
    try {
      fs.writeFileSync(
        path.join(scratch, 'control.txt'),
        `x=${partWay.reader}\n`
      )
      expect(filesContaining(scratch, [partWay.reader])).toEqual([
        { file: path.join(scratch, 'control.txt'), value: partWay.reader },
      ])
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true })
    }
    const secrets = [
      ...values(firstRun),
      ...values(secondRun),
      ...values(forcedStatement),
      ...values(partWay),
    ]
    expect(filesContaining(PACKAGE_ROOT, secrets)).toEqual([])
  })

  it('leaves the shared database matching the closed list', async () => {
    expect(await mainCatalogueDifferences()).toEqual([])
  })
})
