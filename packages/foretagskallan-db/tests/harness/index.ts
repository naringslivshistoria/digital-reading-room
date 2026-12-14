/**
 * Helpers for test files. Every connection goes through src/connection.ts with all fields
 * explicit; nothing here reads a connection setting from the environment.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import pg from 'pg'
import { runCatalogueCheck } from '../../src/catalogue'
import {
  DATABASE_NAME,
  LOGINS,
  LOGIN_KEYS,
  PACKAGE_ROOT,
  type LoginKey,
} from '../../src/constants'
import {
  connect,
  createPool,
  type ConnectionConfig,
  type Queryable,
} from '../../src/connection'
import { ENV, type OwnerConfig, type SetupConfig } from '../../src/config'
import { containerLogs } from '../../src/docker'
import { randomSecret, startTestContainer, type ServerInfo } from './containers'
import { readRunState, type RunState } from './state'

export { decoyProblems } from './decoy'
export type { ServerInfo } from './containers'
export type { RunState } from './state'

/** Who to connect as: the main server's superuser, or one of the three logins. */
export type Login = 'superuser' | LoginKey

/** A server this run started, with access to its server log. */
export interface TestServer extends ServerInfo {
  /** The server's log so far (the container's output). */
  serverLog(): Promise<string>
}

function withLog(server: ServerInfo): TestServer {
  return { ...server, serverLog: () => containerLogs(server.containerId) }
}

/** The run's state (coordinates, generated passwords). */
export function runState(): RunState {
  return readRunState()
}

/** The main server: built by globalSetup with the setup script and the migrations. */
export function mainServer(): TestServer {
  return withLog(readRunState().main)
}

/** The passwords the run generated for the three logins on the main server. */
export function testPasswords(): Readonly<Record<LoginKey, string>> {
  return readRunState().passwords
}

/** New random passwords for the three logins (printable ASCII). */
export function newPasswords(): Record<LoginKey, string> {
  return Object.fromEntries(
    LOGIN_KEYS.map((key) => [key, randomSecret()])
  ) as Record<LoginKey, string>
}

export interface ConnectionOptions {
  /** Database to connect to; default `foretagskallan`. */
  database?: string
  /** Server; default the main server. */
  server?: ServerInfo
  /** Login passwords; default the run's generated ones. */
  passwords?: Readonly<Record<LoginKey, string>>
  /** Open the session with default_transaction_read_only=on, as checkAsOwner does. */
  readOnly?: boolean
}

/** Explicit connection settings for a login. */
export function connectionFor(
  login: Login,
  options: ConnectionOptions = {}
): ConnectionConfig {
  const server = options.server ?? readRunState().main
  const database = options.database ?? DATABASE_NAME
  if (login === 'superuser') {
    return {
      host: server.host,
      port: server.port,
      user: server.superuser,
      password: server.superuserPassword,
      database,
    }
  }
  const passwords = options.passwords ?? readRunState().passwords
  return {
    host: server.host,
    port: server.port,
    user: LOGINS[login],
    password: passwords[login],
    database,
  }
}

/** A new, connected client. The caller ends it. */
export function connectAs(
  login: Login,
  options: ConnectionOptions = {}
): Promise<pg.Client> {
  return connect(connectionFor(login, options), {
    readOnly: options.readOnly ?? false,
  })
}

/** A pool of at most one connection for a login. The caller ends it. */
export function singleConnectionPool(
  login: Login,
  options: ConnectionOptions = {}
): pg.Pool {
  return createPool(connectionFor(login, options), 1, {
    readOnly: options.readOnly ?? false,
  })
}

/** Run `work` with a new client for a login, and always end the client. */
export async function withConnection<T>(
  login: Login,
  work: (client: pg.Client) => Promise<T>,
  options: ConnectionOptions = {}
): Promise<T> {
  const client = await connectAs(login, options)
  try {
    return await work(client)
  } finally {
    await client.end().catch(() => {})
  }
}

