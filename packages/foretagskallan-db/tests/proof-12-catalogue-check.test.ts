/**
 * Proof 12 (test 12 of architecture.md section 10): the rights of the three logins are exactly
 * the closed list. The whole catalogue check passes on the freshly built database, and each
 * kind of hole the spec names makes it fail with a difference that names the hole.
 *
 * Beyond the spec's list, every area of the check and every item inside an area has a control
 * of its own (AREA_CONTROLS and the describe blocks after it), so that removing any part of the
 * check fails a test here. Each control first shows the same transaction clean, then the state,
 * then the exact differences it must produce.
 */
import crypto from 'node:crypto'
import pg from 'pg'
import { runCatalogueCheck, type CheckArea } from '../src/catalogue'
import { runMigrations } from '../src/migrate'
import { runSetup } from '../src/setup'
import { expectPgError } from './access/helpers'
import {
  cliEnvFor,
  connectAs,
  inRolledBackTransaction,
  insertTestChunks,
  mainCatalogueDifferences,
  mainServer,
  newPasswords,
  ownerConfigFor,
  runCli,
  setupConfigFor,
  startBareContainer,
  withConnection,
  type TestServer,
} from './harness'

/** A document id of proof 12's own range (tests/access/helpers.ts, documentRange). */
const PROOF_12_DOCUMENT = 12_000_001

const READ_RULE_USING = `access_paths && coalesce(nullif(current_setting('app.grants', true), '')::text[], '{}'::text[])`

interface AreaControl {
  area: CheckArea
  state: string
  /** Run in order by the superuser inside the transaction. */
  statements: readonly string[]
  /** The whole list of differences the check must then return, in its order. */
  expected: readonly string[]
}

