/** db:setup — the setup script, run as a superuser, configured by environment variables alone. */
import { readSetupConfigFromEnv } from '../config'
import { runSetup } from '../setup'
import { main } from './main'

main('setup', async () => {
  const config = readSetupConfigFromEnv(process.env)
  await runSetup(config, (line) => console.log(line))
})
