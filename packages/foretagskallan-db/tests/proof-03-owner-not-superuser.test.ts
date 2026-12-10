/**
 * Proof 3: the owner login is not a superuser, does not own the database, and the migrations
 * need neither. Shown on the shared main database and on a bare server built for this file,
 * where "migrate to latest" really applies the migrations and the DROP can be controlled.
 */
import { runSetup } from '../src/setup'
import {
  cliEnvFor,
  mainCatalogueDifferences,
  newPasswords,
  runCli,
  setupConfigFor,
  startBareContainer,
  withConnection,
  type TestServer,
} from './harness'

const OWNER = 'foretagskallan_owner'

describe('Proof 3: the owner login is not a superuser and does not own the database', () => {
  it('on the main database: rolsuper is false for the owner, and the database is owned by a superuser that is none of the three', async () => {
    await withConnection('owner', async (client) => {
      const { rows } = await client.query<{ me: string; super: boolean }>(
        `SELECT current_user AS me, rolsuper AS super FROM pg_roles WHERE rolname = current_user`
      )
      expect(rows).toEqual([{ me: OWNER, super: false }])

      const db = await client.query<{
        owner: string
        owner_is_superuser: boolean
      }>(
        `SELECT o.rolname AS owner, o.rolsuper AS owner_is_superuser
           FROM pg_database d JOIN pg_roles o ON o.oid = d.datdba WHERE d.datname = current_database()`
      )
      expect(db.rows).toEqual([{ owner: 'postgres', owner_is_superuser: true }])
    })
  })

  it('on the main database: DROP DATABASE foretagskallan as the owner, from the postgres database, fails with 42501', async () => {
    await withConnection(
      'owner',
      async (client) => {
        // The connection works and is not in our database, so the only obstacle is ownership.
        const { rows } = await client.query<{ db: string; me: string }>(
          `SELECT current_database() AS db, current_user AS me`
        )
        expect(rows).toEqual([{ db: 'postgres', me: OWNER }])
        await expect(
          client.query('DROP DATABASE foretagskallan')
        ).rejects.toMatchObject({
          code: '42501',
          message: 'must be owner of database foretagskallan',
        })
      },
      { database: 'postgres' }
    )
    // Still there.
    await withConnection('owner', async (client) => {
      expect(
        (await client.query(`SELECT current_database() AS db`)).rows
      ).toEqual([{ db: 'foretagskallan' }])
    })
  })

  describe('on a bare server', () => {
    let server: TestServer
    const passwords = newPasswords()

    beforeAll(async () => {
      server = await startBareContainer()
      await runSetup(setupConfigFor(server, passwords))
    }, 120_000)

    it('before any migration, the owner is not a superuser and the database is owned by the superuser', async () => {
      await withConnection(
        'superuser',
        async (client) => {
          const { rows } = await client.query<{
            owner_super: boolean
            db_owner: string
            db_owner_super: boolean
            tables: number
          }>(
            `SELECT (SELECT rolsuper FROM pg_roles WHERE rolname = $1) AS owner_super,
                    o.rolname AS db_owner, o.rolsuper AS db_owner_super,
                    (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                      WHERE n.nspname = 'public' AND c.relkind = 'r') AS tables
               FROM pg_database d JOIN pg_roles o ON o.oid = d.datdba WHERE d.datname = current_database()`,
            [OWNER]
          )
          expect(rows).toEqual([
            {
              owner_super: false,
              db_owner: 'postgres',
              db_owner_super: true,
              tables: 0,
            },
          ])
        },
        { server, passwords, database: 'foretagskallan' }
      )
    })

    it('"migrate to latest" as the owner exits 0 and applies both migrations', async () => {
      const result = await runCli('db:migrate', cliEnvFor(server, passwords))
      expect(result.stderr).toBe('')
      expect(result.exitCode).toBe(0)
      expect(result.lines).toEqual([
        'applied: 20261208120000_chunks.js',
        'applied: 20261208120100_query_log.js',
        'migrate: 2 migration(s) applied',
      ])
      await withConnection(
        'owner',
        async (client) => {
          const { rows } = await client.query<{ name: string; owner: string }>(
            `SELECT c.relname AS name, pg_get_userbyid(c.relowner) AS owner FROM pg_class c
               WHERE c.relname IN ('chunks', 'query_log') ORDER BY 1`
          )
          expect(rows).toEqual([
            { name: 'chunks', owner: OWNER },
            { name: 'query_log', owner: OWNER },
          ])
        },
        { server, passwords }
      )
    })

    it('DROP DATABASE foretagskallan fails for the owner (42501) and works for the superuser (control)', async () => {
      await withConnection(
        'owner',
        async (client) => {
          await expect(
            client.query('DROP DATABASE foretagskallan')
          ).rejects.toMatchObject({
            code: '42501',
            message: 'must be owner of database foretagskallan',
          })
        },
        { server, passwords, database: 'postgres' }
      )
      await withConnection(
        'superuser',
        async (client) => {
          await client.query('DROP DATABASE foretagskallan')
          const { rows } = await client.query(
            `SELECT 1 FROM pg_database WHERE datname = 'foretagskallan'`
          )
          expect(rows).toEqual([])
        },
        { server, database: 'postgres' }
      )
    })
  })

  it('leaves the shared database matching the closed list', async () => {
    expect(await mainCatalogueDifferences()).toEqual([])
  })
})
