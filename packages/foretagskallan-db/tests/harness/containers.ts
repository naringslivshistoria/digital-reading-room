/**
 * Containers the test run starts itself: label foretagskallan-db.role=test, a random name
 * suffix, published only on 127.0.0.1 at a port Docker picks, data on tmpfs.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { POSTGRES_IMAGE } from '../../src/constants'
import {
  containerLogs,
  docker,
  publishedPostgresPort,
  waitForPostgres,
} from '../../src/docker'

export const TEST_LABEL_KEY = 'foretagskallan-db.role'
export const TEST_LABEL_VALUE = 'test'
export const SUPERUSER = 'postgres'

/** Coordinates of a Postgres server in a container this run started. */
export interface ServerInfo {
  containerId: string
  name: string
  host: string
  port: number
  superuser: string
  superuserPassword: string
}

export function randomSecret(): string {
  return crypto.randomBytes(24).toString('base64url')
}

const CONTAINERS_FILE = 'containers.txt'

/** Remember a container id so that globalTeardown removes it. */
export function registerContainer(stateDir: string, containerId: string): void {
  fs.appendFileSync(path.join(stateDir, CONTAINERS_FILE), `${containerId}\n`, {
    mode: 0o600,
  })
}

export function registeredContainers(stateDir: string): string[] {
  const file = path.join(stateDir, CONTAINERS_FILE)
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
}

export interface StartOptions {
  /** Extra server flags, e.g. ['-c', 'log_connections=on']. */
  serverFlags?: readonly string[]
  /**
   * 'tcp': wait by connecting as the superuser over TCP (normal).
   * 'socket': wait without any TCP connection, via docker exec over the container's socket.
   */
  wait: 'tcp' | 'socket'
  /** Where to register the container for teardown. */
  stateDir: string
}

/** Start a bare server of the pinned image and wait until it accepts connections. */
export async function startTestContainer(
  options: StartOptions
): Promise<ServerInfo> {
  const name = `foretagskallan-db-test-${crypto.randomBytes(5).toString('hex')}`
  const superuserPassword = randomSecret()
  const { stdout } = await docker(
    [
      'run',
      '--detach',
      '--name',
      name,
      '--label',
      `${TEST_LABEL_KEY}=${TEST_LABEL_VALUE}`,
      '--publish',
      '127.0.0.1::5432',
      '--tmpfs',
      '/var/lib/postgresql/data',
      '--env',
      'POSTGRES_PASSWORD',
      POSTGRES_IMAGE,
      ...(options.serverFlags ?? []),
    ],
    { POSTGRES_PASSWORD: superuserPassword }
  )
  const containerId = stdout.trim()
  registerContainer(options.stateDir, containerId)
  const server: ServerInfo = {
    containerId,
    name,
    host: '127.0.0.1',
    port: await publishedPostgresPort(containerId),
    superuser: SUPERUSER,
    superuserPassword,
  }
  if (options.wait === 'tcp') {
    await waitForPostgres(
      {
        host: server.host,
        port: server.port,
        user: SUPERUSER,
        password: superuserPassword,
        database: 'postgres',
      },
      { containerId }
    )
  } else {
    await waitOverSocket(containerId)
  }
  return server
}

/**
 * Wait for the final server without opening a TCP connection. The image's entrypoint first runs
 * a temporary socket-only server for initialisation, so wait for its "init process complete"
 * line, then for pg_isready on the socket.
 */
async function waitOverSocket(
  containerId: string,
  timeoutMs = 120_000
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const logs = await containerLogs(containerId)
    if (logs.includes('PostgreSQL init process complete')) {
      try {
        await docker([
          'exec',
          containerId,
          'pg_isready',
          '--quiet',
          '--username',
          SUPERUSER,
        ])
        return
      } catch {
        // not ready yet
      }
    }
    await sleep(300)
  }
  throw new Error(`container ${containerId} did not become ready in time`)
}

/** Run one SQL query as the superuser inside the container, over its socket (no TCP). */
export async function psqlOverSocket(
  containerId: string,
  sql: string
): Promise<string> {
  const { stdout } = await docker([
    'exec',
    containerId,
    'psql',
    '-X',
    '-q',
    '-t',
    '-A',
    '-U',
    SUPERUSER,
    '-d',
    'postgres',
    '-c',
    sql,
  ])
  return stdout
}

/** Remove containers by the ids this run started. Never by name or label. */
export async function removeContainers(
  ids: readonly string[]
): Promise<string[]> {
  const failures: string[] = []
  for (const id of [...new Set(ids)]) {
    try {
      await docker(['rm', '--force', '--volumes', id])
    } catch (error) {
      if (!(
        error instanceof Error && /no such container/i.test(error.message)
      )) {
        failures.push(
          `${id}: ${error instanceof Error ? error.message : String(error)}`
        )
      }
    }
  }
  return failures
}
