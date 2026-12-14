/**
 * Shared helpers for the access-rule proofs: the stand-in for the grants helper, row builders
 * for `chunks` and `query_log`, and an assertion for database errors. Every connection comes
 * from the harness (tests/harness); nothing here opens one.
 */
import pg from 'pg'
import type { Queryable } from '../../src/connection'

/** The column's declared vector length (architecture.md section 6). */
export const DIMENSIONS = 1536

/**
 * Stand-in for the real `withGrants` helper, which belongs to `foretagskallan-api`
 * (architecture.md section 3, "Grants are handed over on each request"). It does what that
 * section says: open a transaction, hand the grants over as JSON so that Postgres builds the
 * array text, transaction-local (third argument `true`), run the work, commit.
 */
export async function withGrants<T>(
  client: Queryable,
  grants: readonly string[],
  work: (tx: Queryable) => Promise<T>
): Promise<T> {
  await client.query('BEGIN')
  try {
    await client.query(
      `SELECT set_config('app.grants', array(SELECT jsonb_array_elements_text($1::jsonb))::text, true)`,
      [JSON.stringify(grants)]
    )
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  }
}

/** A document's access paths at each level: D, D>A, D>A>S, D>A>S>V (indexer.md section 6). */
export function pathsFor(...segments: string[]): string[] {
  return segments.map((_, index) => segments.slice(0, index + 1).join('>'))
}

/** The text form of a vector, e.g. `[1,0,0]`. */
export function vectorText(values: readonly number[]): string {
  return `[${values.join(',')}]`
}

/** A vector of `length` numbers: `head` first, the rest zeros. */
export function vectorOf(
  head: readonly number[],
  length: number = DIMENSIONS
): string {
  if (head.length > length)
    throw new Error('vectorOf: head is longer than the vector')
  return vectorText([
    ...head,
    ...new Array<number>(length - head.length).fill(0),
  ])
}

/** A complete, valid chunk row. Every NOT NULL column has a value. */
export interface ChunkRow {
  document_id: number
  access_paths: string[]
  depositor: string | null
  archive_initiator: string | null
  series_signature: string | null
  series_name: string | null
  volume: string | null
  title: string | null
  filename: string | null
  mime_type: string
  page_count: number
  page: number
  chunk_index: number
  text: string
  /** Text form of the vector, e.g. from vectorOf(). */
  embedding: string
  embedding_model: string
  embedding_dims: number
  text_hash: string
  ocr_processed_at: string
  ocr_model: string
  ocr_version: string
}

/** A complete chunk row for one document; the labels follow the given path segments. */
export function chunkRow(
  documentId: number,
  segments: readonly string[],
  overrides: Partial<ChunkRow> = {}
): ChunkRow {
  return {
    document_id: documentId,
    access_paths: pathsFor(...segments),
    depositor: segments[0] ?? null,
    archive_initiator: segments[1] ?? null,
    series_signature: null,
    series_name: segments[2] ?? null,
    volume: segments[3] ?? null,
    title: `Document ${documentId}`,
    filename: `${documentId}.pdf`,
    mime_type: 'application/pdf',
    page_count: 1,
    page: 1,
    chunk_index: 0,
    text: `Text of document ${documentId}`,
    embedding: vectorOf([1]),
    embedding_model: 'text-embedding-3-large',
    embedding_dims: DIMENSIONS,
    text_hash: `hash-${documentId}`,
    ocr_processed_at: '2026-12-08T12:00:00Z',
    ocr_model: 'test-ocr',
    ocr_version: '1',
    ...overrides,
  }
}

const CHUNK_COLUMNS = [
  'document_id',
  'access_paths',
  'depositor',
  'archive_initiator',
  'series_signature',
  'series_name',
  'volume',
  'title',
  'filename',
  'mime_type',
  'page_count',
  'page',
  'chunk_index',
  'text',
  'embedding',
  'embedding_model',
  'embedding_dims',
  'text_hash',
  'ocr_processed_at',
  'ocr_model',
  'ocr_version',
] as const satisfies readonly (keyof ChunkRow)[]

/**
 * One parameterised INSERT for the rows. `access_paths` is sent as JSON and turned into the
 * array by Postgres, the same way the grants are, so no array text is built here.
 */
