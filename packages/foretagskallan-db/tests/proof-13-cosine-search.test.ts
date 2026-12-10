/**
 * Proof 13 (architecture.md section 10, test 13): a real search as the reader works, on the
 * cosine index. It proves that the closed list did not take away a right the search needs.
 *
 * The search is a stand-in for the real query in foretagskallan-api: `ORDER BY embedding <=> $1
 * LIMIT k` inside the grants transaction. The vectors are built so that their cosine order
 * differs from their Euclidean and inner-product orders: a long vector nearly parallel to the
 * question is nearest by cosine and farthest by Euclidean distance. A search that ordered by
 * another distance would return another order.
 */
import type pg from 'pg'
import { connectAs } from './harness'
import {
  chunkRow,
  deleteRange,
  documentRange,
  insertChunks,
  planOf,
  vectorOf,
  visibleDocumentIds,
  withGrants,
  type ChunkRow,
} from './access/helpers'

const RANGE = documentRange(13)
const GRANT = 'P13 Deponent'
const OTHER_GRANT = 'P13 Annan deponent'
const QUESTION = vectorOf([1])
const SEARCH =
  'SELECT document_id::text, embedding <=> $1::vector AS distance FROM chunks ORDER BY embedding <=> $1::vector LIMIT $2'

/** Visible rows, nearest first by cosine. The comments give cosine similarity and Euclidean distance. */
const NEAREST = [
  { id: RANGE.from + 1, head: [10, 1] }, // cos 0.995, Euclidean 9.06
  { id: RANGE.from + 2, head: [1, 0.3] }, // cos 0.958, Euclidean 0.30
  { id: RANGE.from + 3, head: [0.5, 0.3] }, // cos 0.857, Euclidean 0.58
  { id: RANGE.from + 4, head: [1, 1] }, // cos 0.707, Euclidean 1.00
  { id: RANGE.from + 5, head: [0.2, 3] }, // cos 0.067, Euclidean 3.12
]
/** Outside the reader's grant and closer than any visible row (cosine distance 0). */
const OUTSIDE = { id: RANGE.from + 100, head: [2] }

function cosineDistance(head: readonly number[]): number {
  return 1 - head[0] / Math.hypot(...head)
}

const ROWS: ChunkRow[] = [
  ...NEAREST.map(({ id, head }) =>
    chunkRow(id, [GRANT, 'P13 Arkivbildare', 'P13 Serie', '1'], {
      embedding: vectorOf(head),
    })
  ),
  chunkRow(OUTSIDE.id, [OTHER_GRANT, 'P13 Arkivbildare', 'P13 Serie', '1'], {
    embedding: vectorOf(OUTSIDE.head),
  }),
]

/**
 * On this small table, with only enable_seqscan off, the planner prefers the GIN index on
 * access_paths plus a sort. Bitmap scans are switched off as well, so the HNSW path is the one
 * that runs; each search under that setting first checks its own plan.
 */
const HNSW_PLAN = ['Limit', 'Index Scan using chunks_embedding_idx']
type Plan = 'the default plan' | 'the HNSW index'
const PLANS: Plan[] = ['the default plan', 'the HNSW index']

async function search(
  reader: pg.Client,
  grants: string[],
  k: number,
  plan: Plan
): Promise<{ id: number; distance: number }[]> {
  return withGrants(reader, grants, async (tx) => {
    if (plan === 'the HNSW index') {
      await tx.query('SET LOCAL enable_seqscan = off')
      await tx.query('SET LOCAL enable_bitmapscan = off')
      await tx.query('SET LOCAL hnsw.iterative_scan = strict_order')
      expect(await planOf(tx, SEARCH, [QUESTION, k])).toEqual(HNSW_PLAN)
    }
    const result = await tx.query<{ document_id: string; distance: number }>(
      SEARCH,
      [QUESTION, k]
    )
    return result.rows.map((row) => ({
      id: Number(row.document_id),
      distance: row.distance,
    }))
  })
}

describe('Proof 13: the reader searches by cosine distance on the HNSW index', () => {
  let owner: pg.Client
  let writer: pg.Client
  let reader: pg.Client

  beforeAll(async () => {
    owner = await connectAs('owner')
    writer = await connectAs('writer')
    reader = await connectAs('reader')
    await deleteRange(writer, RANGE)
    expect(await insertChunks(writer, ROWS)).toBe(ROWS.length)
  })

  afterAll(async () => {
    await deleteRange(writer, RANGE)
    await reader.end()
    await writer.end()
    await owner.end()
  })

  it.each(PLANS)(
    '%s: a reader with grants gets the k nearest rows in cosine order',
    async (plan) => {
      const top3 = await search(reader, [GRANT], 3, plan)
      expect(top3.map((row) => row.id)).toEqual(
        NEAREST.slice(0, 3).map((row) => row.id)
      )

      const all = await search(reader, [GRANT], 10, plan)
      expect(all.map((row) => row.id)).toEqual(NEAREST.map((row) => row.id))
      all.forEach((row, index) =>
        expect(row.distance).toBeCloseTo(cosineDistance(NEAREST[index].head), 5)
      )
    }
  )

  it.each(PLANS)(
    '%s: nothing outside the grant, even when a closer row exists there',
    async (plan) => {
      // Control: the closer row exists and comes first for a reader whose grants include it.
      const withOther = await search(reader, [GRANT, OTHER_GRANT], 3, plan)
      expect(withOther.map((row) => row.id)).toEqual([
        OUTSIDE.id,
        NEAREST[0].id,
        NEAREST[1].id,
      ])
      expect(withOther[0].distance).toBeCloseTo(0, 5)

      const own = await search(reader, [GRANT], 10, plan)
      expect(own.map((row) => row.id)).not.toContain(OUTSIDE.id)
      expect(own).toHaveLength(NEAREST.length)
      expect(await visibleDocumentIds(writer, RANGE)).toContain(OUTSIDE.id)
    }
  )

  it('the embedding column has exactly one index: HNSW with the cosine operator class', async () => {
    const result = await owner.query<{
      index: string
      method: string
      opclass: string
    }>(`
      SELECT c.relname AS index, am.amname AS method, opc.opcname AS opclass
        FROM pg_index i
        JOIN pg_class c ON c.oid = i.indexrelid
        JOIN pg_am am ON am.oid = c.relam
        JOIN pg_opclass opc ON opc.oid = i.indclass[0]
       WHERE i.indrelid = 'public.chunks'::regclass
         AND (SELECT attnum FROM pg_attribute WHERE attrelid = i.indrelid AND attname = 'embedding') = ANY (i.indkey)`)
    expect(result.rows).toEqual([
      {
        index: 'chunks_embedding_idx',
        method: 'hnsw',
        opclass: 'vector_cosine_ops',
      },
    ])
  })

  it('the statistics target on access_paths is 1000', async () => {
    const result = await owner.query<{ target: number }>(
      `SELECT attstattarget AS target FROM pg_attribute
        WHERE attrelid = 'public.chunks'::regclass AND attname = 'access_paths'`
    )
    expect(result.rows).toEqual([{ target: 1000 }])
  })

  it('EXPLAIN as the reader: this query shape can use the HNSW index', async () => {
    const plan = await withGrants(reader, [GRANT], async (tx) => {
      await tx.query('SET LOCAL enable_seqscan = off')
      await tx.query('SET LOCAL enable_bitmapscan = off')
      return planOf(
        tx,
        'SELECT document_id FROM chunks ORDER BY embedding <=> $1::vector LIMIT 3',
        [QUESTION]
      )
    })
    expect(plan).toEqual(HNSW_PLAN)
  })
})
