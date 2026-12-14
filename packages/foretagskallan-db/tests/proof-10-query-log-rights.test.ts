/**
 * Proof 10 (architecture.md section 10, test 8): the reader can insert a query_log row and cannot
 * read it back, update it or delete it. The writer has nothing on query_log. The owner reads it.
 *
 * query_log rows cannot be deleted by design, so the rows stay; each is found by a question text
 * unique to this run.
 *
 * No login may update or delete query_log rows, so those statements have no login to work for as
 * a control; the owner shows instead that the row is still there, unchanged.
 */
import crypto from 'node:crypto'
import type pg from 'pg'
import { connectAs } from './harness'
import { expectPgError } from './access/helpers'

const RUN = crypto.randomBytes(6).toString('hex')
const QUESTION = `P10 ${RUN}: Vad stod i årsredovisningen 1923?`
const OTHER_QUESTION = `P10 ${RUN}: a row the writer must not be able to insert`

const INSERT = `
  INSERT INTO query_log (user_id, question, answer_sourced, answer_general, cited_document_ids, finish_reason,
                         offered_document_ids, offered_scores, top_score, grant_count, invalid_markers,
                         latency_ms, mode_and_model)
  VALUES ($1, $2, 'Svar [1]', NULL, '{10000001}', 'stop', '{10000001,10000002}', '{0.82,0.71}', 0.82, 3, '{}',
          1234, 'rag text-embedding-3-large')`
const DENIED = 'permission denied for table query_log'

interface LogRow {
  id: string
  question: string
  finish_reason: string
  answer_sourced: string
  grant_count: number
}

describe('Proof 10: the reader only inserts into query_log; the writer has nothing there', () => {
  let owner: pg.Client
  let writer: pg.Client
  let reader: pg.Client

  async function ownerRows(question: string): Promise<LogRow[]> {
    const result = await owner.query<LogRow>(
      'SELECT id::text, question, finish_reason, answer_sourced, grant_count FROM query_log WHERE question = $1 ORDER BY id',
      [question]
    )
    return result.rows
  }

  beforeAll(async () => {
    owner = await connectAs('owner')
    writer = await connectAs('writer')
    reader = await connectAs('reader')
  })

  afterAll(async () => {
    await reader.end()
    await writer.end()
    await owner.end()
  })

  it('the reader inserts a complete row without RETURNING, and the owner reads it', async () => {
    const inserted = await reader.query(INSERT, [crypto.randomUUID(), QUESTION])
    expect(inserted.rowCount).toBe(1)
    expect(inserted.rows).toEqual([])

    const rows = await ownerRows(QUESTION)
    expect(rows).toEqual([
      {
        id: expect.stringMatching(/^\d+$/),
        question: QUESTION,
        finish_reason: 'stop',
        answer_sourced: 'Svar [1]',
        grant_count: 3,
      },
    ])
  })

  it('the reader cannot INSERT … RETURNING, and that failed insert leaves no row', async () => {
    const returningQuestion = `${QUESTION} (RETURNING)`
    await expectPgError(
      () => reader.query(`${INSERT} RETURNING id`, [null, returningQuestion]),
      '42501',
      DENIED
    )
    expect(await ownerRows(returningQuestion)).toEqual([])
  })

  it('the reader cannot select; the owner can (control)', async () => {
    const sql = 'SELECT id, question FROM query_log WHERE question = $1'
    await expectPgError(() => reader.query(sql, [QUESTION]), '42501', DENIED)
    expect((await owner.query(sql, [QUESTION])).rowCount).toBe(1)
  })

  it('the reader cannot update or delete; the row is unchanged', async () => {
    const before = await ownerRows(QUESTION)
    expect(before).toHaveLength(1)

    await expectPgError(
      () =>
        reader.query(
          `UPDATE query_log SET finish_reason = 'error' WHERE question = $1`,
          [QUESTION]
        ),
      '42501',
      DENIED
    )
    await expectPgError(
      () =>
        reader.query('DELETE FROM query_log WHERE question = $1', [QUESTION]),
      '42501',
      DENIED
    )

    expect(await ownerRows(QUESTION)).toEqual(before)
  })

  it('every statement fails for the writer: insert (which works for the reader), select, update, delete', async () => {
    const before = await ownerRows(QUESTION)
    expect(before).toHaveLength(1)

    await expectPgError(
      () => writer.query(INSERT, [null, OTHER_QUESTION]),
      '42501',
      DENIED
    )
    await expectPgError(
      () =>
        writer.query('SELECT id FROM query_log WHERE question = $1', [
          QUESTION,
        ]),
      '42501',
      DENIED
    )
    await expectPgError(
      () =>
        writer.query(
          `UPDATE query_log SET finish_reason = 'error' WHERE question = $1`,
          [QUESTION]
        ),
      '42501',
      DENIED
    )
    await expectPgError(
      () =>
        writer.query('DELETE FROM query_log WHERE question = $1', [QUESTION]),
      '42501',
      DENIED
    )

    expect(await ownerRows(OTHER_QUESTION)).toEqual([])
    expect(await ownerRows(QUESTION)).toEqual(before)
  })
})
