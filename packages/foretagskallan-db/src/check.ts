import { ownerConnection, type OwnerConfig } from './config'
import { withClient } from './connection'
import { runCatalogueCheck, type Difference } from './catalogue'

/**
 * The catalogue check as the owner login, in a session that cannot write: the session starts
 * with default_transaction_read_only=on, and the check runs in one READ ONLY transaction that
 * is rolled back.
 */
export async function checkAsOwner(config: OwnerConfig): Promise<Difference[]> {
  return withClient(
    ownerConnection(config),
    async (client) => {
      await client.query('BEGIN READ ONLY')
      try {
        return await runCatalogueCheck(client)
      } finally {
        await client.query('ROLLBACK')
      }
    },
    { readOnly: true }
  )
}

/** The report lines: one `difference: …` per difference, then `catalogue check: OK` or `catalogue check: N difference(s)`. */
export function formatCheckReport(
  differences: readonly Difference[]
): string[] {
  return [
    ...differences.map((d) => `difference: ${d.message}`),
    differences.length === 0
      ? 'catalogue check: OK'
      : `catalogue check: ${differences.length} difference(s)`,
  ]
}
