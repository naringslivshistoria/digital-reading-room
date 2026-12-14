/**
 * Proof 7 (test 6 of architecture.md section 10): every relation the reader can read, of any
 * kind and in any non-system schema, is a table with RLS enabled and forced and a rule for the
 * reader. The reader can read no view.
 */
import { listReaderRlsExceptions, runCatalogueCheck } from '../src/catalogue'
import {
  inRolledBackTransaction,
  mainCatalogueDifferences,
  withConnection,
} from './harness'

const QUESTION = 'proof-07: a question only this file writes'

describe('Proof 7: every relation the reader can read is a table with forced RLS and a reader rule', () => {
  it('the list of exceptions is empty', async () => {
    await withConnection('owner', async (client) => {
      expect(await listReaderRlsExceptions(client)).toEqual([])
    })
  })

  it('control: a view over query_log granted to the reader, in a rolled-back transaction, appears on the list (and really opens the log)', async () => {
    await withConnection('superuser', async (client) => {
      await inRolledBackTransaction(client, async () => {
        // A log row the reader cannot read directly.
        await client.query('SET LOCAL ROLE foretagskallan_reader')
        await client.query(
          `INSERT INTO query_log (question, finish_reason) VALUES ($1, 'stop')`,
          [QUESTION]
        )
        await client.query('SAVEPOINT direct')
        await expect(
          client.query('SELECT question FROM query_log')
        ).rejects.toMatchObject({
          code: '42501',
          message: 'permission denied for table query_log',
        })
        await client.query('ROLLBACK TO SAVEPOINT direct')
        await client.query('RESET ROLE')

        // The owner makes a view (it runs with the owner's rights) and grants it to the reader.
        await client.query('SET LOCAL ROLE foretagskallan_owner')
        await client.query(
          'CREATE VIEW public.query_log_peek AS SELECT question FROM query_log'
        )
        await client.query(
          'GRANT SELECT ON public.query_log_peek TO foretagskallan_reader'
        )
        await client.query('RESET ROLE')

        expect(await listReaderRlsExceptions(client)).toEqual([
          {
            schema: 'public',
            name: 'query_log_peek',
            kind: 'view',
            reasons: [
              'it is a view, not an ordinary table',
              'row-level security is not enabled',
              'row-level security is not forced',
              'no SELECT policy names foretagskallan_reader',
            ],
          },
        ])
        expect(
          (await runCatalogueCheck(client)).map((d) => d.message)
        ).toContain(
          'unexpected: foretagskallan_reader can read view public.query_log_peek, but it is a view, not an ordinary table, ' +
            'row-level security is not enabled, row-level security is not forced, no SELECT policy names foretagskallan_reader'
        )

        // The hole is real: through the view the reader reads the log.
        await client.query('SET LOCAL ROLE foretagskallan_reader')
        const { rows } = await client.query(
          `SELECT question FROM public.query_log_peek WHERE question = $1`,
          [QUESTION]
        )
        expect(rows).toEqual([{ question: QUESTION }])
        await client.query('RESET ROLE')
      })
    })
  })

  it('leaves the shared database matching the closed list', async () => {
    expect(await mainCatalogueDifferences()).toEqual([])
  })
})
