/**
 * The decoy detector: what globalTeardown uses to decide whether a server that nothing may touch
 * was touched. Proof 18 uses the same function on a control decoy, to show that it does see a
 * connection when there is one.
 */
import { containerLogs } from '../../src/docker'
import { psqlOverSocket } from './containers'

/**
 * Every sign that something reached the server in this container: a TCP connection in its log
 * (it must run with log_connections=on), or a foretagskallan* role or database. An empty list
 * means untouched. Reads the log and queries over the container's socket, never over TCP.
 */
export async function decoyProblems(containerId: string): Promise<string[]> {
  const problems: string[] = []
  try {
    const logs = await containerLogs(containerId)
    for (const line of logs.split('\n')) {
      if (
        line.includes('connection received: host=') &&
        !line.includes('host=[local]')
      ) {
        problems.push(`TCP connection in the decoy's log: ${line.trim()}`)
      }
    }
    const found = await psqlOverSocket(
      containerId,
      `SELECT 'role ' || rolname FROM pg_roles WHERE rolname LIKE 'foretagskallan%'
       UNION ALL SELECT 'database ' || datname FROM pg_database WHERE datname LIKE 'foretagskallan%'`
    )
    for (const line of found.split('\n').filter(Boolean))
      problems.push(`the decoy has ${line}`)
  } catch (error) {
    problems.push(
      `could not inspect the decoy: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  return problems
}