/** Run `work` inside BEGIN … ROLLBACK on `client`: nothing it does is kept. */
export async function inRolledBackTransaction<T>(
  client: Queryable,
  work: () => Promise<T>
): Promise<T> {
  await client.query('BEGIN')
  try {
    return await work()
  } finally {
    await client.query('ROLLBACK')
  }
}

/**
 * The messages of the whole catalogue check on the main database, run as the owner login. An
 * empty list means the shared database matches the closed list again.
 */
export function mainCatalogueDifferences(): Promise<string[]> {
  return withConnection('owner', async (client) =>
    (await runCatalogueCheck(client)).map((d) => d.message)
  )
}

const VECTOR_DIMENSIONS = 1536

/** The text form of a 1536-long vector with a 1 at position `hot` (mod 1536) and zeros elsewhere. */
export function unitVector(hot: number): string {
  const values = new Array<number>(VECTOR_DIMENSIONS).fill(0)
  values[((hot % VECTOR_DIMENSIONS) + VECTOR_DIMENSIONS) % VECTOR_DIMENSIONS] =
    1
  return `[${values.join(',')}]`
}

/** The columns a test chooses for a chunk row; every other NOT NULL column gets a fixed value. */
export interface TestChunk {
  documentId: number
  accessPaths: readonly string[]
  page?: number
  chunkIndex?: number
}

/**
 * Insert chunk rows on `client` (a writer connection, or a superuser connection inside a
 * transaction it rolls back). Plain INSERT without RETURNING. Returns the number inserted.
 */
export async function insertTestChunks(
  client: Queryable,
  chunks: readonly TestChunk[]
): Promise<number> {
  let inserted = 0
  for (const chunk of chunks) {
    const result = await client.query(
      `INSERT INTO chunks (document_id, access_paths, mime_type, page_count, page, chunk_index, text, embedding,
                           embedding_model, embedding_dims, text_hash, ocr_processed_at, ocr_model, ocr_version)
       VALUES ($1, $2::text[], 'application/pdf', $3, $3, $4, $5, $6::vector, 'test-model', 1536, $7,
               '2026-12-08T12:00:00Z', 'test-ocr', '1')`,
      [
        chunk.documentId,
        chunk.accessPaths,
        chunk.page ?? 1,
        chunk.chunkIndex ?? 0,
        `test text for document ${chunk.documentId}`,
        unitVector(chunk.documentId),
        `hash-${chunk.documentId}-${chunk.page ?? 1}-${chunk.chunkIndex ?? 0}`,
      ]
    )
    inserted += result.rowCount ?? 0
  }
  return inserted
}

/** Wait until a server's log contains `marker` (docker logs lag behind the server). */
export async function waitForLogText(
  server: TestServer,
  marker: string,
  timeoutMs = 15_000
): Promise<string> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const log = await server.serverLog()
    if (log.includes(marker)) return log
    if (Date.now() > deadline)
      throw new Error(
        `the server log of ${server.name} did not show ${JSON.stringify(marker)} in time`
      )
    await sleep(200)
  }
}

/**
 * Start an extra bare server (no setup, no migrations), optionally with extra server flags such
 * as ['-c', 'log_statement=all']. globalTeardown removes it.
 */
export async function startBareContainer(
  options: {
    serverFlags?: readonly string[]
    /** 'tcp' (default), or 'socket' to wait without any TCP connection (for a decoy). */
    wait?: 'tcp' | 'socket'
  } = {}
): Promise<TestServer> {
  const server = await startTestContainer({
    wait: options.wait ?? 'tcp',
    serverFlags: options.serverFlags,
    stateDir: readRunState().stateDir,
  })
  return withLog(server)
}

/** The library config of the setup script for a server. */
export function setupConfigFor(
  server: ServerInfo,
  passwords: Readonly<Record<LoginKey, string>> = testPasswords()
): SetupConfig {
  return {
    server: { host: server.host, port: server.port },
    superuser: {
      user: server.superuser,
      password: server.superuserPassword,
      database: 'postgres',
    },
    passwords,
  }
}

