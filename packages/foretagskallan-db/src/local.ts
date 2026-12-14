/**
 * The one build command (spec Goal 2): build an empty, correct database in a local container
 * that this command starts itself. It takes no connection settings, never removes a container,
 * a volume or any data, and stores the generated passwords only in the container's environment
 * (and, on success, in .env.local for the developer).
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PACKAGE_ROOT, POSTGRES_IMAGE } from './constants'
import { ENV, DEFAULT_SUPERUSER_DATABASE, type SetupConfig } from './config'
import { docker, inspectContainer, waitForPostgres } from './docker'
import { runSetup } from './setup'
import { runMigrations } from './migrate'
import { checkAsOwner, formatCheckReport } from './check'

export const LOCAL_CONTAINER_NAME = 'foretagskallan-db-local'
export const LOCAL_LABEL_KEY = 'foretagskallan-db.role'
export const LOCAL_LABEL_VALUE = 'local'
export const LOCAL_HOST = '127.0.0.1'
export const LOCAL_PORT = 5434
export const LOCAL_ENV_FILE = path.join(PACKAGE_ROOT, '.env.local')

/** Names of the container environment variables that hold the generated passwords. */
const CONTAINER_ENV = {
  superuserPassword: 'POSTGRES_PASSWORD',
  owner: ENV.ownerPassword,
  writer: ENV.writerPassword,
  reader: ENV.readerPassword,
} as const

export class LocalBuildError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalBuildError'
  }
}

export function generatePassword(): string {
  return crypto.randomBytes(24).toString('base64url')
}

async function ensureContainer(
  log: (line: string) => void
): Promise<SetupConfig> {
  let info = await inspectContainer(LOCAL_CONTAINER_NAME)
  if (!info) {
    const passwords = {
      [CONTAINER_ENV.superuserPassword]: generatePassword(),
      [CONTAINER_ENV.owner]: generatePassword(),
      [CONTAINER_ENV.writer]: generatePassword(),
      [CONTAINER_ENV.reader]: generatePassword(),
    }
    await docker(
      [
        'run',
        '--detach',
        '--name',
        LOCAL_CONTAINER_NAME,
        '--label',
        `${LOCAL_LABEL_KEY}=${LOCAL_LABEL_VALUE}`,
        '--publish',
        `${LOCAL_HOST}:${LOCAL_PORT}:5432`,
        ...Object.keys(passwords).flatMap((name) => ['--env', name]),
        POSTGRES_IMAGE,
      ],
      passwords
    )
    info = await inspectContainer(LOCAL_CONTAINER_NAME)
    if (!info)
      throw new LocalBuildError(
        `container ${LOCAL_CONTAINER_NAME} did not appear after docker run`
      )
    log(
      `local: started container ${LOCAL_CONTAINER_NAME} (${info.id.slice(0, 12)}) on ${LOCAL_HOST}:${LOCAL_PORT}`
    )
  } else {
    if (info.labels[LOCAL_LABEL_KEY] !== LOCAL_LABEL_VALUE) {
      throw new LocalBuildError(
        `a container named ${LOCAL_CONTAINER_NAME} exists without the label ${LOCAL_LABEL_KEY}=${LOCAL_LABEL_VALUE}, ` +
          `so this command did not make it and will not use it. Rename or remove it yourself.`
      )
    }
    if (info.image !== POSTGRES_IMAGE) {
      throw new LocalBuildError(
        `container ${LOCAL_CONTAINER_NAME} runs ${info.image}, not the pinned image ${POSTGRES_IMAGE}. ` +
          `To start over, remove it yourself (docker rm -f -v ${LOCAL_CONTAINER_NAME}) and run this command again.`
      )
    }
    if (
      !info.postgresBindings.some(
        (b) => b.hostIp === LOCAL_HOST && b.hostPort === LOCAL_PORT
      )
    ) {
      throw new LocalBuildError(
        `container ${LOCAL_CONTAINER_NAME} is not published on ${LOCAL_HOST}:${LOCAL_PORT}`
      )
    }
    if (!info.running) {
      await docker(['start', info.id])
      log(
        `local: started existing container ${LOCAL_CONTAINER_NAME} (${info.id.slice(0, 12)})`
      )
    } else {
      log(
        `local: reusing running container ${LOCAL_CONTAINER_NAME} (${info.id.slice(0, 12)})`
      )
    }
  }
  const env = info.env
  const missing = Object.values(CONTAINER_ENV).filter((name) => !env[name])
  if (missing.length > 0) {
    throw new LocalBuildError(
      `container ${LOCAL_CONTAINER_NAME} lacks the environment variables ${missing.join(', ')}`
    )
  }
  return {
    server: { host: LOCAL_HOST, port: LOCAL_PORT },
    superuser: {
      user: env.POSTGRES_USER || 'postgres',
      password: env[CONTAINER_ENV.superuserPassword],
      database: DEFAULT_SUPERUSER_DATABASE,
    },
    passwords: {
      owner: env[CONTAINER_ENV.owner],
      writer: env[CONTAINER_ENV.writer],
      reader: env[CONTAINER_ENV.reader],
    },
  }
}

function writeEnvFile(config: SetupConfig): void {
  const lines = [
    `# Written by "pnpm run db:local" for the local container ${LOCAL_CONTAINER_NAME}. Never commit this file.`,
    `${ENV.host}=${config.server.host}`,
    `${ENV.port}=${config.server.port}`,
    `${ENV.superuser}=${config.superuser.user}`,
    `${ENV.superuserPassword}=${config.superuser.password}`,
    `${ENV.superuserDatabase}=${config.superuser.database}`,
    `${ENV.ownerPassword}=${config.passwords.owner}`,
    `${ENV.writerPassword}=${config.passwords.writer}`,
    `${ENV.readerPassword}=${config.passwords.reader}`,
    '',
  ]
  fs.writeFileSync(LOCAL_ENV_FILE, lines.join('\n'), { mode: 0o600 })
  fs.chmodSync(LOCAL_ENV_FILE, 0o600)
}

/** Start or reuse the local container, then setup, migrate to latest, and the catalogue check. */
export async function buildLocalDatabase(
  log: (line: string) => void
): Promise<void> {
  const config = await ensureContainer(log)
  await waitForPostgres(
    {
      host: config.server.host,
      port: config.server.port,
      user: config.superuser.user,
      password: config.superuser.password,
      database: config.superuser.database,
    },
    { containerId: LOCAL_CONTAINER_NAME }
  )
  await runSetup(config, log)
  const owner = { server: config.server, ownerPassword: config.passwords.owner }
  await runMigrations(owner, log)
  const differences = await checkAsOwner(owner)
  for (const line of formatCheckReport(differences)) log(line)
  if (differences.length > 0) {
    throw new LocalBuildError('the catalogue check found differences')
  }
  writeEnvFile(config)
  log(
    `local: wrote ${LOCAL_ENV_FILE} (mode 0600) with the ${ENV.host.replace(/_HOST$/, '_*')} variables for ${LOCAL_HOST}:${LOCAL_PORT}`
  )
}
