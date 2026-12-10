/**
 * Proof 20: the reader's timeouts are in force (architecture.md section 3, "Database users").
 * A new reader session shows 10 s for statement_timeout and idle_in_transaction_session_timeout;
 * a reader query that sleeps past the limit is cancelled; a reader transaction left idle past the
 * limit is ended by the server; a new writer session has no timeout.
 *
 * The two waits run at the same time on two connections.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import type pg from 'pg'
import { connectAs } from './harness'
import { expectPgError } from './access/helpers'

// The two waits take about 13 s; raised above the 60 s default in jest.config.js for slow CI hosts.
jest.setTimeout(120_000)

const LIMIT_MS = 10_000

async function timeouts(
  db: pg.Client
): Promise<{ statement: string; idle: string }> {
  const statement = await db.query<{ statement_timeout: string }>(
    'SHOW statement_timeout'
  )
  const idle = await db.query<{ idle_in_transaction_session_timeout: string }>(
    'SHOW idle_in_transaction_session_timeout'
  )
  return {
    statement: statement.rows[0].statement_timeout,
    idle: idle.rows[0].idle_in_transaction_session_timeout,
  }
}

async function backendPid(db: pg.Client): Promise<number> {
  const result = await db.query<{ pid: number }>(
    'SELECT pg_backend_pid() AS pid'
  )
  return result.rows[0].pid
}

describe('Proof 20: the reader has 10 s timeouts, the writer none', () => {
  it('a new reader session shows 10 s for both timeouts', async () => {
    const reader = await connectAs('reader')
    try {
      expect(await timeouts(reader)).toEqual({ statement: '10s', idle: '10s' })
    } finally {
      await reader.end()
    }
  })

  it('a new writer session shows no timeout (0) for both', async () => {
    const writer = await connectAs('writer')
    try {
      expect(await timeouts(writer)).toEqual({ statement: '0', idle: '0' })
    } finally {
      await writer.end()
    }
  })

  it('a sleeping reader query is cancelled after about 10 s; an idle reader transaction is ended by the server', async () => {
    const sleeper = await connectAs('reader')
    const idler = await connectAs('reader')
    const superuser = await connectAs('superuser')
    let idlerError: (Error & { code?: string }) | undefined
    idler.on('error', (error) => {
      idlerError ??= error
    })

    try {
      // Controls: a short sleep works, and a short idle pause inside a transaction is fine.
      expect(
        (await sleeper.query(`SELECT 'slept' AS result FROM pg_sleep(0.2)`))
          .rows
      ).toEqual([{ result: 'slept' }])
      await idler.query('BEGIN')
      await sleep(1_000)
      expect((await idler.query('SELECT 1 AS one')).rows).toEqual([{ one: 1 }])
      await idler.query('COMMIT')

      const idlerPid = await backendPid(idler)

      const sleeping = (async () => {
        const started = Date.now()
        await expectPgError(
          () => sleeper.query('SELECT pg_sleep(20)'),
          '57014',
          'canceling statement due to statement timeout'
        )
        return Date.now() - started
      })()

      const idling = (async () => {
        await idler.query('BEGIN')
        await idler.query('SELECT 1')
        const started = Date.now()
        await sleep(LIMIT_MS + 3_000)
        return Date.now() - started
      })()

      const [sleptMs, idledMs] = await Promise.all([sleeping, idling])

      expect(sleptMs).toBeGreaterThanOrEqual(LIMIT_MS - 500)
      expect(sleptMs).toBeLessThan(LIMIT_MS + 5_000)
      expect(idledMs).toBeGreaterThan(LIMIT_MS)

      // The cancelled reader's session is still usable.
      expect((await sleeper.query('SELECT 1 AS one')).rows).toEqual([
        { one: 1 },
      ])

      // The server ended the idle session: it sent the timeout error, and the backend is gone.
      expect({ code: idlerError?.code, message: idlerError?.message }).toEqual({
        code: '25P03',
        message: 'terminating connection due to idle-in-transaction timeout',
      })
      const gone = await superuser.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = $1',
        [idlerPid]
      )
      expect(gone.rows).toEqual([{ n: 0 }])
      await expect(idler.query('SELECT 1')).rejects.toThrow()
      // Ending the dead client does not hang.
      expect(
        await Promise.race([
          idler.end().then(() => 'ended'),
          sleep(5_000, undefined, { ref: false }).then(() => 'hung'),
        ])
      ).toBe('ended')
    } finally {
      await Promise.race([
        idler.end().catch(() => {}),
        sleep(5_000, undefined, { ref: false }),
      ])
      await sleeper.end()
      await superuser.end()
    }
  })
})
