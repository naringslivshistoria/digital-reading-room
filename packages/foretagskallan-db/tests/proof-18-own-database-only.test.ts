/**
 * Proof 18: the tests cannot run against a database they did not build.
 *
 * The test command (`jest`, through `pnpm run test`) takes no connection string. globalSetup
 * starts a decoy server first and points every variable a connection could fall back to
 * (DATABASE_URL, PG*, every FORETAGSKALLAN_DB_*) at it, with its real superuser credentials, and
 * only then starts and builds the main server. Any code path that reads a connection setting from
 * the environment would reach the decoy. globalTeardown runs the decoy detector at the very end
 * and fails the run if the decoy was touched: that is the final verdict.
 *
 * This file shows the set-up is what it claims (the variables point at the decoy, a different
 * server, and the main database was built anyway), and that the detector has teeth: on a control
 * decoy, a node-pg client with no settings at all, which falls back to PG*, is seen.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { ENV } from '../src/config'
import { PACKAGE_ROOT } from '../src/constants'
import {
  decoyProblems,
  runState,
  startBareContainer,
  withConnection,
  type TestServer,
} from './harness'

/** Every variable globalSetup points at the decoy. */
const HOSTILE_VARIABLES = [
  'DATABASE_URL',
  'PGHOST',
  'PGPORT',
  'PGUSER',
  'PGPASSWORD',
  'PGDATABASE',
  ...Object.values(ENV),
]

/** Run a node child with exactly this environment; return its exit code and output. */
function runNode(
  script: string,
  env: NodeJS.ProcessEnv
): Promise<{ exitCode: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', script], {
      cwd: PACKAGE_ROOT,
      env,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
    child.on('error', reject)
    child.on('close', (exitCode) => resolve({ exitCode, stdout, stderr }))
  })
}

/** Poll the detector until it reports something (docker logs lag behind the server). */
async function problemsWithin(
  containerId: string,
  timeoutMs = 15_000
): Promise<string[]> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const problems = await decoyProblems(containerId)
    if (problems.length > 0 || Date.now() > deadline) return problems
    await sleep(200)
  }
}

describe('Proof 18: the tests cannot run against a database they did not build', () => {
  it('the test command is plain jest: no argument, and nothing in it names a server', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8')
    ) as { scripts: Record<string, string> }
    expect(manifest.scripts.test).toBe('jest')
  })

  it('every fallback variable is set and points at the decoy, which is a different server from the main one', () => {
    const { decoy, main } = runState()
    expect(decoy.containerId).not.toBe(main.containerId)
    expect(decoy.port).not.toBe(main.port)
    for (const name of HOSTILE_VARIABLES) {
      expect({ name, set: (process.env[name] ?? '') !== '' }).toEqual({
        name,
        set: true,
      })
    }
    expect(process.env.DATABASE_URL).toBe(
      `postgres://${decoy.superuser}:${encodeURIComponent(decoy.superuserPassword)}@${decoy.host}:${decoy.port}/postgres`
    )
    expect(process.env.PGHOST).toBe(decoy.host)
    expect(process.env.PGPORT).toBe(String(decoy.port))
    expect(process.env.PGUSER).toBe(decoy.superuser)
    expect(process.env.PGPASSWORD).toBe(decoy.superuserPassword)
    expect(process.env.PGDATABASE).toBe('postgres')
    expect(process.env[ENV.host]).toBe(decoy.host)
    expect(process.env[ENV.port]).toBe(String(decoy.port))
    expect(process.env[ENV.superuser]).toBe(decoy.superuser)
    expect(process.env[ENV.superuserPassword]).toBe(decoy.superuserPassword)
    expect(process.env[ENV.superuserDatabase]).toBe('postgres')
    for (const name of [
      ENV.ownerPassword,
      ENV.writerPassword,
      ENV.readerPassword,
    ]) {
      expect(process.env[name]).toBe(decoy.superuserPassword)
    }
  })

  it('the main database was nevertheless built in the run’s own container: it has the tables', async () => {
    const tables = await withConnection('superuser', async (client) => {
      const { rows } = await client.query<{ name: string }>(
        `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname IN ('chunks', 'query_log')
          ORDER BY 1`
      )
      return rows.map((row) => row.name)
    })
    expect(tables).toEqual(['chunks', 'query_log'])
  })

  describe('control: the decoy detector sees a connection that fell back to PG*', () => {
    let controlDecoy: TestServer

    beforeAll(async () => {
      // Waited for over its socket, like the real decoy: no TCP connection of our own.
      controlDecoy = await startBareContainer({
        wait: 'socket',
        serverFlags: ['-c', 'log_connections=on'],
      })
    }, 120_000)

    it('a node-pg client with no settings, given only PG* variables, reaches the control decoy and the detector names it; the real decoy still reports nothing', async () => {
      expect(await decoyProblems(controlDecoy.containerId)).toEqual([])

      const result = await runNode(
        `const pg = require('pg')
         const client = new pg.Client()
         client.connect()
           .then(() => client.query('SELECT 1 AS one'))
           .then((r) => { console.log(JSON.stringify(r.rows)); return client.end() })
           .catch((error) => { console.error(error.message); process.exitCode = 1 })`,
        {
          PATH: process.env.PATH,
          PGHOST: controlDecoy.host,
          PGPORT: String(controlDecoy.port),
          PGUSER: controlDecoy.superuser,
          PGPASSWORD: controlDecoy.superuserPassword,
          PGDATABASE: 'postgres',
        }
      )
      expect(result.stderr).toBe('')
      expect(result.stdout.trim()).toBe('[{"one":1}]')
      expect(result.exitCode).toBe(0)

      const seen = await problemsWithin(controlDecoy.containerId)
      expect(seen).toHaveLength(1)
      expect(seen[0]).toMatch(
        /^TCP connection in the decoy's log: .*connection received: host=\S+ port=\d+$/
      )

      expect(await decoyProblems(runState().decoy.containerId)).toEqual([])
    })
  })
})