export function chunkInsert(rows: readonly ChunkRow[]): {
  sql: string
  params: unknown[]
} {
  if (rows.length === 0) throw new Error('chunkInsert: no rows')
  const params: unknown[] = []
  const tuples = rows.map((row) => {
    const placeholders = CHUNK_COLUMNS.map((column) => {
      if (column === 'access_paths') {
        params.push(JSON.stringify(row.access_paths))
        return `array(SELECT jsonb_array_elements_text($${params.length}::jsonb))`
      }
      params.push(row[column])
      return column === 'embedding'
        ? `$${params.length}::vector`
        : `$${params.length}`
    })
    return `(${placeholders.join(', ')})`
  })
  return {
    sql: `INSERT INTO chunks (${CHUNK_COLUMNS.join(', ')}) VALUES ${tuples.join(', ')}`,
    params,
  }
}

/** Insert the rows (as the writer) and return the number of rows inserted. */
export async function insertChunks(
  db: Queryable,
  rows: readonly ChunkRow[]
): Promise<number> {
  const { sql, params } = chunkInsert(rows)
  const result = await db.query(sql, params)
  return result.rowCount ?? 0
}

/** A proof's own `document_id` range: proof NN uses NN000000–NN999999. */
export interface DocumentRange {
  from: number
  to: number
}

export function documentRange(proof: number): DocumentRange {
  return { from: proof * 1_000_000, to: proof * 1_000_000 + 999_999 }
}

/** Delete every chunk in the range (as the writer). */
export async function deleteRange(
  db: Queryable,
  range: DocumentRange
): Promise<number> {
  const result = await db.query(
    'DELETE FROM chunks WHERE document_id BETWEEN $1 AND $2',
    [range.from, range.to]
  )
  return result.rowCount ?? 0
}

/** The sorted document ids of the chunks the connection can see in the range. */
export async function visibleDocumentIds(
  db: Queryable,
  range: DocumentRange
): Promise<number[]> {
  const result = await db.query<{ document_id: string }>(
    'SELECT document_id::text FROM chunks WHERE document_id BETWEEN $1 AND $2 ORDER BY document_id',
    [range.from, range.to]
  )
  return result.rows.map((row) => Number(row.document_id))
}

/** The number of chunks the connection can see in the whole table, with no filter of our own. */
export async function visibleChunkCount(db: Queryable): Promise<number> {
  const result = await db.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM chunks'
  )
  return result.rows[0].n
}

interface PlanNode {
  'Node Type': string
  'Index Name'?: string
  Plans?: PlanNode[]
}

function flatten(node: PlanNode): PlanNode[] {
  return [node, ...(node.Plans ?? []).flatMap(flatten)]
}

/**
 * The plan of a query, top down, one entry per node: the node type, plus "using <index>" for an
 * index node. Runs EXPLAIN (no ANALYZE) on the same connection, so SET LOCAL settings apply.
 */
export async function planOf(
  db: Queryable,
  sql: string,
  params: unknown[] = []
): Promise<string[]> {
  const result = await db.query<{ 'QUERY PLAN': { Plan: PlanNode }[] }>(
    `EXPLAIN (FORMAT JSON) ${sql}`,
    params
  )
  return flatten(result.rows[0]['QUERY PLAN'][0].Plan).map((node) =>
    node['Index Name']
      ? `${node['Node Type']} using ${node['Index Name']}`
      : node['Node Type']
  )
}

/** Run `work` and return the database error it fails with; fail the test if it does not fail. */
export async function pgErrorOf(
  work: () => Promise<unknown>
): Promise<pg.DatabaseError> {
  let caught: unknown
  try {
    await work()
  } catch (error) {
    caught = error
  }
  if (caught === undefined)
    throw new Error('expected a database error, but the statement succeeded')
  if (!(caught instanceof pg.DatabaseError)) {
    throw new Error(
      `expected a database error, got: ${caught instanceof Error ? caught.stack : String(caught)}`
    )
  }
  return caught
}

/** Assert that `work` fails with this SQLSTATE and a message that matches. */
export async function expectPgError(
  work: () => Promise<unknown>,
  code: string,
  message: string | RegExp
): Promise<pg.DatabaseError> {
  const error = await pgErrorOf(work)
  expect({ code: error.code, message: error.message }).toEqual({
    code,
    message:
      typeof message === 'string' ? message : expect.stringMatching(message),
  })
  return error
}
