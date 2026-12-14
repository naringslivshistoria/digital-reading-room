/**
 * Before any test: (a) start a decoy container that logs every connection, wait for it without
 * TCP, and point every fallback variable of this process (DATABASE_URL, PG*, and all
 * FORETAGSKALLAN_DB_*) at it with its real superuser credentials; (b) only then start the main
 * container and build it with the library's setup and migrate functions. Any code path that
 * reads the environment instead of its explicit config, also during the build, then hits the
 * decoy, which globalTeardown detects.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LOGIN_KEYS, type LoginKey } from '../../src/constants'
import { ENV } from '../../src/config'
import { runSetup } from '../../src/setup'
import { runMigrations } from '../../src/migrate'
import {
  randomSecret,
  registeredContainers,
  removeContainers,
  startTestContainer,
  type ServerInfo,
} from './containers'
import { STATE_ENV, writeRunState } from './state'

export default async function globalSetup(): Promise<void> {
  const stateDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'foretagskallan-db-test-')
  )
  fs.chmodSync(stateDir, 0o700)
  try {
    const passwords = Object.fromEntries(
      LOGIN_KEYS.map((key) => [key, randomSecret()])
    ) as Record<LoginKey, string>

    // The decoy first, and every fallback variable pointed at it, before anything connects
    // anywhere: a fallback to the environment while the main database is built then goes to
    // the decoy (and is caught by globalTeardown), never to an unrelated server on this machine.
    const decoy = await startTestContainer({
      wait: 'socket',
      serverFlags: ['-c', 'log_connections=on'],
      stateDir,
    })
    pointFallbacksAt(decoy)

    const main = await startTestContainer({ wait: 'tcp', stateDir })
    await runSetup({
      server: { host: main.host, port: main.port },
      superuser: {
        user: main.superuser,
        password: main.superuserPassword,
        database: 'postgres',
      },
      passwords,
    })
    await runMigrations({
      server: { host: main.host, port: main.port },
      ownerPassword: passwords.owner,
    })

    process.env[STATE_ENV] = writeRunState({ stateDir, main, decoy, passwords })
  } catch (error) {
    await removeContainers(registeredContainers(stateDir))
    fs.rmSync(stateDir, { recursive: true, force: true })
    throw error
  }
}

function pointFallbacksAt(decoy: ServerInfo): void {
  const hostile: Record<string, string> = {
    DATABASE_URL: `postgres://${decoy.superuser}:${encodeURIComponent(decoy.superuserPassword)}@${decoy.host}:${decoy.port}/postgres`,
    PGHOST: decoy.host,
    PGPORT: String(decoy.port),
    PGUSER: decoy.superuser,
    PGPASSWORD: decoy.superuserPassword,
    PGDATABASE: 'postgres',
    [ENV.host]: decoy.host,
    [ENV.port]: String(decoy.port),
    [ENV.superuser]: decoy.superuser,
    [ENV.superuserPassword]: decoy.superuserPassword,
    [ENV.superuserDatabase]: 'postgres',
    [ENV.ownerPassword]: decoy.superuserPassword,
    [ENV.writerPassword]: decoy.superuserPassword,
    [ENV.readerPassword]: decoy.superuserPassword,
  }
  Object.assign(process.env, hostile)
}