/** The library config of "migrate to latest" and the catalogue check for a server. */
export function ownerConfigFor(
  server: ServerInfo,
  ownerPassword: string = testPasswords().owner
): OwnerConfig {
  return { server: { host: server.host, port: server.port }, ownerPassword }
}

/** Every FORETAGSKALLAN_DB_* variable for a server, for runCli. */
export function cliEnvFor(
  server: ServerInfo,
  passwords: Readonly<Record<LoginKey, string>> = testPasswords()
): Record<string, string> {
  return {
    [ENV.host]: server.host,
    [ENV.port]: String(server.port),
    [ENV.superuser]: server.superuser,
    [ENV.superuserPassword]: server.superuserPassword,
    [ENV.superuserDatabase]: 'postgres',
    [ENV.ownerPassword]: passwords.owner,
    [ENV.writerPassword]: passwords.writer,
    [ENV.readerPassword]: passwords.reader,
  }
}

export type CliScript = 'db:setup' | 'db:migrate' | 'db:check' | 'db:unlock'

const CLI_FILES: Record<CliScript, string> = {
  'db:setup': 'setup.ts',
  'db:migrate': 'migrate.ts',
  'db:check': 'check.ts',
  'db:unlock': 'unlock.ts',
}

export interface CliResult {
  exitCode: number | null
  stdout: string
  stderr: string
  /** stdout split into non-empty lines. */
  lines: string[]
}

export interface RunCliOptions {
  /**
   * 'pnpm' (default): `pnpm --silent --dir <package> run <script>`, as another package would.
   * 'direct': the CLI file by absolute path with tsx, so the working directory stays outside.
   */
  via?: 'pnpm' | 'direct'
  /** Working directory; default the OS temp directory (outside the package). */
  cwd?: string
  /** The package to run the command from; default this package. A copy from makePackageCopy. */
  packageRoot?: string
}

/**
 * Run one of the db:* commands as a child process from a directory outside the package. `env`
 * is layered over this process's (hostile) environment; a value of undefined removes the
 * variable. Returns the exit code and output.
 */
export function runCli(
  script: CliScript,
  env: Readonly<Record<string, string | undefined>>,
  options: RunCliOptions = {}
): Promise<CliResult> {
  const childEnv: NodeJS.ProcessEnv = { ...process.env }
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) delete childEnv[name]
    else childEnv[name] = value
  }
  const packageRoot = options.packageRoot ?? PACKAGE_ROOT
  let args: string[]
  if ((options.via ?? 'pnpm') === 'pnpm') {
    const pnpm = process.env.npm_execpath
    if (!pnpm || !/pnpm/.test(path.basename(pnpm))) {
      throw new Error(
        'runCli needs pnpm: run the tests with "pnpm run test" (npm_execpath must point at pnpm)'
      )
    }
    args = [pnpm, '--silent', '--dir', packageRoot, 'run', script]
  } else {
    args = [
      require.resolve('tsx/cli'),
      path.join(packageRoot, 'src', 'cli', CLI_FILES[script]),
    ]
  }
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: options.cwd ?? os.tmpdir(),
      env: childEnv,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
    child.on('error', reject)
    child.on('close', (exitCode) =>
      resolve({
        exitCode,
        stdout,
        stderr,
        lines: stdout.split('\n').filter((line) => line.trim() !== ''),
      })
    )
  })
}

/** A copy of this package with probe migrations, made by makePackageCopy. */
export interface PackageCopy {
  /** The copy's root, for runCli's packageRoot. */
  root: string
  /** The copy's migrations folder: the package's migrations plus the probes. */
  migrationsDirectory: string
  /** Remove the copy. */
  remove(): void
}

/**
 * A copy of this package with extra migration files (spec fix 1, accepted default 5.4.6), so a
 * test can run db:migrate with a probe migration while the package's own migrations folder stays
 * as it is. The copy is a new directory under the OS temp directory, outside the package (proofs
 * 16 and 17 scan the package root). src/, migrations/, package.json and tsconfig.json are real
 * copies, so PACKAGE_ROOT and MIGRATIONS_DIRECTORY, which derive from __dirname, resolve to the
 * copy; only node_modules is a link to this package's. `probes` maps a file name to its source.
 * The caller removes the copy.
 */