const AREA_CONTROLS: readonly AreaControl[] = [
  // logins: every attribute, and the expiry date
  ...(
    [
      ['foretagskallan_writer', 'NOLOGIN', 'LOGIN'],
      ['foretagskallan_owner', 'CREATEDB', 'NOCREATEDB'],
      ['foretagskallan_owner', 'CREATEROLE', 'NOCREATEROLE'],
      ['foretagskallan_writer', 'REPLICATION', 'NOREPLICATION'],
      ['foretagskallan_reader', 'BYPASSRLS', 'NOBYPASSRLS'],
      ['foretagskallan_reader', 'NOINHERIT', 'INHERIT'],
    ] as const
  ).map(([login, have, want]): AreaControl => ({
    area: 'logins',
    state: `${login} ${have}`,
    statements: [`ALTER ROLE ${login} ${have}`],
    expected: [`wrong: login ${login} has ${have}, the list says ${want}`],
  })),
  {
    area: 'logins',
    state: 'foretagskallan_owner SUPERUSER',
    statements: ['ALTER ROLE foretagskallan_owner SUPERUSER'],
    expected: [
      'wrong: login foretagskallan_owner has SUPERUSER, the list says NOSUPERUSER',
      'unexpected: foretagskallan_owner effectively has TEMPORARY on database foretagskallan',
      'unexpected: foretagskallan_owner effectively has CREATE on database foretagskallan',
    ],
  },
  {
    area: 'logins',
    state: 'a connection limit on the reader',
    statements: ['ALTER ROLE foretagskallan_reader CONNECTION LIMIT 3'],
    expected: [
      'wrong: login foretagskallan_reader has CONNECTION LIMIT 3, the list says -1',
    ],
  },
  {
    area: 'logins',
    state: 'an expiry date on the reader',
    statements: [
      `ALTER ROLE foretagskallan_reader VALID UNTIL '2030-01-01 00:00:00+00'`,
    ],
    expected: [
      'wrong: login foretagskallan_reader has VALID UNTIL 2030-01-01 00:00:00+00, the list says no expiry',
    ],
  },
  // settings: unexpected on a login, per login-in-database, on the database; missing; wrong
  {
    area: 'settings',
    state: 'a setting on the writer',
    statements: [`ALTER ROLE foretagskallan_writer SET work_mem = '8MB'`],
    expected: [
      'unexpected: login foretagskallan_writer has setting work_mem=8MB',
    ],
  },
  {
    area: 'settings',
    state: 'a setting on the reader in our database',
    statements: [
      'ALTER ROLE foretagskallan_reader IN DATABASE foretagskallan SET row_security = off',
    ],
    expected: [
      'unexpected: login foretagskallan_reader has setting row_security=off in database foretagskallan',
    ],
  },
  {
    area: 'settings',
    state: 'a setting on the database',
    statements: [`ALTER DATABASE foretagskallan SET app.grants = '{Proof12}'`],
    expected: [
      'unexpected: database foretagskallan has setting app.grants={Proof12}',
    ],
  },
  {
    area: 'settings',
    state: "one of the reader's timeouts removed",
    statements: [
      'ALTER ROLE foretagskallan_reader RESET idle_in_transaction_session_timeout',
    ],
    expected: [
      'missing: login foretagskallan_reader lacks setting idle_in_transaction_session_timeout=10s',
    ],
  },
  {
    area: 'settings',
    state: "the reader's statement timeout changed",
    statements: [
      `ALTER ROLE foretagskallan_reader SET statement_timeout = '20s'`,
    ],
    expected: [
      'wrong: login foretagskallan_reader has setting statement_timeout=20s, the list says 10s',
    ],
  },
  // ownership: something owned that is seen by no other area; something the owner should own
  {
    area: 'ownership',
    state: 'a large object owned by the reader',
    statements: [
      'SELECT lo_create(4242424)',
      'ALTER LARGE OBJECT 4242424 OWNER TO foretagskallan_reader',
    ],
    expected: [
      'unexpected: foretagskallan_reader owns large object 4242424 in database foretagskallan',
    ],
  },
  {
    area: 'ownership',
    state:
      'query_log owned by the superuser (also a wrong owner for relations)',
    statements: ['ALTER TABLE query_log OWNER TO postgres'],
    expected: [
      'missing: foretagskallan_owner does not own table public.query_log in database foretagskallan',
      'missing: foretagskallan_owner does not own sequence public.query_log_id_seq in database foretagskallan',
      'wrong: table public.query_log is owned by postgres, the list says foretagskallan_owner',
      'wrong: sequence public.query_log_id_seq is owned by postgres, the list says foretagskallan_owner',
    ],
  },
  // schemas: an extra schema; a right on public, raw and effective
  {
    area: 'schemas',
    state: 'an extra schema',
    statements: ['CREATE SCHEMA extra'],
    expected: ['unexpected: schema extra exists (owned by postgres)'],
  },
  {
    area: 'schemas',
    state: 'CREATE on schema public for PUBLIC',
    statements: ['GRANT CREATE ON SCHEMA public TO PUBLIC'],
    expected: [
      'unexpected: PUBLIC has CREATE on schema public',
      'unexpected: foretagskallan_writer effectively has CREATE on schema public',
      'unexpected: foretagskallan_reader effectively has CREATE on schema public',
    ],
  },
  // relations: a relation not on the list; a listed right missing
  {
    area: 'relations',
    state: 'a table not on the list, made by the owner login',
    statements: [
      'SET LOCAL ROLE foretagskallan_owner',
      'CREATE TABLE public.extra_table (x int)',
      'RESET ROLE',
    ],
    expected: [
      'unexpected: foretagskallan_owner owns table public.extra_table in database foretagskallan',
      'unexpected: table public.extra_table exists (owned by foretagskallan_owner); it is not on the list',
    ],
  },
  {
    area: 'relations',
    state: "the reader's INSERT on query_log revoked",
    statements: ['REVOKE INSERT ON query_log FROM foretagskallan_reader'],
    expected: [
      'missing: foretagskallan_reader lacks INSERT on table public.query_log',
      'missing: foretagskallan_reader effectively lacks INSERT on table public.query_log',
      'missing: foretagskallan_reader effectively lacks INSERT on some column of table public.query_log',
    ],
  },
  // acl-mentions: rights naming a login on objects no other area looks at
  {
    area: 'acl-mentions',
    state:
      "EXECUTE on one of pgvector's functions granted to the reader by name",
    statements: [
      'GRANT EXECUTE ON FUNCTION public.vector_dims(public.vector) TO foretagskallan_reader',
    ],
    expected: [
      'unexpected: foretagskallan_reader is named in the rights of function public.vector_dims(vector) in database foretagskallan',
    ],
  },
  {
    area: 'acl-mentions',
    state: 'SET on a parameter granted to the reader by name',
    statements: [
      'GRANT SET ON PARAMETER log_statement TO foretagskallan_reader',
    ],
    expected: [
      'unexpected: foretagskallan_reader is named in the rights of parameter log_statement',
    ],
  },
  // functions: open to PUBLIC (SECURITY DEFINER has its own controls)
  {
    area: 'functions',
    state: 'a function of the superuser that PUBLIC can run',
    statements: [
      `CREATE FUNCTION public.proof_12_open() RETURNS int LANGUAGE sql AS 'SELECT 1'`,
    ],
    expected: [
      'unexpected: PUBLIC has EXECUTE on function public.proof_12_open() (owned by postgres)',
    ],
  },
  // extensions
  {
    area: 'extensions',
    state: 'an extra extension',
    statements: ['CREATE EXTENSION tcn'],
    expected: [
      'unexpected: extension tcn is installed in database foretagskallan',
    ],
  },
  // rls: enabled and forced on the listed tables (query_log: the reader cannot read it, so only this half sees it)
  {
    area: 'rls',
    state: 'RLS not forced on query_log',
    statements: ['ALTER TABLE query_log NO FORCE ROW LEVEL SECURITY'],
    expected: [
      'missing: row-level security is not forced on table public.query_log',
    ],
  },
  {
    area: 'rls',
    state: 'RLS disabled on query_log',
    statements: ['ALTER TABLE query_log DISABLE ROW LEVEL SECURITY'],
    expected: [
      'missing: row-level security is not enabled on table public.query_log',
    ],
  },
  // policies: each field, an extra one, a missing one
  {
    area: 'policies',
    state: 'command',
    statements: [
      'DROP POLICY chunks_read ON chunks',
      `CREATE POLICY chunks_read ON chunks FOR ALL TO foretagskallan_reader USING (${READ_RULE_USING})`,
    ],
    expected: [
      'wrong: policy chunks_read on table public.chunks has command ALL, the list says SELECT',
    ],
  },
  {
    area: 'policies',
    state: 'kind',
    statements: [
      'DROP POLICY query_log_read ON query_log',
      'CREATE POLICY query_log_read ON query_log AS RESTRICTIVE FOR SELECT TO foretagskallan_owner USING (true)',
    ],
    expected: [
      'wrong: policy query_log_read on table public.query_log has kind restrictive, the list says permissive',
    ],
  },
  {
    area: 'policies',
    state: 'roles',
    statements: [
      'ALTER POLICY query_log_read ON query_log TO foretagskallan_owner, postgres',
    ],
    expected: [
      'wrong: policy query_log_read on table public.query_log has roles foretagskallan_owner, postgres, the list says foretagskallan_owner',
    ],
  },
  {
    area: 'policies',
    state: 'USING',
    statements: ['ALTER POLICY chunks_write ON chunks USING (document_id > 0)'],
    expected: [
      'wrong: policy chunks_write on table public.chunks has USING (document_id > 0), the list says true',
    ],
  },
  {
    area: 'policies',
    state: 'WITH CHECK',
    statements: [
      'ALTER POLICY chunks_write ON chunks WITH CHECK (document_id > 0)',
    ],
    expected: [
      'wrong: policy chunks_write on table public.chunks has WITH CHECK (document_id > 0), the list says true',
    ],
  },
  {
    area: 'policies',
    state: 'an extra policy',
    statements: [
      'CREATE POLICY extra ON query_log FOR SELECT TO postgres USING (true)',
    ],
    expected: [
      'unexpected: policy extra on table public.query_log exists (SELECT; permissive; to postgres; USING true; WITH CHECK (none))',
    ],
  },
  {
    area: 'policies',
    state: 'a missing policy',
    statements: ['DROP POLICY query_log_read ON query_log'],
    expected: [
      'missing: policy query_log_read on table public.query_log does not exist (SELECT; permissive; to foretagskallan_owner; USING true; WITH CHECK (none))',
    ],
  },
  // vector
  {
    area: 'vector',
    state: 'the statistics target on access_paths',
    statements: [
      'ALTER TABLE chunks ALTER COLUMN access_paths SET STATISTICS 100',
    ],
    expected: [
      'wrong: column public.chunks.access_paths has statistics target 100, the list says 1000',
    ],
  },
  {
    area: 'vector',
    state: 'another index on embedding',
    statements: [
      'CREATE INDEX extra_l2 ON chunks USING hnsw (embedding vector_l2_ops)',
    ],
    expected: [
      'unexpected: column public.chunks.embedding has another index extra_l2 (hnsw, vector_l2_ops)',
    ],
  },
  {
    area: 'vector',
    state: 'the cosine index dropped',
    statements: ['DROP INDEX chunks_embedding_idx'],
    expected: [
      'missing: column public.chunks.embedding has no hnsw index with vector_cosine_ops',
    ],
  },
]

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

