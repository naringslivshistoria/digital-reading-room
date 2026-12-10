/**
 * After all tests: check that the decoy is untouched (no TCP connection in its log, no
 * foretagskallan* role, no foretagskallan* database), remove exactly the containers this run
 * started (by id), and fail the run if the decoy was touched or a container could not be removed.
 * This is the final verdict of proof 18; tests/proof-18-own-database-only.test.ts shows that the
 * detector sees a connection when there is one.
 */
import fs from 'node:fs'
import { registeredContainers, removeContainers } from './containers'
import { decoyProblems } from './decoy'
import { readRunState } from './state'

export default async function globalTeardown(): Promise<void> {
  const state = readRunState()
  let problems: string[] = []
  try {
    problems = await decoyProblems(state.decoy.containerId)
  } finally {
    const failures = await removeContainers([
      state.main.containerId,
      state.decoy.containerId,
      ...registeredContainers(state.stateDir),
    ])
    problems.push(...failures.map((f) => `could not remove container ${f}`))
    fs.rmSync(state.stateDir, { recursive: true, force: true })
  }
  if (problems.length > 0) {
    const message = `the test run is not clean:\n${problems.map((p) => `  ${p}`).join('\n')}`
    console.error(message)
    throw new Error(message)
  }
}
