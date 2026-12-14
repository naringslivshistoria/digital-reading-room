/**
 * Proof 8 (architecture.md section 10, test 4): connection reuse. With a pool of one connection,
 * request A (with grants) and then request B (no grants) run on the same backend; B sees nothing,
 * and a query outside the stand-in helper sees nothing. Control: a session-level setting instead
 * of a transaction-local one does leak A's grants to B.
 *
 * "Request B" is run two ways. Through the stand-in helper with an empty list, it sets a
 * transaction-local '{}' of its own. As a transaction that sets nothing (a request that skips the
 * hand-over), it sees only what is left on the connection: that is the one that can leak, so it is
 * the one the control uses.
 */
import type pg from 'pg'
import { connectAs, singleConnectionPool } from './harness'
import {
  chunkRow,
  deleteRange,
  documentRange,
  insertChunks,
  visibleChunkCount,
  withGrants,
} from './access/helpers'

const RANGE = documentRange(8)
const GRANT = 'P08 Deponent'
const ROWS = [1, 2, 3, 4].map((n) =>
  chunkRow(RANGE.from + n, [GRANT, 'P08 Arkivbildare', 'P08 Serie', '1'])
)

async function backendPid(db: pg.ClientBase | pg.Pool): Promise<number> {
  const result = await db.query<{ pid: number }>(
    'SELECT pg_backend_pid() AS pid'
  )
  return result.rows[0].pid
}

/** A request on a connection taken from the pool: what it sees and on which backend. */
async function request(
  pool: pg.Pool,
  work: (client: pg.PoolClient) => Promise<number>
): Promise<{ pid: number; count: number }> {
  const client = await pool.connect()
  try {
    return { pid: await backendPid(client), count: await work(client) }
  } finally {
    client.release()
  }
}

/** A request that hands over no grants at all: one transaction, nothing set. */
async function bareTransaction(client: pg.PoolClient): Promise<number> {
  await client.query('BEGIN')
  try {
    const count = await visibleChunkCount(client)
    await client.query('COMMIT')
    return count
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  }
}

describe('Proof 8: connection reuse does not carry grants to the next request', () => {
  let writer: pg.Client

  beforeAll(async () => {
    writer = await connectAs('writer')
    await deleteRange(writer, RANGE)
    expect(await insertChunks(writer, ROWS)).toBe(ROWS.length)
  })

  afterAll(async () => {
    await deleteRange(writer, RANGE)
    await writer.end()
  })

  it('with transaction-local grants, B and a query outside the helper see zero on the same backend', async () => {
    const pool = singleConnectionPool('reader')
    try {
      const a = await request(pool, (client) =>
        withGrants(client, [GRANT], () => visibleChunkCount(client))
      )
      expect(a.count).toBe(ROWS.length)

      const bHelper = await request(pool, (client) =>
        withGrants(client, [], () => visibleChunkCount(client))
      )
      expect(bHelper).toEqual({ pid: a.pid, count: 0 })

      const bBare = await request(pool, bareTransaction)
      expect(bBare).toEqual({ pid: a.pid, count: 0 })

      // A query outside the helper, straight on the pool.
      expect(await backendPid(pool)).toBe(a.pid)
      expect(await visibleChunkCount(pool)).toBe(0)

      // Again, directly after A, with nothing in between.
      const a2 = await request(pool, (client) =>
        withGrants(client, [GRANT], () => visibleChunkCount(client))
      )
      expect(a2).toEqual({ pid: a.pid, count: ROWS.length })
      expect(await visibleChunkCount(pool)).toBe(0)
      expect(await backendPid(pool)).toBe(a.pid)
    } finally {
      await pool.end()
    }
  })

  it('control: with a session-level setting, B and a query outside the helper do see A rows', async () => {
    const pool = singleConnectionPool('reader')
    try {
      // Request A, as a helper that wrongly uses a session-level setting (third argument false).
      const a = await request(pool, async (client) => {
        await client.query('BEGIN')
        await client.query(
          `SELECT set_config('app.grants', array(SELECT jsonb_array_elements_text($1::jsonb))::text, false)`,
          [JSON.stringify([GRANT])]
        )
        const count = await visibleChunkCount(client)
        await client.query('COMMIT')
        return count
      })
      expect(a.count).toBe(ROWS.length)

      const bBare = await request(pool, bareTransaction)
      expect(bBare).toEqual({ pid: a.pid, count: ROWS.length })

      expect(await backendPid(pool)).toBe(a.pid)
      expect(await visibleChunkCount(pool)).toBe(ROWS.length)

      // Clean the connection up: reset the setting, show that it no longer leaks, then destroy it.
      const client = await pool.connect()
      try {
        expect(await backendPid(client)).toBe(a.pid)
        await client.query('RESET app.grants')
        expect(await visibleChunkCount(client)).toBe(0)
      } finally {
        client.release(true)
      }
    } finally {
      await pool.end()
    }
  })
})
