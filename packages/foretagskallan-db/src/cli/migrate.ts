/** db:migrate — migrate to latest as the owner login, configured by environment variables alone. */
import { readOwnerConfigFromEnv } from '../config'
import { runMigrations } from '../migrate'
import { main } from './main'

main('migrate', async () => {
  const config = readOwnerConfigFromEnv(process.env)
  await runMigrations(config, (line) => console.log(line))
})