export function makePackageCopy(
  probes: Readonly<Record<string, string>>
): PackageCopy {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'foretagskallan-db-copy-'))
  for (const dir of ['src', 'migrations']) {
    fs.cpSync(path.join(PACKAGE_ROOT, dir), path.join(root, dir), {
      recursive: true,
    })
  }
  for (const file of ['package.json', 'tsconfig.json']) {
    fs.copyFileSync(path.join(PACKAGE_ROOT, file), path.join(root, file))
  }
  fs.symlinkSync(
    path.join(PACKAGE_ROOT, 'node_modules'),
    path.join(root, 'node_modules'),
    'dir'
  )
  const migrationsDirectory = path.join(root, 'migrations')
  for (const [name, source] of Object.entries(probes)) {
    if (path.basename(name) !== name || !name.endsWith('.js')) {
      throw new Error(`makePackageCopy: ${name} is not a plain .js file name`)
    }
    fs.writeFileSync(path.join(migrationsDirectory, name), source)
  }
  return {
    root,
    migrationsDirectory,
    remove: () => fs.rmSync(root, { recursive: true, force: true }),
  }
}

/** Polls pg_stat_activity for sessions of a login waiting on a lock, made by watchLockWaits. */
export interface LockWaitWatcher {
  /** Stop polling, end the connection, and return every pid seen waiting on a lock. */
  stop(): Promise<number[]>
}

/**
 * Start polling a server's pg_stat_activity every `intervalMs` on one superuser connection, for
 * sessions of `login` with application_name foretagskallan-db (the package's connections) and
 * wait_event_type 'Lock'. Start it before the command it watches, so a short wait is not missed.
 */
export async function watchLockWaits(
  server: ServerInfo,
  login: LoginKey,
  intervalMs = 50
): Promise<LockWaitWatcher> {
  const client = await connectAs('superuser', { server, database: 'postgres' })
  const seen = new Set<number>()
  let stopped = false
  const poll = async (): Promise<void> => {
    while (!stopped) {
      const { rows } = await client.query<{ pid: number }>(
        `SELECT pid FROM pg_stat_activity
          WHERE usename = $1 AND application_name = 'foretagskallan-db' AND wait_event_type = 'Lock'`,
        [LOGINS[login]]
      )
      for (const row of rows) seen.add(row.pid)
      await sleep(intervalMs)
    }
  }
  let failure: unknown = undefined
  const polling = poll().catch((error: unknown) => {
    failure = error
  })
  return {
    stop: async () => {
      stopped = true
      await polling
      await client.end().catch(() => {})
      if (failure !== undefined) throw failure
      return [...seen].sort((a, b) => a - b)
    },
  }
}

/** What runCliWatchingLockWaits saw. */
export interface WatchedCliResult extends CliResult {
  /** From just before the child process was spawned until it closed. */
  elapsedMs: number
  /** Every pid of `login` seen waiting on a lock while the command ran. */
  lockWaitPids: number[]
}

/**
 * runCli, timed from just before the child is spawned until it closes, with watchLockWaits
 * polling the server from before the spawn until the child has closed.
 */
export async function runCliWatchingLockWaits(
  server: ServerInfo,
  login: LoginKey,
  script: CliScript,
  env: Readonly<Record<string, string | undefined>>,
  options: RunCliOptions = {}
): Promise<WatchedCliResult> {
  const watcher = await watchLockWaits(server, login)
  const started = Date.now()
  let result: CliResult
  try {
    result = await runCli(script, env, options)
  } catch (error) {
    await watcher.stop().catch(() => [])
    throw error
  }
  const elapsedMs = Date.now() - started
  return { ...result, elapsedMs, lockWaitPids: await watcher.stop() }
}
