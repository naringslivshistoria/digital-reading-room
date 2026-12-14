import { ConfigError, ENV } from '../config'
import { LoginRefusedError } from '../connection'
import { LOGINS } from '../constants'
import { PasswordMismatchError } from '../setup'

/**
 * Run a CLI command: print its lines to stdout; on failure print the reason to stderr and set
 * a non-zero exit code. A ConfigError (bad or missing environment variables) prints one line
 * per problem. A PasswordMismatchError (db:setup) prints its own lines as they are. A refused
 * owner login (28P01) prints one line naming both possible causes. Anything else, a
 * ConnectionFailedError included, prints one line: `<name> failed: <message>`.
 */
export function main(name: string, work: () => Promise<number | void>): void {
  work().then(
    (code) => {
      process.exitCode = code ?? 0
    },
    (error: unknown) => {
      if (error instanceof ConfigError) {
        for (const problem of error.problems) console.error(problem)
      } else if (error instanceof PasswordMismatchError) {
        for (const line of error.lines) console.error(line)
      } else if (
        error instanceof LoginRefusedError &&
        error.user === LOGINS.owner
      ) {
        console.error(
          `${name} failed: the server refused the password of ${LOGINS.owner} (${error.code}): ` +
            `either ${ENV.ownerPassword} is wrong, or the login does not exist on this server ` +
            'because db:setup has not run there'
        )
      } else {
        console.error(
          `${name} failed: ${error instanceof Error ? error.message : String(error)}`
        )
      }
      process.exitCode = 1
    }
  )
}
