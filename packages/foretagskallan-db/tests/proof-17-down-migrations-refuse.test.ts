/**
 * Proof 17: down migrations refuse, and nothing in the package deletes data.
 *
 * Dynamic part: a rollback attempt as the owner through knex's migrate API, with the package's
 * migrations directory, rejects with "not reversible: write a new migration", and both tables
 * still exist with the rows this file put there. Every migration file's `down` refuses on its
 * own too (knex's rollback stops at the first one that throws).
 *
 * Static part: `package.json` scripts, `src/**` and `migrations/**` hold no statement or call
 * that drops, truncates, deletes rows or removes a container or volume. Comments are removed
 * first (with the TypeScript compiler, which keeps strings intact), so prose such as "never
 * drops anything" does not count; SQL lives in strings and does count.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import knex, { type Knex } from 'knex'
import ts from 'typescript'
import { ownerConnection } from '../src/config'
import { knexConfig } from '../src/connection'
import { MIGRATIONS_DIRECTORY, PACKAGE_ROOT } from '../src/constants'
import {
  cliEnvFor,
  insertTestChunks,
  mainCatalogueDifferences,
  mainServer,
  ownerConfigFor,
  runCli,
  withConnection,
} from './harness'

const REFUSAL = 'not reversible: write a new migration'
/** Loads a CommonJS migration file the way knex does. */
const loadMigration = createRequire(__filename)
const MIGRATION_FILES = [
  '20261208120000_chunks.js',
  '20261208120100_query_log.js',
]

/** Proof 17 owns document ids 17000000–17999999. */
const DOC = 17_000_000
const QUESTION = `proof-17: a question only this file writes (${crypto.randomBytes(6).toString('hex')})`

// ---------------------------------------------------------------------------------------------
// The static scanner

interface Pattern {
  name: string
  regex: RegExp
  /** A text this pattern must find. */
  mustTrip: string
}

