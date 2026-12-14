/**
 * Config objects for the library functions, and the one place that reads them from
 * environment variables (used only by the thin CLI files in src/cli).
 */
import { DATABASE_NAME, LOGINS, type LoginKey } from './constants'
import type { ConnectionConfig } from './connection'
import { isPrintableAscii } from './scram'

export interface ServerAddress {
  host: string
  port: number
}

export interface SuperuserCredentials {
  user: string
  password: string
  /** The maintenance database to connect to first. */
  database: string
}

/** What the setup script needs. */
export interface SetupConfig {
  server: ServerAddress
  superuser: SuperuserCredentials
  /**
   * The passwords of the three logins. Used to create a login that is missing, and compared
   * with the stored password of every login (setup fails on a mismatch; it never changes one).
   */
  passwords: Readonly<Record<LoginKey, string>>
}

/** What "migrate to latest" and the catalogue check need. */
export interface OwnerConfig {
  server: ServerAddress
  ownerPassword: string
}

/** Connection to our database as the owner login. */
export function ownerConnection(config: OwnerConfig): ConnectionConfig {
  return {
    host: config.server.host,
    port: config.server.port,
    user: LOGINS.owner,
    password: config.ownerPassword,
    database: DATABASE_NAME,
  }
}

/** Connection as the superuser, to the maintenance database or to another one. */
export function superuserConnection(
  config: SetupConfig,
  database = config.superuser.database
): ConnectionConfig {
  return {
    host: config.server.host,
    port: config.server.port,
    user: config.superuser.user,
    password: config.superuser.password,
    database,
  }
}

export const ENV = {
  host: 'FORETAGSKALLAN_DB_HOST',
  port: 'FORETAGSKALLAN_DB_PORT',
  superuser: 'FORETAGSKALLAN_DB_SUPERUSER',
  superuserPassword: 'FORETAGSKALLAN_DB_SUPERUSER_PASSWORD',
  superuserDatabase: 'FORETAGSKALLAN_DB_SUPERUSER_DATABASE',
  ownerPassword: 'FORETAGSKALLAN_DB_OWNER_PASSWORD',
  writerPassword: 'FORETAGSKALLAN_DB_WRITER_PASSWORD',
  readerPassword: 'FORETAGSKALLAN_DB_READER_PASSWORD',
} as const

export const DEFAULT_SUPERUSER_DATABASE = 'postgres'

/** Thrown when the environment is incomplete or invalid. Its message names every bad variable. */
export class ConfigError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(problems.join('\n'))
    this.name = 'ConfigError'
  }
}

type Env = Readonly<Record<string, string | undefined>>

class Reader {
  readonly problems: string[] = []
  constructor(private readonly env: Env) {}

  required(name: string): string {
    const value = this.env[name]
    if (value === undefined || value === '') {
      this.problems.push(`missing environment variable: ${name}`)
      return ''
    }
    return value
  }

  optional(name: string, fallback: string): string {
    const value = this.env[name]
    return value === undefined || value === '' ? fallback : value
  }

  port(name: string): number {
    const value = this.required(name)
    if (value === '') return 0
    const port = /^[0-9]{1,5}$/.test(value) ? Number(value) : NaN
    if (!(port >= 1 && port <= 65535)) {
      this.problems.push(
        `invalid environment variable: ${name} must be a port number (1-65535)`
      )
      return 0
    }
    return port
  }

  password(name: string): string {
    const value = this.required(name)
    if (value !== '' && !isPrintableAscii(value)) {
      this.problems.push(
        `invalid environment variable: ${name} must be printable ASCII`
      )
    }
    return value
  }

  done(): void {
    if (this.problems.length > 0) throw new ConfigError(this.problems)
  }
}

/** Read the setup script's config. Every variable is checked before anything connects. */
export function readSetupConfigFromEnv(env: Env): SetupConfig {
  const read = new Reader(env)
  const config: SetupConfig = {
    server: { host: read.required(ENV.host), port: read.port(ENV.port) },
    superuser: {
      user: read.required(ENV.superuser),
      password: read.password(ENV.superuserPassword),
      database: read.optional(
        ENV.superuserDatabase,
        DEFAULT_SUPERUSER_DATABASE
      ),
    },
    passwords: {
      owner: read.password(ENV.ownerPassword),
      writer: read.password(ENV.writerPassword),
      reader: read.password(ENV.readerPassword),
    },
  }
  read.done()
  return config
}

/** Read the config of "migrate to latest" and of the catalogue check. */
export function readOwnerConfigFromEnv(env: Env): OwnerConfig {
  const read = new Reader(env)
  const config: OwnerConfig = {
    server: { host: read.required(ENV.host), port: read.port(ENV.port) },
    ownerPassword: read.password(ENV.ownerPassword),
  }
  read.done()
  return config
}
