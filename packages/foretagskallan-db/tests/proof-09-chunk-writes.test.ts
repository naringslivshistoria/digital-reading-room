/**
 * Proof 9 (architecture.md section 10, test 7): the writer can insert, update and delete chunks;
 * the reader cannot; the writer cannot TRUNCATE.
 */
import type pg from 'pg'
import { connectAs } from './harness'
import {
  chunkInsert,
  chunkRow,
  deleteRange,
  documentRange,
  expectPgError,
  visibleDocumentIds,
} from './access/helpers'

const RANGE = documentRange(9)
const SEGMENTS = ['P09 Deponent', 'P09 Arkivbildare', 'P09 Serie', '1']

describe('Proof 9: the writer writes chunks, the reader cannot, nobody truncates', () => {
  let writer: pg.Client
  let reader: pg.Client

  beforeAll(async () => {
    writer = await connectAs('writer')
    reader = await connectAs('reader')
    await deleteRange(writer, RANGE)
  })

  afterAll(async () => {
    await deleteRange(writer, RANGE)
    await reader.end()
    await writer.end()
  })

  it('insert: the reader is refused on permission, the writer inserts the same complete rows', async () => {
    const { sql, params } = chunkInsert([
      chunkRow(RANGE.from + 1, SEGMENTS),
      chunkRow(RANGE.from + 2, SEGMENTS),
      chunkRow(RANGE.from + 3, SEGMENTS),
    ])

    await expectPgError(
      () => reader.query(sql, params),
      '42501',
      'permission denied for table chunks'
    )
    expect(await visibleDocumentIds(writer, RANGE)).toEqual([])

    const inserted = await writer.query(sql, params)
    expect(inserted.rowCount).toBe(3)
    expect(await visibleDocumentIds(writer, RANGE)).toEqual([
      RANGE.from + 1,
      RANGE.from + 2,
      RANGE.from + 3,
    ])
  })

  it('update: the reader is refused on permission, the writer updates the expected rows', async () => {
    const sql = `UPDATE chunks SET title = 'P09 updated' WHERE document_id BETWEEN $1 AND $2`
    const params = [RANGE.from + 1, RANGE.from + 2]

    await expectPgError(
      () => reader.query(sql, params),
      '42501',
      'permission denied for table chunks'
    )
    const before = await writer.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM chunks WHERE document_id BETWEEN $1 AND $2 AND title = 'P09 updated'`,
      [RANGE.from, RANGE.to]
    )
    expect(before.rows[0].n).toBe(0)

    const updated = await writer.query(sql, params)
    expect(updated.rowCount).toBe(2)
    const after = await writer.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM chunks WHERE document_id BETWEEN $1 AND $2 AND title = 'P09 updated'`,
      [RANGE.from, RANGE.to]
    )
    expect(after.rows[0].n).toBe(2)
  })

  it('delete: the reader is refused on permission, the writer deletes the expected row', async () => {
    const sql = 'DELETE FROM chunks WHERE document_id = $1'
    const params = [RANGE.from + 3]

    await expectPgError(
      () => reader.query(sql, params),
      '42501',
      'permission denied for table chunks'
    )
    expect(await visibleDocumentIds(writer, RANGE)).toEqual([
      RANGE.from + 1,
      RANGE.from + 2,
      RANGE.from + 3,
    ])

    const deleted = await writer.query(sql, params)
    expect(deleted.rowCount).toBe(1)
    expect(await visibleDocumentIds(writer, RANGE)).toEqual([
      RANGE.from + 1,
      RANGE.from + 2,
    ])
  })

  it('TRUNCATE as the writer fails on permission and the rows stay', async () => {
    const before = await visibleDocumentIds(writer, RANGE)
    expect(before).toEqual([RANGE.from + 1, RANGE.from + 2])

    await expectPgError(
      () => writer.query('TRUNCATE chunks'),
      '42501',
      'permission denied for table chunks'
    )

    expect(await visibleDocumentIds(writer, RANGE)).toEqual(before)
  })
})
