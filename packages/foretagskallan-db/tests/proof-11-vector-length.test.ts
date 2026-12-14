/**
 * Proof 11 (architecture.md section 10, test 11): a vector that is not 1,536 numbers long is
 * refused. The insert fails, and a search with it fails with an error.
 *
 * The search is a stand-in for the real query in foretagskallan-api. It runs with grants that
 * match rows: with no visible row it returns nothing and no error, which would hide the claim.
 * The search vector is sent as `$1::vector` (no length), so the error comes from the distance
 * operator or the index, not from a cast in the test.
 */
import type pg from 'pg'
import { connectAs } from './harness'
import {
  DIMENSIONS,
  chunkInsert,
  chunkRow,
  deleteRange,
  documentRange,
  expectPgError,
  insertChunks,
  planOf,
  vectorOf,
  visibleDocumentIds,
  withGrants,
} from './access/helpers'

const RANGE = documentRange(11)
const GRANT = 'P11 Deponent'
const SEGMENTS = [GRANT, 'P11 Arkivbildare', 'P11 Serie', '1']
const SEARCH =
  'SELECT document_id::text FROM chunks ORDER BY embedding <=> $1::vector LIMIT 5'

/**
 * Two plans: the default one, and the HNSW index. On this small table the planner prefers the
 * GIN index on access_paths when only sequential scans are off, so bitmap scans are off too; the
 * plan is checked before the search runs.
 */
type Plan = 'the default plan' | 'the HNSW index'
const PLANS: Plan[] = ['the default plan', 'the HNSW index']

/** The reader's search, with grants, under the given plan. Returns the document ids. */
function search(
  reader: pg.Client,
  vector: string,
  plan: Plan
): Promise<number[]> {
  return withGrants(reader, [GRANT], async (tx) => {
    if (plan === 'the HNSW index') {
      await tx.query('SET LOCAL enable_seqscan = off')
      await tx.query('SET LOCAL enable_bitmapscan = off')
      await tx.query('SET LOCAL hnsw.iterative_scan = strict_order')
      // EXPLAIN must not be where an error comes from: wrap its failure so it is not a database error.
      const steps = await planOf(tx, SEARCH, [vector]).catch((error: Error) => {
        throw new Error(`EXPLAIN failed: ${error.message}`)
      })
      expect(steps).toEqual(['Limit', 'Index Scan using chunks_embedding_idx'])
    }
    const result = await tx.query<{ document_id: string }>(SEARCH, [vector])
    return result.rows.map((row) => Number(row.document_id))
  })
}

describe('Proof 11: only vectors of 1,536 numbers are accepted', () => {
  let owner: pg.Client
  let writer: pg.Client
  let reader: pg.Client

  beforeAll(async () => {
    owner = await connectAs('owner')
    writer = await connectAs('writer')
    reader = await connectAs('reader')
    await deleteRange(writer, RANGE)
  })

  afterAll(async () => {
    await deleteRange(writer, RANGE)
    await reader.end()
    await writer.end()
    await owner.end()
  })

  it('the catalogue declares the column as vector(1536)', async () => {
    const result = await owner.query<{ type: string; typmod: number }>(
      `SELECT format_type(atttypid, atttypmod) AS type, atttypmod AS typmod
         FROM pg_attribute WHERE attrelid = 'public.chunks'::regclass AND attname = 'embedding'`
    )
    expect(result.rows).toEqual([{ type: 'vector(1536)', typmod: 1536 }])
  })

  it('a 1,536-long vector is accepted on insert; 1,535 and 1,537 fail, naming the dimensions', async () => {
    const accepted = await insertChunks(writer, [
      chunkRow(RANGE.from + 1, SEGMENTS, { embedding: vectorOf([1]) }),
    ])
    expect(accepted).toBe(1)

    for (const length of [DIMENSIONS - 1, DIMENSIONS + 1]) {
      const { sql, params } = chunkInsert([
        chunkRow(RANGE.from + 2, SEGMENTS, {
          embedding: vectorOf([1], length),
        }),
      ])
      await expectPgError(
        () => writer.query(sql, params),
        '22000',
        `expected 1536 dimensions, not ${length}`
      )
    }
    expect(await visibleDocumentIds(writer, RANGE)).toEqual([RANGE.from + 1])
  })

  describe('a search with a wrong-length vector, by a reader whose grants match rows', () => {
    beforeAll(async () => {
      await insertChunks(writer, [
        chunkRow(RANGE.from + 2, SEGMENTS, { embedding: vectorOf([1, 1]) }),
        chunkRow(RANGE.from + 3, SEGMENTS, { embedding: vectorOf([0, 1]) }),
      ])
    })

    it.each(PLANS)(
      'control, %s: the right length returns the visible rows',
      async (plan) => {
        expect(await search(reader, vectorOf([1]), plan)).toEqual([
          RANGE.from + 1,
          RANGE.from + 2,
          RANGE.from + 3,
        ])
      }
    )

    const WRONG: { label: string; length: number }[] = [
      { label: 'a short one (3)', length: 3 },
      { label: 'a 3,072-long one', length: 3072 },
    ]
    // The message differs by path: the distance operator (the default plan) names both lengths;
    // the HNSW index checks the question vector against the column's length.
    const MESSAGE: Record<Plan, (length: number) => string> = {
      'the default plan': (length) =>
        `different vector dimensions 1536 and ${length}`,
      'the HNSW index': (length) => `expected 1536 dimensions, not ${length}`,
    }
    for (const { label, length } of WRONG) {
      it.each(PLANS)(`${label}, %s: fails with an error`, async (plan) => {
        await expectPgError(
          () => search(reader, vectorOf([1], length), plan),
          '22000',
          MESSAGE[plan](length)
        )
      })
    }
  })
})
