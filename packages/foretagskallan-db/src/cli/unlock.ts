/**
 * db:unlock — free knex's migration lock left set by a killed run, as the owner login,
 * configured by environment variables alone. Refuses, and changes nothing, while another
 * session of the owner login is connected, or when the lock table does not hold exactly one row.
 */
import { readOwnerConfigFromEnv } from '../config'
import { formatUnlockOutcome, unlockMigrations } from '../unlock'
import { main } from './main'

main('unlock', async () => {
  const config = readOwnerConfigFromEnv(process.env)
  const report = formatUnlockOutcome(await unlockMigrations(config))
  for (const line of report.stdout) console.log(line)
  for (const line of report.stderr) console.error(line)
  return report.exitCode
})