describe('Proof 12: the rights of the three logins are exactly the closed list', () => {
  it('the whole catalogue check passes on the freshly built database, as the owner login', async () => {
    expect(await mainCatalogueDifferences()).toEqual([])
  })

  it('the whole catalogue check passes on a superuser connection inside a transaction', async () => {
    await withConnection('superuser', (client) =>
      inRolledBackTransaction(client, async () => {
        expect(await runCatalogueCheck(client)).toEqual([])
      })
    )
  })

  describe('controls, each in a rolled-back superuser transaction', () => {
    it('a membership: the reader made a member of the writer', async () => {
      const differences = await differencesWith(async (client) => {
        await client.query(
          'GRANT foretagskallan_writer TO foretagskallan_reader'
        )
      })
      expect(differences).toContain(
        'unexpected: foretagskallan_reader is a member of foretagskallan_writer (granted by postgres)'
      )
    })

    it('a membership of a predefined role: the reader made a member of pg_read_all_data', async () => {
      const differences = await differencesWith(async (client) => {
        await client.query('GRANT pg_read_all_data TO foretagskallan_reader')
      })
      expect(differences).toContain(
        'unexpected: foretagskallan_reader is a member of pg_read_all_data (granted by postgres)'
      )
    })

    it('a column grant: SELECT on query_log.question for the reader', async () => {
      const differences = await differencesWith(async (client) => {
        await client.query(
          'GRANT SELECT (question) ON query_log TO foretagskallan_reader'
        )
      })
      expect(differences).toContain(
        'unexpected: foretagskallan_reader has SELECT on column public.query_log.question (column grant)'
      )
      expect(differences).toContain(
        'unexpected: foretagskallan_reader effectively has SELECT on some column of table public.query_log'
      )
    })

    it("a function with the owner's rights (SECURITY DEFINER), made by the owner", async () => {
      const differences = await differencesWith(async (client) => {
        await client.query('SET LOCAL ROLE foretagskallan_owner')
        await client.query(
          `CREATE FUNCTION public.count_log() RETURNS bigint LANGUAGE sql SECURITY DEFINER AS 'SELECT count(*) FROM query_log'`
        )
        await client.query('RESET ROLE')
      })
      expect(differences).toContain(
        "unexpected: function public.count_log() (owned by foretagskallan_owner) runs with its owner's rights (SECURITY DEFINER)"
      )
    })

    it('a default privilege that opens later tables to the reader', async () => {
      const differences = await differencesWith(async (client) => {
        await client.query(
          'ALTER DEFAULT PRIVILEGES FOR ROLE foretagskallan_owner IN SCHEMA public GRANT SELECT ON TABLES TO foretagskallan_reader'
        )
      })
      expect(differences).toContain(
        'unexpected: default privileges for tables created by foretagskallan_owner in schema public give SELECT to foretagskallan_reader'
      )
    })

    it('a TEMPORARY right for the reader', async () => {
      const differences = await differencesWith(async (client) => {
        await client.query(
          'GRANT TEMPORARY ON DATABASE foretagskallan TO foretagskallan_reader'
        )
      })
      expect(differences).toContain(
        'unexpected: foretagskallan_reader has TEMPORARY on database foretagskallan'
      )
      expect(differences).toContain(
        'unexpected: foretagskallan_reader effectively has TEMPORARY on database foretagskallan'
      )
    })
  })

  describe('control, committed: a TEMPORARY right for the reader, found by db:check and undone by the setup script', () => {
    afterAll(async () => {
      // Nothing is left to repair: the test's own db:setup run undid the grant.
      expect((await runSetup(setupConfigFor(mainServer()))).changes).toEqual([])
    })

    it('db:check fails naming it, db:setup prints the change that removes it, db:check passes again', async () => {
      const createTemp = async () => {
        const reader = await connectAs('reader')
        try {
          await reader.query('CREATE TEMPORARY TABLE proof_12_scratch (x int)')
        } finally {
          await reader.end()
        }
      }
      // Before: the reader cannot create a temporary table.
      await expect(createTemp()).rejects.toMatchObject({
        code: '42501',
        message:
          'permission denied to create temporary tables in database "foretagskallan"',
      })

      await withConnection(
        'superuser',
        (client) =>
          client.query(
            'GRANT TEMPORARY ON DATABASE foretagskallan TO foretagskallan_reader'
          ),
        {
          database: 'postgres',
        }
      )
      try {
        // The right is real.
        await createTemp()

        const failing = await runCli('db:check', cliEnvFor(mainServer()))
        expect(failing.exitCode).not.toBe(0)
        expect(failing.exitCode).not.toBeNull()
        expect(failing.lines).toContain(
          'difference: unexpected: foretagskallan_reader has TEMPORARY on database foretagskallan'
        )

        const setup = await runCli('db:setup', cliEnvFor(mainServer()))
        expect(setup.stderr).toBe('')
        expect(setup.exitCode).toBe(0)
        expect(setup.lines).toEqual([
          'change: revoke TEMPORARY on database foretagskallan from foretagskallan_reader',
          'setup: 1 change(s)',
        ])

        // The CLI run itself undid it: the check passes and the right is gone.
        const passing = await runCli('db:check', cliEnvFor(mainServer()))
        expect(passing.lines).toEqual(['catalogue check: OK'])
        expect(passing.exitCode).toBe(0)
        await expect(createTemp()).rejects.toMatchObject({
          code: '42501',
          message:
            'permission denied to create temporary tables in database "foretagskallan"',
        })
      } finally {
        // Only after a failed assertion does this find anything to repair.
        await runSetup(setupConfigFor(mainServer()))
      }
    })
  })

  describe('one control per area and per item of the check: each state, in a rolled-back superuser transaction, gives exactly these differences', () => {
    // The whole list of differences is compared, so a state also proves that no other area
    // reports it. Every sentence was produced by running the state.
    it.each(AREA_CONTROLS)(
      '$area: $state',
      async ({ statements, expected }) => {
        const differences = await differencesWith(async (client) => {
          for (const statement of statements) await client.query(statement)
        })
        expect(differences).toEqual(expected)
      }
    )

    it('connection: run while connected to another database (postgres), the check names that first', async () => {
      const differences = await withConnection(
        'superuser',
        (client) =>
          inRolledBackTransaction(client, async () =>
            (await runCatalogueCheck(client)).map((d) => d.message)
          ),
        { database: 'postgres' }
      )
      expect(differences[0]).toBe(
        'wrong: the check is connected to database postgres, not foretagskallan'
      )
    })
  })

  describe('rewrite rules and triggers (created by the owner login, which owns the tables)', () => {
    it('a DO ALSO SELECT rule on query_log lets the reader read the whole log on its next insert; the check names the rule', async () => {
      const question = `proof-12-secret-${crypto.randomBytes(6).toString('hex')}`
      const readerInsert = async (client: pg.Client) => {
        await client.query('SET LOCAL ROLE foretagskallan_reader')
        const result = await client.query<{ question: string | null }>(
          `INSERT INTO query_log (finish_reason) VALUES ('stop')`
        )
        await client.query('RESET ROLE')
        return result.rows.map((row) => row.question)
      }
      const differences = await differencesWith(async (client) => {
        await client.query(
          `INSERT INTO query_log (question, finish_reason) VALUES ($1, 'stop')`,
          [question]
        )
        // Before the rule: the reader's insert returns nothing.
        expect(await readerInsert(client)).toEqual([])
        await client.query('SET LOCAL ROLE foretagskallan_owner')
        await client.query(
          'CREATE RULE leak AS ON INSERT TO query_log DO ALSO SELECT id, question FROM query_log'
        )
        await client.query('RESET ROLE')
        // With the rule: the same insert returns the log, someone else's question included.
        expect(await readerInsert(client)).toContain(question)
      })
      expect(differences).toEqual([
        'unexpected: rewrite rule leak on table public.query_log (ON INSERT DO ALSO)',
      ])
    })

    it('a DO INSTEAD NOTHING rule on chunks swallows the writer’s delete; the check names the rule', async () => {
      const writerDelete = async (client: pg.Client) => {
        await client.query('SET LOCAL ROLE foretagskallan_writer')
        const result = await client.query(
          'DELETE FROM chunks WHERE document_id = $1',
          [PROOF_12_DOCUMENT]
        )
        await client.query('RESET ROLE')
        return result.rowCount
      }
      const differences = await differencesWith(async (client) => {
        await insertTestChunks(client, [
          { documentId: PROOF_12_DOCUMENT, accessPaths: ['Proof12'] },
        ])
        await client.query('SAVEPOINT before_rule')
        // Without the rule the delete removes the row (undone again by the savepoint).
        expect(await writerDelete(client)).toBe(1)
        await client.query('ROLLBACK TO SAVEPOINT before_rule')
        await client.query('SET LOCAL ROLE foretagskallan_owner')
        await client.query(
          'CREATE RULE nodel AS ON DELETE TO chunks DO INSTEAD NOTHING'
        )
        await client.query('RESET ROLE')
        expect(await writerDelete(client)).toBe(0)
      })
      expect(differences).toEqual([
        'unexpected: rewrite rule nodel on table public.chunks (ON DELETE DO INSTEAD)',
      ])
    })

    it('a trigger with a built-in function (nothing to own); the check names the trigger', async () => {
      const differences = await differencesWith(async (client) => {
        await client.query('SET LOCAL ROLE foretagskallan_owner')
        await client.query(
          'CREATE TRIGGER own_builtin BEFORE UPDATE ON chunks FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger()'
        )
        await client.query('RESET ROLE')
      })
      expect(differences).toEqual([
        'unexpected: trigger own_builtin on table public.chunks runs function pg_catalog.suppress_redundant_updates_trigger()',
      ])
    })
  })

  describe('holes a superuser can make outside the non-system schemas: each lets the reader read what it may not, and the check names it', () => {
    /** As the reader, inside the transaction: the questions it reads with `sql`. */
    const readerReads = async (client: pg.Client, sql: string) => {
      await client.query('SET LOCAL ROLE foretagskallan_reader')
      const { rows } = await client.query<{ question: string }>(sql)
      await client.query('RESET ROLE')
      return rows.map((row) => row.question)
    }
    const secret = () =>
      `proof-12-secret-${crypto.randomBytes(6).toString('hex')}`
    const logQuestion = (client: pg.Client, question: string) =>
      client.query(
        `INSERT INTO query_log (question, finish_reason) VALUES ($1, 'stop')`,
        [question]
      )

    it('a view in information_schema over query_log, granted to PUBLIC', async () => {
      const question = secret()
      const differences = await differencesWith(async (client) => {
        await logQuestion(client, question)
        await client.query(
          'CREATE VIEW information_schema.fk_peek AS SELECT id, question FROM public.query_log'
        )
        await client.query(
          'GRANT SELECT ON information_schema.fk_peek TO PUBLIC'
        )
        expect(
          await readerReads(
            client,
            'SELECT question FROM information_schema.fk_peek'
          )
        ).toContain(question)
      })
      expect(differences).toEqual([
        'unexpected: view information_schema.fk_peek exists in a system schema (owned by postgres); it was not made by initdb',
      ])
    })

    it('a SECURITY DEFINER function in pg_catalog', async () => {
      const question = secret()
      const differences = await differencesWith(async (client) => {
        await logQuestion(client, question)
        await client.query(
          `CREATE FUNCTION pg_catalog.fk_leak() RETURNS SETOF text LANGUAGE sql SECURITY DEFINER
             AS 'SELECT question FROM public.query_log'`
        )
        expect(
          await readerReads(
            client,
            'SELECT fk_leak AS question FROM pg_catalog.fk_leak()'
          )
        ).toContain(question)
      })
      expect(differences).toEqual([
        "unexpected: function pg_catalog.fk_leak() (owned by postgres) runs with its owner's rights (SECURITY DEFINER)",
      ])
    })

    it('a SECURITY DEFINER function in public made a member of the vector extension', async () => {
      const question = secret()
      const differences = await differencesWith(async (client) => {
        await logQuestion(client, question)
        await client.query(
          `CREATE FUNCTION public.fk_ext_leak() RETURNS SETOF text LANGUAGE sql SECURITY DEFINER
             AS 'SELECT question FROM public.query_log'`
        )
        await client.query(
          'ALTER EXTENSION vector ADD FUNCTION public.fk_ext_leak()'
        )
        expect(
          await readerReads(
            client,
            'SELECT fk_ext_leak AS question FROM public.fk_ext_leak()'
          )
        ).toContain(question)
      })
      expect(differences).toEqual([
        "unexpected: function public.fk_ext_leak() (owned by postgres, member of extension vector) runs with its owner's rights (SECURITY DEFINER)",
      ])
    })

    it('an always-true operator public.&& on text[], after which chunks_read is re-created with the migration’s exact text: the stored text is the same, the rule is not', async () => {
      const readerCount = async (client: pg.Client) => {
        await client.query('SET LOCAL ROLE foretagskallan_reader')
        const { rows } = await client.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM chunks WHERE document_id = $1',
          [PROOF_12_DOCUMENT]
        )
        await client.query('RESET ROLE')
        return rows[0].n
      }
      let storedBefore = ''
      let storedAfter = ''
      const storedText = async (client: pg.Client) =>
        (
          await client.query<{ using: string }>(
            `SELECT pg_get_expr(polqual, polrelid) AS using FROM pg_policy WHERE polname = 'chunks_read'`
          )
        ).rows[0].using
      const differences = await differencesWith(async (client) => {
        await insertTestChunks(client, [
          { documentId: PROOF_12_DOCUMENT, accessPaths: ['Proof12'] },
        ])
        // No grants: the reader sees nothing.
        expect(await readerCount(client)).toBe(0)
        storedBefore = await storedText(client)
        await client.query(
          `CREATE FUNCTION pg_catalog.fk_true(text[], text[]) RETURNS boolean LANGUAGE sql IMMUTABLE AS 'SELECT true'`
        )
        await client.query(
          'CREATE OPERATOR public.&& (LEFTARG = text[], RIGHTARG = text[], FUNCTION = pg_catalog.fk_true)'
        )
        await client.query('DROP POLICY chunks_read ON chunks')
        // The text of migrations/20261208120000_chunks.js, on a connection whose search_path is public.
        await client.query(`
          CREATE POLICY chunks_read ON chunks FOR SELECT TO foretagskallan_reader
            USING (access_paths && coalesce(nullif(current_setting('app.grants', true), '')::text[], '{}'::text[]))
        `)
        storedAfter = await storedText(client)
        // Still no grants: the reader now sees the row.
        expect(await readerCount(client)).toBe(1)
      })
      expect(storedAfter).toBe(storedBefore)
      // The policies area sees nothing: only the dependency gives it away.
      expect(differences).toEqual([
        'unexpected: policy chunks_read on table public.chunks depends on operator public.&&(pg_catalog.text[],pg_catalog.text[])',
      ])
    })
  })

  describe('ALTER ROLE ALL SET: a server-wide setting for every role', () => {
    it('in a rolled-back transaction: the check names it', async () => {
      const differences = await differencesWith(async (client) => {
        await client.query(`ALTER ROLE ALL SET app.grants = '{Proof12}'`)
      })
      expect(differences).toEqual([
        'unexpected: every role has setting app.grants={Proof12} in every database (ALTER ROLE ALL SET)',
      ])
    })

    describe('committed, on a server of its own', () => {
      let server: TestServer
      const passwords = newPasswords()

      beforeAll(async () => {
        server = await startBareContainer()
        await runSetup(setupConfigFor(server, passwords))
        await runMigrations(ownerConfigFor(server, passwords.owner))
        await withConnection(
          'writer',
          (client) =>
            insertTestChunks(client, [
              { documentId: PROOF_12_DOCUMENT, accessPaths: ['Proof12'] },
            ]),
          { server, passwords }
        )
      }, 120_000)

      const readerSees = () =>
        withConnection(
          'reader',
          async (client) =>
            (
              await client.query<{ n: number }>(
                'SELECT count(*)::int AS n FROM chunks'
              )
            ).rows[0].n,
          { server, passwords }
        )

      it('a new reader session that never sets grants sees rows; db:setup leaves it (no change, exit 0); db:check fails naming it', async () => {
        expect(await readerSees()).toBe(0)
        await withConnection(
          'superuser',
          (client) =>
            client.query(`ALTER ROLE ALL SET app.grants = '{Proof12}'`),
          { server, database: 'postgres' }
        )
        expect(await readerSees()).toBe(1)

        const setup = await runCli('db:setup', cliEnvFor(server, passwords))
        expect(setup.stderr).toBe('')
        expect(setup.lines).toEqual(['setup: no change'])
        expect(setup.exitCode).toBe(0)

        const check = await runCli('db:check', cliEnvFor(server, passwords))
        expect(check.lines).toEqual([
          'difference: unexpected: every role has setting app.grants={Proof12} in every database (ALTER ROLE ALL SET)',
          'catalogue check: 1 difference(s)',
        ])
        expect(check.exitCode).toBe(1)
      })
    })
  })

  it('parameter rights through PUBLIC: GRANT SET ON PARAMETER log_statement TO PUBLIC lets the reader change it; the check names it', async () => {
    const readerSetsLogStatement = async (client: pg.Client) => {
      await client.query('SET LOCAL ROLE foretagskallan_reader')
      await client.query(`SET LOCAL log_statement = 'none'`)
      await client.query('RESET ROLE')
    }
    const differences = await differencesWith(async (client) => {
      await client.query('SAVEPOINT before_grant')
      await expectPgError(
        () => readerSetsLogStatement(client),
        '42501',
        'permission denied to set parameter "log_statement"'
      )
      await client.query('ROLLBACK TO SAVEPOINT before_grant')
      await client.query('GRANT SET ON PARAMETER log_statement TO PUBLIC')
      await readerSetsLogStatement(client)
    })
    expect(differences).toEqual([
      'unexpected: PUBLIC has SET on parameter log_statement',
    ])
  })

  describe("the writer's temporary tables (its listed right) are not reported; nothing else is let through", () => {
    let writer: pg.Client

    beforeAll(async () => {
      writer = await connectAs('writer')
      await writer.query(
        'CREATE TEMPORARY TABLE nightly_ids (document_id bigint)'
      )
      await writer.query(
        'CREATE TEMPORARY TABLE nightly_rows (id bigint GENERATED ALWAYS AS IDENTITY, document_id bigint)'
      )
    })

    afterAll(async () => {
      await writer.end()
    })

    it('while a writer session holds two temporary tables (one with an identity column), the writer owns three relations, and the check as the owner and db:check report no difference', async () => {
      const owned = await withConnection('superuser', async (client) => {
        const { rows } = await client.query<{ object: string }>(
          `SELECT c.relkind::text || ' ' || c.relname AS object
             FROM pg_shdepend d JOIN pg_class c ON d.classid = 'pg_class'::regclass AND c.oid = d.objid
            WHERE d.deptype = 'o' AND d.refobjid = 'foretagskallan_writer'::regrole
              AND d.dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
              AND c.relpersistence = 't'
            ORDER BY 1`
        )
        return rows.map((row) => row.object)
      })
      expect(owned).toEqual([
        'S nightly_rows_id_seq',
        'r nightly_ids',
        'r nightly_rows',
      ])
      expect(await mainCatalogueDifferences()).toEqual([])
      const check = await runCli('db:check', cliEnvFor(mainServer()))
      expect(check.lines).toEqual(['catalogue check: OK'])
      expect(check.exitCode).toBe(0)
    })

    it('a permanent table owned by the writer is still reported', async () => {
      const differences = await differencesWith(async (client) => {
        await client.query('CREATE TABLE public.writer_owned (x int)')
        await client.query(
          'ALTER TABLE public.writer_owned OWNER TO foretagskallan_writer'
        )
      })
      expect(differences).toContain(
        'unexpected: foretagskallan_writer owns table public.writer_owned in database foretagskallan'
      )
    })

    it('a temporary table owned by the reader is still reported', async () => {
      const differences = await differencesWith(async (client) => {
        await client.query('CREATE TEMPORARY TABLE reader_temp (x int)')
        await client.query(
          'ALTER TABLE reader_temp OWNER TO foretagskallan_reader'
        )
      })
      expect(differences).toEqual([
        expect.stringMatching(
          /^unexpected: foretagskallan_reader owns table pg_temp_\d+\.reader_temp in database foretagskallan$/
        ),
      ])
    })
  })

  it('leaves the shared database matching the closed list', async () => {
    expect(await mainCatalogueDifferences()).toEqual([])
  })
})
