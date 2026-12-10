import { ConfigError } from '../config'

/**
 * Run a CLI command: print its lines to stdout; on failure print the reason to stderr and set
 * a non-zero exit code. A ConfigError (bad or missing environment variables) prints one line
 * per problem.
 */
export function main(name: string, work: () => Promise<number | void>): void {
  work().then(
    (code) => {
      process.exitCode = code ?? 0
    },
    (error: unknown) => {
      if (error instanceof ConfigError) {
        for (const problem of error.problems) console.error(problem)
      } else {
        console.error(
          `${name} failed: ${error instanceof Error ? error.message : String(error)}`
        )
      }
      process.exitCode = 1
    }
  )
}
