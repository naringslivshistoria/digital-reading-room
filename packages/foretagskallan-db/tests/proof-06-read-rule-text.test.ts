/**
 * Proof 6: the read rule has the text of architecture.md section 3, not a form that returns the
 * same rows with a worse plan. The expected text is the one spec 01 section 2 records for the
 * rule as Postgres stores it, written here as a literal.
 */
import { listPolicies } from '../src/catalogue'
import {
  inRolledBackTransaction,
  mainCatalogueDifferences,
  withConnection,
} from './harness'

const STORED_READ_RULE =
  "(access_paths && COALESCE((NULLIF(current_setting('app.grants'::text, true), ''::text))::text[], '{}'::text[]))"

describe('Proof 6: the read rule has the text of section 3', () => {
  it('the stored text of chunks_read equals the text in spec section 2', async () => {
    await withConnection('owner', async (client) => {
      const rule = (await listPolicies(client)).find(
        (p) => p.table === 'chunks' && p.name === 'chunks_read'
      )
      expect(rule).toBeDefined()
      expect(rule?.using).toBe(STORED_READ_RULE)
      expect(rule?.withCheck).toBeNull()
    })
  })

  it('control: a form that returns the same rows (operands swapped) is stored as a different text', async () => {
    await withConnection('superuser', async (client) => {
      await inRolledBackTransaction(client, async () => {
        await client.query(
          `ALTER POLICY chunks_read ON chunks
             USING (coalesce(nullif(current_setting('app.grants', true), '')::text[], '{}'::text[]) && access_paths)`
        )
        const rule = (await listPolicies(client)).find(
          (p) => p.table === 'chunks' && p.name === 'chunks_read'
        )
        expect(rule?.using).toBeDefined()
        expect(rule?.using).not.toBe(STORED_READ_RULE)
      })
    })
  })

  it('leaves the shared database matching the closed list', async () => {
    expect(await mainCatalogueDifferences()).toEqual([])
  })
})
