/** db:check — the catalogue check, read-only, as the owner login, configured by environment variables alone. */
import { readOwnerConfigFromEnv } from '../config'
import { checkAsOwner, formatCheckReport } from '../check'
import { main } from './main'

main('catalogue check', async () => {
  const config = readOwnerConfigFromEnv(process.env)
  const differences = await checkAsOwner(config)
  for (const line of formatCheckReport(differences)) console.log(line)
  return differences.length === 0 ? 0 : 1
})