/** Patterns for code in src/** and migrations/** (comments removed). */
const CODE_PATTERNS: readonly Pattern[] = [
  {
    name: 'SQL DROP of an object',
    // Any DROP followed by a word: comments are removed before the scan, so prose does not count.
    regex: /\bDROP\s+\w/i,
    mustTrip: 'await knex.raw(`DROP TABLE IF EXISTS chunks`)',
  },
  {
    name: 'SQL TRUNCATE',
    regex: /\bTRUNCATE\s+(?:TABLE\s+)?(?:ONLY\s+)?[\w"]/i,
    mustTrip: "db.query('TRUNCATE query_log')",
  },
  {
    name: 'SQL DELETE FROM',
    regex: /\bDELETE\s+FROM\b/i,
    mustTrip: 'await db.query(`delete from chunks where true`)',
  },
  {
    name: 'knex destructive builder call',
    regex:
      /\.(?:del|delete|truncate|dropTable|dropTableIfExists|dropSchema|dropSchemaIfExists|dropColumn|dropColumns|dropView|dropViewIfExists|dropMaterializedView|dropMaterializedViewIfExists)\s*\(/,
    mustTrip: "await knex.schema.dropTableIfExists('chunks')",
  },
  {
    name: 'docker removal as an argument list',
    regex: /['"`](?:rm|rmi|prune|kill|down)['"`]/,
    mustTrip: "await docker(['container', 'rm', '--force', '--volumes', id])",
  },
  {
    name: 'docker removal through a shell',
    regex:
      /\b(?:exec|execSync|spawn|spawnSync|execFile|execFileSync)\s*\(\s*['"`]docker\s+(?:container\s+|volume\s+|system\s+|image\s+|compose\s+)?(?:rm|rmi|prune|down)\b/,
    mustTrip: "execSync('docker volume rm foretagskallan-data')",
  },
]

/** Patterns for a package.json script command (a shell line). */
const SCRIPT_PATTERNS: readonly Pattern[] = [
  ...CODE_PATTERNS.filter((p) => p.name.startsWith('SQL')),
  {
    name: 'docker removal in a script',
    regex:
      /\bdocker(?:-compose)?\s+(?:container\s+|volume\s+|system\s+|image\s+|compose\s+)?(?:rm|rmi|prune|down)\b/,
    mustTrip: 'docker rm -f -v foretagskallan-db-local',
  },
  { name: 'dropdb', regex: /\bdropdb\b/, mustTrip: 'dropdb foretagskallan' },
]

/** A script name that says what the package must not have. */
const SCRIPT_NAME =
  /reset|drop|truncate|wipe|nuke|destroy|clean|purge|down|rollback/i

/** The source without comments; strings (where SQL lives) are kept as they are. */
function withoutComments(source: string): string {
  return ts.transpileModule(source, {
    compilerOptions: {
      removeComments: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText
}

function scan(text: string, patterns: readonly Pattern[]): string[] {
  return patterns.filter((p) => p.regex.test(text)).map((p) => p.name)
}

function sourceFiles(dir: string, extension: RegExp): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && extension.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort()
}

// ---------------------------------------------------------------------------------------------

describe('Proof 17: down migrations refuse, and nothing in the package deletes data', () => {
  describe('a rollback attempt as the owner', () => {
    let db: Knex
    /** What knex's migrator logged (it reports a failed migration as a warning). */
    const knexWarnings: string[] = []

    beforeAll(async () => {
      await withConnection('writer', async (client) => {
        expect(
          await insertTestChunks(client, [
            { documentId: DOC + 1, accessPaths: ['D17'] },
            { documentId: DOC + 2, accessPaths: ['D17'] },
            { documentId: DOC + 3, accessPaths: ['D17'] },
          ])
        ).toBe(3)
      })
      await withConnection('reader', async (client) => {
        await client.query(
          `INSERT INTO query_log (question, finish_reason) VALUES ($1, 'stop')`,
          [QUESTION]
        )
      })
      db = knex(
        knexConfig(ownerConnection(ownerConfigFor(mainServer())), {
          migrations: {
            directory: MIGRATIONS_DIRECTORY,
            loadExtensions: ['.js'],
          },
          log: {
            warn: (message: string) => knexWarnings.push(message),
            error: (message: string) => knexWarnings.push(message),
            debug: () => {},
            deprecate: () => {},
          },
        })
      )
    })

    afterAll(async () => {
      await db?.destroy()
      // The writer removes this file's rows.
      await withConnection('writer', async (client) => {
        await client.query(
          `DELETE FROM chunks WHERE document_id BETWEEN $1 AND $2`,
          [DOC, DOC + 999_999]
        )
      })
    })

    it('knex migrate.rollback(), rollback of all, and down() each reject with the refusal', async () => {
      await expect(db.migrate.rollback()).rejects.toMatchObject({
        message: REFUSAL,
      })
      await expect(db.migrate.rollback(undefined, true)).rejects.toMatchObject({
        message: REFUSAL,
      })
      await expect(db.migrate.down()).rejects.toMatchObject({
        message: REFUSAL,
      })
      expect(knexWarnings).toContain(`migration failed with error: ${REFUSAL}`)
    })

    it("every migration file's down refuses on its own", async () => {
      const files = fs
        .readdirSync(MIGRATIONS_DIRECTORY)
        .filter((name) => name.endsWith('.js'))
        .sort()
      expect(files).toEqual(MIGRATION_FILES)
      for (const file of files) {
        const migration = loadMigration(
          path.join(MIGRATIONS_DIRECTORY, file)
        ) as { down: () => Promise<void> }
        await expect(migration.down()).rejects.toMatchObject({
          message: REFUSAL,
        })
      }
    })

    it('both tables still exist with the rows this file put there, and the migration record is intact and unlocked', async () => {
      await withConnection('owner', async (client) => {
        const tables = await client.query(
          `SELECT to_regclass('public.chunks')::text AS chunks, to_regclass('public.query_log')::text AS query_log`
        )
        expect(tables.rows).toEqual([
          { chunks: 'chunks', query_log: 'query_log' },
        ])
        const log = await client.query(
          `SELECT question FROM query_log WHERE question = $1`,
          [QUESTION]
        )
        expect(log.rows).toEqual([{ question: QUESTION }])
        const migrations = await client.query(
          `SELECT name, batch FROM knex_migrations ORDER BY id`
        )
        expect(migrations.rows).toEqual(
          MIGRATION_FILES.map((name) => ({ name, batch: 1 }))
        )
        const lock = await client.query(
          `SELECT is_locked FROM knex_migrations_lock`
        )
        expect(lock.rows).toEqual([{ is_locked: 0 }])
      })
      await withConnection('writer', async (client) => {
        const { rows } = await client.query(
          `SELECT document_id::int AS id FROM chunks WHERE document_id BETWEEN $1 AND $2 ORDER BY 1`,
          [DOC, DOC + 999_999]
        )
        expect(rows).toEqual([
          { id: DOC + 1 },
          { id: DOC + 2 },
          { id: DOC + 3 },
        ])
      })
      const migrate = await runCli('db:migrate', cliEnvFor(mainServer()))
      expect(migrate.stderr).toBe('')
      expect(migrate.exitCode).toBe(0)
      expect(migrate.lines).toEqual(['migrate: already at latest'])
    })
  })

  describe('the static scan', () => {
    it('the scanner finds each pattern where it must, and ignores comments and the words in rights lists', () => {
      for (const pattern of CODE_PATTERNS) {
        const trips = pattern.regex.test(withoutComments(pattern.mustTrip))
        expect({ pattern: pattern.name, trips }).toEqual({
          pattern: pattern.name,
          trips: true,
        })
      }
      for (const pattern of SCRIPT_PATTERNS) {
        const trips = pattern.regex.test(pattern.mustTrip)
        expect({ pattern: pattern.name, trips }).toEqual({
          pattern: pattern.name,
          trips: true,
        })
      }
      // A statement in a string trips; the same words in a comment do not.
      expect(
        scan(withoutComments("const sql = 'DROP TABLE chunks'"), CODE_PATTERNS)
      ).toEqual(['SQL DROP of an object'])
      expect(
        scan(
          withoutComments('const sql = `drop domain x; drop foreign table y`'),
          CODE_PATTERNS
        )
      ).toEqual(['SQL DROP of an object'])
      expect(
        scan(
          withoutComments(
            '// DROP TABLE chunks, TRUNCATE chunks, DELETE FROM chunks\nconst x = 1'
          ),
          CODE_PATTERNS
        )
      ).toEqual([])
      expect(
        scan(
          withoutComments(
            '/** It never drops anything. Never a DROP. */\nexport const y = 2'
          ),
          CODE_PATTERNS
        )
      ).toEqual([])
      // Real lines of the package that name these words without doing them.
      const harmless = [
        'await knex.raw(`GRANT SELECT, INSERT, UPDATE, DELETE ON chunks TO foretagskallan_writer`)',
        "export const ALL_TABLE_PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES']",
        "const POLICY_COMMANDS = { r: 'SELECT', a: 'INSERT', w: 'UPDATE', d: 'DELETE', '*': 'ALL' }",
        'const sql = `SELECT 1 FROM pg_attribute a WHERE NOT a.attisdropped`',
        'await db.destroy()',
        'exports.down = async function down() { throw new Error("not reversible: write a new migration") }',
        'throw new Error(`To start over, remove it yourself (docker rm -f -v ${name}) and run this command again.`)',
      ]
      for (const line of harmless)
        expect({
          line,
          hits: scan(withoutComments(line), CODE_PATTERNS),
        }).toEqual({ line, hits: [] })
    })

    it('src/** and migrations/** hold no statement or call that drops, truncates, deletes rows or removes a container or volume', () => {
      const files = [
        ...sourceFiles(path.join(PACKAGE_ROOT, 'src'), /\.ts$/),
        ...sourceFiles(MIGRATIONS_DIRECTORY, /\.js$/),
      ]
      const relative = files.map((file) => path.relative(PACKAGE_ROOT, file))
      expect(relative).toEqual(
        expect.arrayContaining([
          'src/setup.ts',
          'src/catalogue.ts',
          'src/local.ts',
          'src/docker.ts',
          'src/cli/setup.ts',
          ...MIGRATION_FILES.map((name) => `migrations/${name}`),
        ])
      )
      const hits = files
        .map((file) => ({
          file: path.relative(PACKAGE_ROOT, file),
          hits: scan(
            withoutComments(fs.readFileSync(file, 'utf8')),
            CODE_PATTERNS
          ),
        }))
        .filter((entry) => entry.hits.length > 0)
      expect(hits).toEqual([])
    })

    it('package.json has no script that drops, truncates, deletes, resets or removes a container', () => {
      const scripts = (
        JSON.parse(
          fs.readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8')
        ) as { scripts: Record<string, string> }
      ).scripts
      expect(Object.keys(scripts)).toEqual(
        expect.arrayContaining([
          'db:setup',
          'db:migrate',
          'db:check',
          'db:local',
          'test',
        ])
      )
      expect(SCRIPT_NAME.test('db:reset')).toBe(true)
      const bad = Object.entries(scripts)
        .map(([name, command]) => ({
          name,
          hits: [
            ...(SCRIPT_NAME.test(name) ? ['script name'] : []),
            ...scan(command, SCRIPT_PATTERNS),
          ],
        }))
        .filter((entry) => entry.hits.length > 0)
      expect(bad).toEqual([])
    })
  })

  it('leaves the shared database matching the closed list, with none of its chunk rows left', async () => {
    expect(await mainCatalogueDifferences()).toEqual([])
    await withConnection('writer', async (client) => {
      const { rows } = await client.query(
        `SELECT count(*)::int AS n FROM chunks WHERE document_id BETWEEN $1 AND $2`,
        [DOC, DOC + 999_999]
      )
      expect(rows).toEqual([{ n: 0 }])
    })
  })
})
