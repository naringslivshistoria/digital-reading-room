/**
 * Review fixes 1, F1 (goal 1): every kind of password mismatch fails setup and changes nothing.
 *
 * On a server of the test's own, set up with known passwords, four cases are run separately:
 * (1) the reader changes its own password; (2) the reader sets it NULL; (3) a superuser stores
 * it as md5; (4) a superuser stores a SCRAM verifier with 2,000,000,000 iterations, which would
 * take minutes to hash (written straight into pg_authid: ALTER ROLE … PASSWORD itself takes
 * time in proportion to the count, extrapolated to about 15 minutes). In every case a drifted reader setting (statement_timeout = 0) is also
 * present. Each time `db:setup` repairs the setting (its `change:` line and count line on
 * stdout), exits 1, names only the reader with the reason, then the line saying what to do; and
 * the reader's stored password is byte-identical before and after. Case 4 exits within 30
 * seconds. After each case a superuser puts the original verifier back.
 *
 * Control: the same password stored as SCRAM at 10,000 iterations (under the cap): exit 0.
 */
import crypto from 'node:crypto'
import type pg from 'pg'
import { ENV } from '../src/config'
import { scramSha256Verifier } from '../src/scram'
import { runSetup } from '../src/setup'
import {
  cliEnvFor,
  connectAs,
  newPasswords,
  runCli,
  setupConfigFor,
  startBareContainer,
  withConnection,
  type CliResult,
  type TestServer,
} from './harness'

const READER = 'foretagskallan_reader'
const LAST_LINE =
  'setup: no password was changed; rotate each password named above by hand (see "Rotating a password" in the package README)'
const SETTING_CHANGE = `change: login ${READER}: set statement_timeout = 10s`
const HUGE_ITERATIONS = 2_000_000_000

