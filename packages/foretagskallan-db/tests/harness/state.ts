/**
 * The run's shared state: written by globalSetup into a fresh directory under the OS temp
 * directory (never inside the package), read by test files and globalTeardown. Its path is
 * passed in FKDB_TEST_RUN_STATE, a name outside the FORETAGSKALLAN_DB_* set.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { LoginKey } from '../../src/constants'
import type { ServerInfo } from './containers'

export const STATE_ENV = 'FKDB_TEST_RUN_STATE'

export interface RunState {
  stateDir: string
  /** The database built by globalSetup with the setup script and the migrations. */
  main: ServerInfo
  /** The decoy every fallback variable points at. Nothing may touch it. */
  decoy: ServerInfo
  /** The passwords the run generated for the three logins on the main server. */
  passwords: Readonly<Record<LoginKey, string>>
}

export function writeRunState(state: RunState): string {
  const file = path.join(state.stateDir, 'state.json')
  fs.writeFileSync(file, JSON.stringify(state), { mode: 0o600 })
  return file
}

export function readRunState(): RunState {
  const file = process.env[STATE_ENV]
  if (!file)
    throw new Error(
      `${STATE_ENV} is not set: run the tests with "pnpm run test", which runs globalSetup`
    )
  return JSON.parse(fs.readFileSync(file, 'utf8')) as RunState
}
