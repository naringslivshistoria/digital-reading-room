/**
 * Small wrappers around the docker CLI. Values that must stay secret (passwords) are passed to
 * a container with `-e NAME` and the value in the docker CLI's own environment, never in argv.
 */
import { execFile } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  connect,
  ConnectionFailedError,
  type ConnectionConfig,
} from './connection'

export interface DockerResult {
  stdout: string
  stderr: string
}

/** Run `docker <args>`. `env` is layered over this process's environment for the docker CLI only. */
export function docker(
  args: readonly string[],
  env: Record<string, string> = {}
): Promise<DockerResult> {
  return new Promise((resolve, reject) => {
    execFile(
      'docker',
      [...args],
      { env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          const reason = stderr.trim() || error.message
          reject(new Error(`docker ${args[0]} failed: ${reason}`))
        } else {
          resolve({ stdout, stderr })
        }
      }
    )
  })
}

export interface ContainerInfo {
  id: string
  name: string
  running: boolean
  status: string
  image: string
  labels: Record<string, string>
  env: Record<string, string>
  /** Host bindings of the container's port 5432/tcp. */
  postgresBindings: { hostIp: string; hostPort: number }[]
}

interface InspectJson {
  Id: string
  Name: string
  State: { Running: boolean; Status: string }
  Config: {
    Image: string
    Labels: Record<string, string> | null
    Env: string[] | null
  }
  NetworkSettings: {
    Ports: Record<string, { HostIp: string; HostPort: string }[] | null> | null
  }
  HostConfig: {
    PortBindings: Record<
      string,
      { HostIp: string; HostPort: string }[] | null
    > | null
  }
}

/** Inspect one container by exact name or id; null when there is no such container. */
export async function inspectContainer(
  nameOrId: string
): Promise<ContainerInfo | null> {
  let stdout: string
  try {
    ;({ stdout } = await docker([
      'container',
      'inspect',
      '--format',
      '{{json .}}',
      nameOrId,
    ]))
  } catch (error) {
    if (
      error instanceof Error &&
      /no such (container|object)/i.test(error.message)
    )
      return null
    throw error
  }
  const json = JSON.parse(stdout) as InspectJson
  const env: Record<string, string> = {}
  for (const entry of json.Config.Env ?? []) {
    const at = entry.indexOf('=')
    if (at > 0) env[entry.slice(0, at)] = entry.slice(at + 1)
  }
  const bindings =
    json.NetworkSettings.Ports?.['5432/tcp'] ??
    json.HostConfig.PortBindings?.['5432/tcp'] ??
    []
  return {
    id: json.Id,
    name: json.Name.replace(/^\//, ''),
    running: json.State.Running,
    status: json.State.Status,
    image: json.Config.Image,
    labels: json.Config.Labels ?? {},
    env,
    postgresBindings: (bindings ?? []).map((b) => ({
      hostIp: b.HostIp,
      hostPort: Number(b.HostPort),
    })),
  }
}

/** The host port Docker published for the container's 5432/tcp on 127.0.0.1. */
export async function publishedPostgresPort(
  containerId: string
): Promise<number> {
  const info = await inspectContainer(containerId)
  const binding = info?.postgresBindings.find(
    (b) => b.hostIp === '127.0.0.1' && b.hostPort > 0
  )
  if (!binding)
    throw new Error(
      `container ${containerId} has no port 5432 published on 127.0.0.1`
    )
  return binding.hostPort
}

/** The container's output (the Postgres server log goes to stderr), both streams together. */
export async function containerLogs(containerId: string): Promise<string> {
  const { stdout, stderr } = await docker(['logs', containerId])
  return stdout + stderr
}

/**
 * Wait until the server accepts a TCP connection with these credentials and answers a query.
 * Fails fast when the credentials are refused or the container stops.
 */
export async function waitForPostgres(
  config: ConnectionConfig,
  options: { containerId?: string; timeoutMs?: number } = {}
): Promise<void> {
  const deadline = Date.now() + (options.timeoutMs ?? 120_000)
  let lastError = 'no attempt'
  while (Date.now() < deadline) {
    try {
      const client = await connect(config)
      try {
        await client.query('SELECT 1')
        return
      } finally {
        await client.end().catch(() => {})
      }
    } catch (error) {
      const code = (error as { code?: string }).code
      // node-pg's own reason, as before: this function names the host and port itself.
      const reason =
        error instanceof ConnectionFailedError ? error.cause : error
      lastError = reason instanceof Error ? reason.message : String(reason)
      if (code === '28P01' || code === '28000') {
        throw new Error(
          `the server at ${config.host}:${config.port} refused the login ${config.user}: ${lastError}`,
          {
            cause: error,
          }
        )
      }
    }
    if (options.containerId) {
      const info = await inspectContainer(options.containerId)
      if (!info?.running)
        throw new Error(
          `container ${options.containerId} is not running (${info?.status ?? 'gone'})`
        )
    }
    await sleep(300)
  }
  throw new Error(
    `the server at ${config.host}:${config.port} did not accept connections in time: ${lastError}`
  )
}