describe('F1: every kind of password mismatch fails setup and changes nothing', () => {
  let server: TestServer
  const passwords = newPasswords()
  let original = ''

  const asSuperuser = <T>(work: (client: pg.Client) => Promise<T>) =>
    withConnection('superuser', work, { server, database: 'postgres' })

  /** The reader's stored password (`pg_authid.rolpassword`), read as the superuser. */
  const storedReaderPassword = () =>
    asSuperuser(
      async (client) =>
        (
          await client.query<{ password: string | null }>(
            `SELECT rolpassword AS password FROM pg_authid WHERE rolname = $1`,
            [READER]
          )
        ).rows[0].password
    )

  /** Store a verifier as the reader's password with ALTER ROLE, as the superuser. */
  const storeAsSuperuser = (value: string) =>
    asSuperuser((client) =>
      client.query(`ALTER ROLE ${READER} PASSWORD '${value}'`)
    )

  /** The drifted setting each case also carries; setup repairs it. */
  const driftReaderSetting = () =>
    asSuperuser((client) =>
      client.query(`ALTER ROLE ${READER} SET statement_timeout = 0`)
    )

  const runSetupCli = () => runCli('db:setup', cliEnvFor(server, passwords))

  /** The common shape of a mismatch run: the setting repaired, exit 1, only the reader named. */
  function expectReaderMismatch(result: CliResult, reasonLine: string) {
    expect(result.lines).toEqual([SETTING_CHANGE, 'setup: 1 change(s)'])
    expect(result.exitCode).toBe(1)
    expect(result.stderr.split('\n').filter(Boolean)).toEqual([
      `password mismatch: ${READER}: ${reasonLine}`,
      LAST_LINE,
    ])
  }

  beforeAll(async () => {
    server = await startBareContainer()
    await runSetup(setupConfigFor(server, passwords))
    const stored = await storedReaderPassword()
    if (stored === null) throw new Error('setup stored no reader password')
    original = stored
    expect(original).toMatch(/^SCRAM-SHA-256\$4096:/)
  }, 120_000)

  afterEach(async () => {
    // Put the original verifier back, then let setup repair anything else a failed case left
    // (it must now pass: the password matches again).
    await storeAsSuperuser(original)
    expect(await storedReaderPassword()).toBe(original)
    await runSetup(setupConfigFor(server, passwords))
  })

  it('(1) the reader changes its own password: exit 1, "different", stored password untouched by setup', async () => {
    await driftReaderSetting()
    const reader = await connectAs('reader', { server, passwords })
    try {
      await reader.query(
        `ALTER ROLE ${READER} PASSWORD '${newPasswords().reader}'`
      )
    } finally {
      await reader.end()
    }
    const before = await storedReaderPassword()
    expect(before).not.toBe(original)
    expect(before).toMatch(/^SCRAM-SHA-256\$/)

    const result = await runSetupCli()
    expectReaderMismatch(
      result,
      `the stored password is different from ${ENV.readerPassword}`
    )
    expect(await storedReaderPassword()).toBe(before)
  })

  it('(2) the reader sets its password NULL: exit 1, "no password is stored", still NULL', async () => {
    await driftReaderSetting()
    const reader = await connectAs('reader', { server, passwords })
    try {
      await reader.query(`ALTER ROLE ${READER} PASSWORD NULL`)
    } finally {
      await reader.end()
    }
    expect(await storedReaderPassword()).toBeNull()

    const result = await runSetupCli()
    expectReaderMismatch(result, 'no password is stored')
    expect(await storedReaderPassword()).toBeNull()
  })

  it('(3) a superuser stores the password as md5: exit 1, "not SCRAM-SHA-256", the md5 value untouched', async () => {
    await driftReaderSetting()
    await asSuperuser(async (client) => {
      await client.query(`SET password_encryption = 'md5'`)
      await client.query(`ALTER ROLE ${READER} PASSWORD '${passwords.reader}'`)
    })
    const before = await storedReaderPassword()
    expect(before).toBe(
      'md5' +
        crypto
          .createHash('md5')
          .update(passwords.reader + READER)
          .digest('hex')
    )

    const result = await runSetupCli()
    expectReaderMismatch(result, 'the stored password is not SCRAM-SHA-256')
    expect(await storedReaderPassword()).toBe(before)
  })

  it('(4) a superuser stores a verifier with 2,000,000,000 iterations: exit 1 within 30 s, "above the cap", untouched', async () => {
    await driftReaderSetting()
    const huge =
      `SCRAM-SHA-256$${HUGE_ITERATIONS}:${crypto.randomBytes(16).toString('base64')}` +
      `$${crypto.randomBytes(32).toString('base64')}:${crypto.randomBytes(32).toString('base64')}`
    // Not with ALTER ROLE … PASSWORD: on the pinned image that statement's time grows with the
    // verifier's iteration count (measured 2026-12-11: 0.07 s at 4,096, 1.91 s at 4,096,000,
    // 9.24 s at 20,480,000; at 2,000,000,000 it had not finished after 120 s). So Postgres
    // hashes the verifier as it stores it (inferred: probably its empty-password check), which
    // extrapolates to about 15 minutes here. A superuser writes the catalogue row directly
    // instead, which stored the string as it is in 0.09 s. The control below stores a verifier
    // of the same shape with ALTER ROLE, so Postgres does accept that shape as a verifier.
    await asSuperuser((client) =>
      client.query(`UPDATE pg_authid SET rolpassword = $1 WHERE rolname = $2`, [
        huge,
        READER,
      ])
    )
    // Postgres holds exactly the verifier sent, not the hash of a clear password.
    expect(await storedReaderPassword()).toBe(huge)

    const started = Date.now()
    const result = await runSetupCli()
    const elapsedMs = Date.now() - started
    expect(elapsedMs).toBeLessThan(30_000)
    expectReaderMismatch(
      result,
      `the stored verifier has ${HUGE_ITERATIONS} iterations, above the cap of 100000`
    )
    expect(await storedReaderPassword()).toBe(huge)
  })

  it('control: the same password stored as SCRAM at 10,000 iterations: the setting is repaired and setup exits 0', async () => {
    await driftReaderSetting()
    const tenThousand = scramSha256Verifier(
      passwords.reader,
      crypto.randomBytes(16),
      10_000
    )
    expect(tenThousand).toMatch(/^SCRAM-SHA-256\$10000:/)
    await storeAsSuperuser(tenThousand)
    expect(await storedReaderPassword()).toBe(tenThousand)

    const result = await runSetupCli()
    expect(result.stderr).toBe('')
    expect(result.exitCode).toBe(0)
    expect(result.lines).toEqual([SETTING_CHANGE, 'setup: 1 change(s)'])
    expect(await storedReaderPassword()).toBe(tenThousand)
    // The 10,000-iteration verifier is a working password for the reader.
    const reader = await connectAs('reader', { server, passwords })
    await reader.end()
  })
})
