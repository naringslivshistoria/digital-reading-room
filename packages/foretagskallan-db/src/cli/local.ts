/**
 * db:local — the one build command. Takes no arguments and reads no connection settings: it
 * starts (or reuses) its own local container and builds the database there.
 */
import { buildLocalDatabase } from '../local'
import { main } from './main'

const args = process.argv.slice(2)
if (args.length > 0) {
  console.error('usage: pnpm run db:local')
  console.error(
    'db:local takes no arguments and no connection settings; it builds in its own local container.'
  )
  process.exitCode = 2
} else {
  main('local build', async () => {
    await buildLocalDatabase((line) => console.log(line))
  })
}
