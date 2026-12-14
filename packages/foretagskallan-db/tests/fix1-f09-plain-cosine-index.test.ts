/**
 * Fix 1, proof F9 (spec 01-database-package-review-fixes_1, goal 6, D17): the good cosine index
 * must be a plain one. A partial HNSW cosine index is not the good one: with it alone the check
 * prints the missing line, and the partial index is named once, as another index.
 */
import pg from 'pg'
import { runCatalogueCheck } from '../src/catalogue'
import {
  inRolledBackTransaction,
  mainCatalogueDifferences,
  withConnection,
} from './harness'

const MISSING_COSINE_INDEX =
  'missing: column public.chunks.embedding has no hnsw index with vector_cosine_ops'

/** Make `change` in a superuser transaction, run the check on that same connection, roll back. */
async function differencesWith(
  change: (client: pg.Client) => Promise<void>
): Promise<string[]> {
  return withConnection('superuser', (client) =>
    inRolledBackTransaction(client, async () => {
      // Control: the same connection, in the same transaction, with the plain index, sees no difference.
      expect(await runCatalogueCheck(client)).toEqual([])
      await change(client)
      return (await runCatalogueCheck(client)).map((d) => d.message)
    })
  )
}

describe('F9: the good cosine index must be a plain one', () => {
  it('the plain index replaced by a partial cosine HNSW index (WHERE page > 0): the missing line plus one line naming the partial index', async () => {
    const differences = await differencesWith(async (client) => {
      await client.query('DROP INDEX chunks_embedding_idx')
      await client.query(
        'CREATE INDEX chunks_embedding_partial_idx ON chunks USING hnsw (embedding vector_cosine_ops) WHERE page > 0'
      )
    })
    expect(differences).toEqual([
      MISSING_COSINE_INDEX,
      'unexpected: column public.chunks.embedding has another index chunks_embedding_partial_idx (hnsw, vector_cosine_ops, partial)',
    ])
  })

  it('a partial cosine index beside the plain one: only the partial index is named', async () => {
    const differences = await differencesWith(async (client) => {
      await client.query(
        'CREATE INDEX chunks_embedding_partial_idx ON chunks USING hnsw (embedding vector_cosine_ops) WHERE page > 0'
      )
    })
    expect(differences).toEqual([
      'unexpected: column public.chunks.embedding has another index chunks_embedding_partial_idx (hnsw, vector_cosine_ops, partial)',
    ])
  })

  it('leaves the shared database matching the closed list', async () => {
    expect(await mainCatalogueDifferences()).toEqual([])
  })
})
