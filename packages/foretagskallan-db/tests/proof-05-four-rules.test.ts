/**
 * Proof 5 (test 5 of architecture.md section 10): the rules are exactly the four expected ones,
 * each naming its user. The expected list is written here from architecture.md sections 3 and
 * 5, not imported from the package, so the test does not compare the package with itself.
 */
import pg from 'pg'
import { listPolicies, runCatalogueCheck } from '../src/catalogue'
import {
  inRolledBackTransaction,
  insertTestChunks,
  mainCatalogueDifferences,
  withConnection,
} from './harness'

/** Proof 5 owns document ids 5000000–5999999 (05000000–05999999). */
const DOC = 5_000_000

const EXPECTED_RULES = [
  {
    table: 'chunks',
    name: 'chunks_read',
    command: 'SELECT',
    users: ['foretagskallan_reader'],
  },
  {
    table: 'chunks',
    name: 'chunks_write',
    command: 'ALL',
    users: ['foretagskallan_writer'],
  },
  {
    table: 'query_log',
    name: 'query_log_insert',
    command: 'INSERT',
    users: ['foretagskallan_reader'],
  },
  {
    table: 'query_log',
    name: 'query_log_read',
    command: 'SELECT',
    users: ['foretagskallan_owner'],
  },
]

async function rulesFromCatalogue(client: pg.ClientBase) {
  return (await listPolicies(client))
    .map((p) => ({
      table: p.table,
      name: p.name,
      command: p.command,
      users: [...p.roles].sort(),
    }))
    .sort((a, b) =>
      `${a.table}.${a.name}`.localeCompare(`${b.table}.${b.name}`)
    )
}

/** As the reader, inside the superuser's open transaction, with a one-volym grant: the rows of this file it sees. */
async function readerCount(
  client: pg.ClientBase,
  grant: string
): Promise<number> {
  await client.query('SET LOCAL ROLE foretagskallan_reader')
  try {
    await client.query(
      `SELECT set_config('app.grants', array(SELECT jsonb_array_elements_text($1::jsonb))::text, true)`,
      [JSON.stringify([grant])]
    )
    const { rows } = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM chunks WHERE document_id BETWEEN $1 AND $2`,
      [DOC, DOC + 999_999]
    )
    return rows[0].n
  } finally {
    await client.query('RESET ROLE')
  }
}

describe('Proof 5: the rules are exactly the four expected ones, each with its user', () => {
  it('the rules read from the catalogue (table, name, command, users) equal the expected four', async () => {
    await withConnection('owner', async (client) => {
      const rules = await rulesFromCatalogue(client)
      expect(rules).toEqual(EXPECTED_RULES)
      for (const rule of rules) expect(rule.users).not.toContain('PUBLIC')
    })
  })

  it('control: a write rule without a user, added in a rolled-back transaction, fails the same check and lets a one-volym reader see every row', async () => {
    const own = 'D5>A1>S1>V1'
    const other = 'D5>A1>S1>V2'
    await withConnection('superuser', async (client) => {
      await inRolledBackTransaction(client, async () => {
        await insertTestChunks(client, [
          {
            documentId: DOC + 1,
            accessPaths: ['D5', 'D5>A1', 'D5>A1>S1', own],
          },
          {
            documentId: DOC + 2,
            accessPaths: ['D5', 'D5>A1', 'D5>A1>S1', other],
          },
          {
            documentId: DOC + 3,
            accessPaths: ['D5', 'D5>A1', 'D5>A1>S1', other],
          },
        ])

        // Before the bad rule: the reader with a one-volym grant sees only its own row.
        expect(await readerCount(client, own)).toBe(1)
        expect(await rulesFromCatalogue(client)).toEqual(EXPECTED_RULES)

        await client.query(
          `CREATE POLICY chunks_open ON chunks FOR ALL USING (true) WITH CHECK (true)`
        )

        // The same check now fails: a fifth rule, naming nobody (PUBLIC).
        const rules = await rulesFromCatalogue(client)
        expect(rules).not.toEqual(EXPECTED_RULES)
        expect(rules).toContainEqual({
          table: 'chunks',
          name: 'chunks_open',
          command: 'ALL',
          users: ['PUBLIC'],
        })
        const differences = (await runCatalogueCheck(client)).map(
          (d) => d.message
        )
        expect(differences).toContain(
          'unexpected: policy chunks_open on table public.chunks exists (ALL; permissive; to PUBLIC; USING true; WITH CHECK true)'
        )

        // And the one-volym reader now sees every row: its own range, and the whole table.
        expect(await readerCount(client, own)).toBe(3)
        const all = await client.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM chunks`
        )
        await client.query('SET LOCAL ROLE foretagskallan_reader')
        const seen = await client.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM chunks`
        )
        await client.query('RESET ROLE')
        expect(seen.rows[0].n).toBe(all.rows[0].n)
      })
    })
  })

  it('leaves the shared database matching the closed list, with none of its rows left', async () => {
    expect(await mainCatalogueDifferences()).toEqual([])
    await withConnection('writer', async (client) => {
      const { rows } = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM chunks WHERE document_id BETWEEN $1 AND $2`,
        [DOC, DOC + 999_999]
      )
      expect(rows).toEqual([{ n: 0 }])
    })
  })
})
