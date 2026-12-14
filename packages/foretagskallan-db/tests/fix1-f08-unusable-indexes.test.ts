/**
 * Fix 1, proof F8 (spec 01-database-package-review-fixes_1, goal 5): the catalogue check reports
 * every index in our schema that is not valid, ready and live, naming the index and its state,
 * and such an index never counts as the good cosine index.
 *
 * (a) In a rolled-back superuser transaction, the flags are set by hand in pg_index.
 * (b) On a server of the test's own, a failed CREATE UNIQUE INDEX CONCURRENTLY leaves a real
 *     leftover index, which db:check reports until the owner removes it.
 */
import pg from 'pg'
import { runCatalogueCheck } from '../src/catalogue'
import { runMigrations } from '../src/migrate'
import { runSetup } from '../src/setup'
import { expectPgError } from './access/helpers'
import {
  cliEnvFor,
  inRolledBackTransaction,
  insertTestChunks,
  mainCatalogueDifferences,
  newPasswords,
  ownerConfigFor,
  runCli,
  setupConfigFor,
  startBareContainer,
  withConnection,
  type TestServer,
} from './harness'

/** A document id of this file's own range. */
const F8_DOCUMENT = 80_000_001

const MISSING_COSINE_INDEX =
  'missing: column public.chunks.embedding has no hnsw index with vector_cosine_ops'

/** Make `change` in a superuser transaction, run the check on that same connection, roll back. */
async function differencesWith(
  change: (client: pg.Client) => Promise<void>
): Promise<string[]> {
  return withConnection('superuser', (client) =>
    inRolledBackTransaction(client, async () => {
      // Control: the same connection, in the same transaction, sees no difference first.
      expect(await runCatalogueCheck(client)).toEqual([])
      await change(client)
      return (await runCatalogueCheck(client)).map((d) => d.message)
    })
  )
}

describe('F8: an index that is not valid, ready and live is reported and never passes the check', () => {
  describe('(a) flags set by hand in a rolled-back superuser transaction', () => {
    it('the cosine index not valid: one line naming it and its state, plus the missing line', async () => {
      const differences = await differencesWith(async (client) => {
        await client.query(
          `UPDATE pg_index SET indisvalid = false WHERE indexrelid = 'chunks_embedding_idx'::regclass`
        )
      })
      expect(differences).toEqual([
        'wrong: index public.chunks_embedding_idx on public.chunks is not usable: not valid',
        MISSING_COSINE_INDEX,
      ])
    })

    it('the GIN index on access_paths not valid: exactly one line', async () => {
      const differences = await differencesWith(async (client) => {
        await client.query(
          `UPDATE pg_index SET indisvalid = false WHERE indexrelid = 'chunks_access_paths_idx'::regclass`
        )
      })
      expect(differences).toEqual([
        'wrong: index public.chunks_access_paths_idx on public.chunks is not usable: not valid',
      ])
    })

    it('an index neither valid, ready nor live: the line lists all three, in that order', async () => {
      const differences = await differencesWith(async (client) => {
        await client.query(
          `UPDATE pg_index SET indisvalid = false, indisready = false, indislive = false
            WHERE indexrelid = 'chunks_document_id_idx'::regclass`
        )
      })
      expect(differences).toEqual([
        'wrong: index public.chunks_document_id_idx on public.chunks is not usable: not valid, not ready, not live',
      ])
    })

    it("an index on knex's own table not ready: reported too", async () => {
      const differences = await differencesWith(async (client) => {
        await client.query(
          `UPDATE pg_index SET indisready = false WHERE indexrelid = 'knex_migrations_pkey'::regclass`
        )
      })
      expect(differences).toEqual([
        'wrong: index public.knex_migrations_pkey on public.knex_migrations is not usable: not ready',
      ])
    })
  })

  describe('(b) a failed concurrent build on a server of its own', () => {
    let server: TestServer
    const passwords = newPasswords()
    const LEFTOVER = 'chunks_document_id_unique_idx'

    beforeAll(async () => {
      server = await startBareContainer()
      await runSetup(setupConfigFor(server, passwords))
      await runMigrations(ownerConfigFor(server, passwords.owner))
      await withConnection(
        'writer',
        async (client) => {
          expect(
            await insertTestChunks(client, [
              { documentId: F8_DOCUMENT, accessPaths: ['F8'], page: 1 },
              { documentId: F8_DOCUMENT, accessPaths: ['F8'], page: 2 },
            ])
          ).toBe(2)
        },
        { server, passwords }
      )
    }, 120_000)

    it('a unique concurrent build over two chunks of one document fails; db:check exits 1 naming the leftover; after the owner removes it, the check is OK', async () => {
      // Control: before the build, the check is OK.
      const before = await runCli('db:check', cliEnvFor(server, passwords))
      expect(before.lines).toEqual(['catalogue check: OK'])
      expect(before.exitCode).toBe(0)

      await withConnection(
        'owner',
        async (client) => {
          await expectPgError(
            () =>
              client.query(
                `CREATE UNIQUE INDEX CONCURRENTLY ${LEFTOVER} ON chunks (document_id)`
              ),
            '23505',
            `could not create unique index "${LEFTOVER}"`
          )
        },
        { server, passwords }
      )

      // The leftover is there, in the state the failed build left it (the duplicate is found in
      // the build's first phase, before the index is marked ready).
      const flags = await withConnection(
        'superuser',
        async (client) =>
          (
            await client.query<{
              valid: boolean
              ready: boolean
              live: boolean
            }>(
              `SELECT indisvalid AS valid, indisready AS ready, indislive AS live
                 FROM pg_index WHERE indexrelid = $1::regclass`,
              [`public.${LEFTOVER}`]
            )
          ).rows,
        { server }
      )
      expect(flags).toEqual([{ valid: false, ready: false, live: true }])

      const check = await runCli('db:check', cliEnvFor(server, passwords))
      expect(check.stderr).toBe('')
      expect(check.lines).toEqual([
        `difference: wrong: index public.${LEFTOVER} on public.chunks is not usable: not valid, not ready`,
        'catalogue check: 1 difference(s)',
      ])
      expect(check.exitCode).toBe(1)

      // Control: once the owner removes the leftover, the check is OK again.
      await withConnection(
        'owner',
        (client) => client.query(`DROP INDEX ${LEFTOVER}`),
        { server, passwords }
      )
      const after = await runCli('db:check', cliEnvFor(server, passwords))
      expect(after.stderr).toBe('')
      expect(after.lines).toEqual(['catalogue check: OK'])
      expect(after.exitCode).toBe(0)
    })
  })

  it('leaves the shared database matching the closed list', async () => {
    expect(await mainCatalogueDifferences()).toEqual([])
  })
})
