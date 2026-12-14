/**
 * The catalogue check: collect the actual state from the database's catalogue, compare it with
 * the closed list (closedList.ts) and return every difference, in both directions.
 *
 * Every function here runs on a caller-supplied connection to our database, which may be
 * inside an open transaction (also a superuser's). Nothing here begins, commits or sets
 * anything, and nothing depends on current_user: the three logins are named explicitly.
 */
import {
  ALL_DATABASE_PRIVILEGES,
  ALL_SCHEMA_PRIVILEGES,
  ALL_SEQUENCE_PRIVILEGES,
  ALL_TABLE_PRIVILEGES,
  COLUMN_PRIVILEGES,
  EXPECTED_ACCESS_PATHS_STATISTICS,
  EXPECTED_ACL_MENTIONS,
  EXPECTED_DATABASE_PRIVILEGES,
  EXPECTED_OWNED_BY_OWNER,
  EXPECTED_POLICIES,
  EXPECTED_POLICY_MENTIONS,
  EXPECTED_RELATIONS,
  EXPECTED_RLS_TABLES,
  EXPECTED_SCHEMA_PRIVILEGES,
  EXPECTED_VECTOR,
  type PolicyCommand,
  type PolicyDefinition,
} from './closedList'
import {
  DATABASE_NAME,
  LOGIN_NAMES,
  LOGINS,
  SCHEMA_NAME,
  type LoginName,
} from './constants'
import { queryRows, type Queryable } from './connection'
import {
  aclJsonSql,
  compareAcl,
  diffDatabase,
  diffDefaultPrivileges,
  diffExtensions,
  diffLogins,
  diffMemberships,
  diffSchemas,
  diffSettings,
  NON_SYSTEM_SCHEMA_SQL,
  type AclEntry,
  type CheckArea,
  type Deviation,
  type Difference,
  type DifferenceKind,
} from './deviations'

export type { CheckArea, Difference, DifferenceKind } from './deviations'

function difference(
  area: CheckArea,
  kind: DifferenceKind,
  text: string
): Difference {
  return { area, kind, message: `${kind}: ${text}` }
}

function withoutRepair(deviations: Deviation[]): Difference[] {
  return deviations.map(({ area, kind, message }) => ({ area, kind, message }))
}

/** SQL: a readable label for pg_class.relkind of alias `c`. */
const RELKIND_LABEL_SQL = `CASE c.relkind WHEN 'r' THEN 'table' WHEN 'p' THEN 'partitioned table' WHEN 'v' THEN 'view'
  WHEN 'm' THEN 'materialized view' WHEN 'f' THEN 'foreign table' WHEN 'S' THEN 'sequence' WHEN 'i' THEN 'index'
  WHEN 'I' THEN 'partitioned index' WHEN 'c' THEN 'composite type' WHEN 't' THEN 'TOAST table' ELSE 'relation' END`

/** Relation kinds that can carry rights: table, partitioned table, view, materialised view, foreign table, sequence. */
const RELATION_KINDS_SQL = `('r','p','v','m','f','S')`

// ---------------------------------------------------------------------------------------------

/** The check must run connected to our database. */
export async function checkConnection(db: Queryable): Promise<Difference[]> {
  const [row] = await queryRows<{ db: string }>(
    db,
    `SELECT current_database() AS db`
  )
  return row.db === DATABASE_NAME
    ? []
    : [
        difference(
          'connection',
          'wrong',
          `the check is connected to database ${row.db}, not ${DATABASE_NAME}`
        ),
      ]
}

/** Login attributes of the three logins. */
export async function checkLogins(db: Queryable): Promise<Difference[]> {
  return withoutRepair(await diffLogins(db))
}

/** Settings: exactly the reader's two timeouts; none per login-in-database; none on the database; none for ALL roles. */
export async function checkSettings(db: Queryable): Promise<Difference[]> {
  return withoutRepair(await diffSettings(db))
}

/** Memberships involving the three logins, in either direction, predefined roles included: none. */
export async function checkMemberships(db: Queryable): Promise<Difference[]> {
  return withoutRepair(await diffMemberships(db))
}

interface SharedDependencyRow {
  login: string
  deptype: string
  database: string | null
  local: boolean
  description: string | null
  catalog: string
  objid: string
  /** true for a temporary relation (relpersistence 't') in the database the check is connected to. */
  temporary: boolean
}

/** Every pg_shdepend row naming one of the three logins, described (schema-qualified). */
export async function listSharedDependencies(
  db: Queryable
): Promise<SharedDependencyRow[]> {
  return queryRows<SharedDependencyRow>(
    db,
    `WITH me AS (SELECT oid FROM pg_database WHERE datname = current_database())
     SELECT r.rolname AS login, d.deptype::text AS deptype,
            CASE WHEN d.dbid = 0 THEN NULL ELSE coalesce(db.datname, '#' || d.dbid::text) END AS database,
            (d.dbid = 0 OR d.dbid = (SELECT oid FROM me)) AS local,
            CASE WHEN d.dbid = 0 OR d.dbid = (SELECT oid FROM me) THEN
              CASE d.classid
                WHEN 'pg_class'::regclass::oid THEN
                  (SELECT ${RELKIND_LABEL_SQL} || ' ' || n.nspname || '.' || c.relname
                          || CASE WHEN d.objsubid <> 0 THEN ' column ' || coalesce(
                               (SELECT a.attname::text FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum = d.objsubid),
                               '#' || d.objsubid::text) ELSE '' END
                     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.oid = d.objid)
                WHEN 'pg_namespace'::regclass::oid THEN
                  (SELECT 'schema ' || nspname FROM pg_namespace WHERE oid = d.objid)
                WHEN 'pg_database'::regclass::oid THEN
                  (SELECT 'database ' || datname FROM pg_database WHERE oid = d.objid)
                WHEN 'pg_policy'::regclass::oid THEN
                  (SELECT 'policy ' || p.polname || ' on table ' || n.nspname || '.' || c.relname
                     FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                    WHERE p.oid = d.objid)
                WHEN 'pg_default_acl'::regclass::oid THEN
                  (SELECT 'default privileges for '
                          || CASE da.defaclobjtype WHEN 'r' THEN 'tables' WHEN 'S' THEN 'sequences' WHEN 'f' THEN 'functions'
                               WHEN 'T' THEN 'types' WHEN 'n' THEN 'schemas' WHEN 'L' THEN 'large objects'
                               ELSE 'objects of type ' || da.defaclobjtype::text END
                          || ' created by ' || (SELECT rolname FROM pg_roles WHERE oid = da.defaclrole)
                          || CASE WHEN da.defaclnamespace = 0 THEN ' in all schemas'
                               ELSE ' in schema ' || (SELECT nspname FROM pg_namespace WHERE oid = da.defaclnamespace) END
                     FROM pg_default_acl da WHERE da.oid = d.objid)
                WHEN 'pg_proc'::regclass::oid THEN
                  (SELECT CASE p.prokind WHEN 'p' THEN 'procedure ' WHEN 'a' THEN 'aggregate ' ELSE 'function ' END
                          || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
                     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE p.oid = d.objid)
                ELSE pg_describe_object(d.classid, d.objid, d.objsubid)
              END
            END AS description,
            d.classid::regclass::text AS catalog, d.objid::text AS objid,
            (d.dbid = (SELECT oid FROM me) AND d.classid = 'pg_class'::regclass
             AND EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = d.objid AND c.relpersistence = 't')) AS temporary
       FROM pg_shdepend d
       JOIN pg_roles r ON r.oid = d.refobjid
       LEFT JOIN pg_database db ON db.oid = d.dbid
      WHERE d.refclassid = 'pg_authid'::regclass AND r.rolname = ANY($1::text[])
      ORDER BY r.rolname, d.deptype, d.dbid, description`,
    [LOGIN_NAMES]
  )
}

function placeOf(row: SharedDependencyRow): string {
  const what = row.description ?? `object ${row.objid} of ${row.catalog}`
  return row.database === null ? what : `${what} in database ${row.database}`
}

/**
 * The writer's temporary tables (and the sequences of their identity columns) in our database.
 * Creating them is the writer's listed right (the indexer's nightly comparison), so a session
 * that holds one while the check runs is not a difference. Only the writer, only in our
 * database, only temporary relations.
 */
function isWritersTemporaryRelation(row: SharedDependencyRow): boolean {
  return (
    row.login === LOGINS.writer &&
    row.database === DATABASE_NAME &&
    row.temporary
  )
}

/**
 * Ownership: the reader and the writer own nothing in any database (except the writer's
 * temporary tables in our database); the owner login owns exactly the listed objects in our
 * database and nothing elsewhere; the database is owned by a superuser that is not one of the
 * three (reported by checkDatabase).
 */
export async function checkOwnership(db: Queryable): Promise<Difference[]> {
  const rows = (await listSharedDependencies(db)).filter(
    (row) => row.deptype === 'o' && !isWritersTemporaryRelation(row)
  )
  const result: Difference[] = []
  const ownerOwns = new Set<string>()
  for (const row of rows) {
    const expected =
      row.login === LOGINS.owner &&
      row.database === DATABASE_NAME &&
      row.description !== null &&
      EXPECTED_OWNED_BY_OWNER.includes(row.description)
    if (expected) {
      ownerOwns.add(row.description as string)
    } else {
      result.push(
        difference(
          'ownership',
          'unexpected',
          `${row.login} owns ${placeOf(row)}`
        )
      )
    }
  }
  for (const object of EXPECTED_OWNED_BY_OWNER) {
    if (!ownerOwns.has(object)) {
      result.push(
        difference(
          'ownership',
          'missing',
          `${LOGINS.owner} does not own ${object} in database ${DATABASE_NAME}`
        )
      )
    }
  }
  return result
}

/**
 * Explicit ACL entries (deptype 'a') and policies (deptype 'r') naming one of the three,
 * anywhere, beyond the expected ones. Grants through PUBLIC do not appear here; the effective
 * checks see those. Any other kind of shared dependency is also reported.
 */
export async function checkAclMentions(db: Queryable): Promise<Difference[]> {
  const rows = (await listSharedDependencies(db)).filter(
    (row) => row.deptype !== 'o'
  )
  const expectedAcl = new Set(
    EXPECTED_ACL_MENTIONS.map(
      (m) =>
        `${m.login}\u0000${m.object.startsWith('database ') ? '' : DATABASE_NAME}\u0000${m.object}`
    )
  )
  const expectedPolicy = new Set(
    EXPECTED_POLICY_MENTIONS.map(
      (m) => `${m.login}\u0000${DATABASE_NAME}\u0000${m.object}`
    )
  )
  const result: Difference[] = []
  for (const row of rows) {
    const key = `${row.login}\u0000${row.database ?? ''}\u0000${row.description ?? ''}`
    if (row.deptype === 'a') {
      if (!expectedAcl.has(key)) {
        result.push(
          difference(
            'acl-mentions',
            'unexpected',
            `${row.login} is named in the rights of ${placeOf(row)}`
          )
        )
      }
    } else if (row.deptype === 'r') {
      if (!expectedPolicy.has(key)) {
        result.push(
          difference(
            'acl-mentions',
            'unexpected',
            `${row.login} is named by ${placeOf(row)}`
          )
        )
      }
    } else {
      result.push(
        difference(
          'acl-mentions',
          'unexpected',
          `${row.login} has a shared dependency of type '${row.deptype}' on ${placeOf(row)}`
        )
      )
    }
  }
  return result
}

/**
 * The database: owner, explicit rights (PUBLIC none; owner CONNECT; writer CONNECT, TEMPORARY;
 * reader CONNECT; nobody else besides the database's owner; no grant option), and the three
 * logins' effective rights on it (which also see PUBLIC and membership).
 */
export async function checkDatabase(db: Queryable): Promise<Difference[]> {
  const result = withoutRepair(await diffDatabase(db, null))
  const rows = await queryRows<{
    login: LoginName
    privilege: string
    has: boolean
  }>(
    db,
    `SELECT l.rolname AS login, p.privilege, has_database_privilege(l.oid, d.oid, p.privilege) AS has
       FROM pg_roles l CROSS JOIN pg_database d CROSS JOIN unnest($2::text[]) AS p(privilege)
      WHERE l.rolname = ANY($1::text[]) AND d.datname = $3`,
    [LOGIN_NAMES, ALL_DATABASE_PRIVILEGES, DATABASE_NAME]
  )
  for (const row of rows) {
    const expected = EXPECTED_DATABASE_PRIVILEGES[row.login].includes(
      row.privilege as never
    )
    if (row.has !== expected) {
      result.push(
        difference(
          'database',
          row.has ? 'unexpected' : 'missing',
          `${row.login} effectively ${row.has ? 'has' : 'lacks'} ${row.privilege} on database ${DATABASE_NAME}`
        )
      )
    }
  }
  return result
}

/**
 * Schemas: only `public` exists outside the system schemas; it is owned by pg_database_owner;
 * PUBLIC has nothing; owner USAGE + CREATE, writer USAGE, reader USAGE. Effective rights on
 * every non-system schema are checked as well.
 */
export async function checkSchemas(db: Queryable): Promise<Difference[]> {
  const result = withoutRepair(await diffSchemas(db))
  const rows = await queryRows<{
    login: LoginName
    schema: string
    privilege: string
    has: boolean
  }>(
    db,
    `SELECT l.rolname AS login, n.nspname AS schema, p.privilege, has_schema_privilege(l.oid, n.oid, p.privilege) AS has
       FROM pg_roles l CROSS JOIN pg_namespace n CROSS JOIN unnest($2::text[]) AS p(privilege)
      WHERE l.rolname = ANY($1::text[]) AND ${NON_SYSTEM_SCHEMA_SQL}`,
    [LOGIN_NAMES, ALL_SCHEMA_PRIVILEGES]
  )
  for (const row of rows) {
    const expected =
      row.schema === SCHEMA_NAME &&
      EXPECTED_SCHEMA_PRIVILEGES[row.login].includes(row.privilege as never)
    if (row.has !== expected) {
      result.push(
        difference(
          'schemas',
          row.has ? 'unexpected' : 'missing',
          `${row.login} effectively ${row.has ? 'has' : 'lacks'} ${row.privilege} on schema ${row.schema}`
        )
      )
    }
  }
  return result
}

interface RelationRow {
  oid: number
  schema: string
  name: string
  relkind: string
  label: string
  owner: string
  acl: AclEntry[]
  owner_default: AclEntry[]
}

/**
 * Relations (tables, views, materialised views, foreign tables, sequences) in non-system
 * schemas: exactly the listed ones, owned by the owner login, with exactly the listed rights
 * (raw ACL, no grant option, nothing for PUBLIC); and the effective rights of the reader and
 * the writer on every relation, which also see PUBLIC and membership, column rights included.
 */
export async function checkRelations(db: Queryable): Promise<Difference[]> {
  const relations = await queryRows<RelationRow>(
    db,
    `SELECT c.oid, n.nspname AS schema, c.relname AS name, c.relkind::text AS relkind, ${RELKIND_LABEL_SQL} AS label,
            o.rolname AS owner,
            ${aclJsonSql(`coalesce(c.relacl, acldefault(CASE WHEN c.relkind = 'S' THEN 's' ELSE 'r' END::"char", c.relowner))`)} AS acl,
            ${aclJsonSql(`acldefault(CASE WHEN c.relkind = 'S' THEN 's' ELSE 'r' END::"char", c.relowner)`)} AS owner_default
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_roles o ON o.oid = c.relowner
      WHERE ${NON_SYSTEM_SCHEMA_SQL} AND c.relkind IN ${RELATION_KINDS_SQL}
      ORDER BY n.nspname, c.relname`
  )
  const result: Difference[] = []
  const seen = new Set<string>()
  const expectedGrants = new Map<
    string,
    Partial<Record<LoginName, readonly string[]>>
  >()
  for (const relation of relations) {
    const target = `${relation.label} ${relation.schema}.${relation.name}`
    const listed = EXPECTED_RELATIONS.find(
      (r) =>
        relation.schema === SCHEMA_NAME &&
        r.name === relation.name &&
        (r.kind === 'table'
          ? relation.relkind === 'r'
          : relation.relkind === 'S')
    )
    if (!listed) {
      result.push(
        difference(
          'relations',
          'unexpected',
          `${target} exists (owned by ${relation.owner}); it is not on the list`
        )
      )
      for (const d of compareAcl(relation.acl, {}, relation.owner)) {
        result.push(
          difference(
            'relations',
            'unexpected',
            `${d.grantee} has ${d.privilege} on ${target}`
          )
        )
      }
      continue
    }
    seen.add(listed.name)
    expectedGrants.set(String(relation.oid), listed.grants)
    if (relation.owner !== LOGINS.owner) {
      result.push(
        difference(
          'relations',
          'wrong',
          `${target} is owned by ${relation.owner}, the list says ${LOGINS.owner}`
        )
      )
    }
    const expected: Record<string, readonly string[]> = { ...listed.grants }
    expected[relation.owner] = relation.owner_default
      .filter((entry) => entry.grantee === relation.owner)
      .map((entry) => entry.privilege)
    for (const d of compareAcl(relation.acl, expected, null)) {
      if (d.kind === 'missing') {
        result.push(
          difference(
            'relations',
            'missing',
            `${d.grantee} lacks ${d.privilege} on ${target}`
          )
        )
      } else if (d.grantOptionOnly) {
        result.push(
          difference(
            'relations',
            'unexpected',
            `${d.grantee} has ${d.privilege} WITH GRANT OPTION on ${target}`
          )
        )
      } else {
        result.push(
          difference(
            'relations',
            'unexpected',
            `${d.grantee} has ${d.privilege} on ${target}`
          )
        )
      }
    }
  }
  for (const listed of EXPECTED_RELATIONS) {
    if (!seen.has(listed.name)) {
      result.push(
        difference(
          'relations',
          'missing',
          `${listed.kind} ${SCHEMA_NAME}.${listed.name} does not exist`
        )
      )
    }
  }

  // Effective rights of the reader and the writer on every relation.
  const effective = await queryRows<{
    oid: number
    schema: string
    name: string
    label: string
    login: LoginName
    privilege: string
    on_columns: boolean
    has: boolean
  }>(
    db,
    `SELECT c.oid, n.nspname AS schema, c.relname AS name, ${RELKIND_LABEL_SQL} AS label, l.rolname AS login,
            p.privilege, p.on_columns,
            CASE WHEN c.relkind = 'S' THEN has_sequence_privilege(l.oid, c.oid, p.privilege)
                 WHEN p.on_columns THEN has_any_column_privilege(l.oid, c.oid, p.privilege)
                 ELSE has_table_privilege(l.oid, c.oid, p.privilege) END AS has
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       CROSS JOIN pg_roles l
       CROSS JOIN LATERAL (
         SELECT privilege, false AS on_columns FROM unnest($2::text[]) AS t(privilege) WHERE c.relkind <> 'S'
         UNION ALL SELECT privilege, true FROM unnest($3::text[]) AS t(privilege) WHERE c.relkind <> 'S'
         UNION ALL SELECT privilege, false FROM unnest($4::text[]) AS t(privilege) WHERE c.relkind = 'S'
       ) p
      WHERE ${NON_SYSTEM_SCHEMA_SQL} AND c.relkind IN ${RELATION_KINDS_SQL} AND l.rolname = ANY($1::text[])
      ORDER BY n.nspname, c.relname, l.rolname, p.on_columns, p.privilege`,
    [
      [LOGINS.reader, LOGINS.writer],
      ALL_TABLE_PRIVILEGES,
      COLUMN_PRIVILEGES,
      ALL_SEQUENCE_PRIVILEGES,
    ]
  )
  for (const row of effective) {
    const grants = expectedGrants.get(String(row.oid)) ?? {}
    const expected = (grants[row.login] ?? []).includes(row.privilege as never)
    if (row.has === expected) continue
    const target = `${row.label} ${row.schema}.${row.name}`
    const what = row.on_columns
      ? `${row.privilege} on some column of ${target}`
      : `${row.privilege} on ${target}`
    result.push(
      difference(
        'relations',
        row.has ? 'unexpected' : 'missing',
        `${row.login} effectively ${row.has ? 'has' : 'lacks'} ${what}`
      )
    )
  }
  return result
}

/** Column rights: none, for anyone, on any column of any relation in a non-system schema. */
export async function checkColumns(db: Queryable): Promise<Difference[]> {
  const rows = await queryRows<{
    target: string
    grantee: string
    privilege: string
  }>(
    db,
    `SELECT n.nspname || '.' || c.relname || '.' || a.attname AS target,
            CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE coalesce((SELECT rolname FROM pg_roles WHERE oid = x.grantee), '#' || x.grantee::text) END AS grantee,
            x.privilege_type AS privilege
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       CROSS JOIN LATERAL aclexplode(a.attacl) x
      WHERE a.attacl IS NOT NULL AND a.attnum > 0 AND ${NON_SYSTEM_SCHEMA_SQL}
      ORDER BY 1, 2, 3`
  )
  return rows.map((row) =>
    difference(
      'columns',
      'unexpected',
      `${row.grantee} has ${row.privilege} on column ${row.target} (column grant)`
    )
  )
}

/**
 * The first object id a server hands out after initdb (FirstNormalObjectId). Every object with
 * a lower id was made by initdb; every object made later, by anyone, has this id or a higher one.
 */
const FIRST_NORMAL_OBJECT_ID = 16384

/**
 * Functions.
 * - Outside extensions, in non-system schemas: none SECURITY DEFINER, none executable by PUBLIC.
 * - Anywhere, extension members and system schemas included: no SECURITY DEFINER function made
 *   after initdb (pgvector has none). A superuser could otherwise hide one that runs with its
 *   rights in pg_catalog, or make one a member of the vector extension.
 * Functions made after initdb in a system schema are not reported for that alone: a dropped and
 * re-created plpgsql gets new ids.
 */
export async function checkFunctions(db: Queryable): Promise<Difference[]> {
  const rows = await queryRows<{
    name: string
    owner: string
    extension: string | null
    /** In a non-system schema and not an extension member: both properties are checked. */
    in_scope: boolean
    security_definer: boolean
    public_execute: boolean
  }>(
    db,
    `SELECT n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS name,
            o.rolname AS owner, x.extension,
            (${NON_SYSTEM_SCHEMA_SQL} AND x.extension IS NULL) AS in_scope,
            p.prosecdef AS security_definer,
            EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                     WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_execute
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_roles o ON o.oid = p.proowner
       CROSS JOIN LATERAL (
         SELECT (SELECT coalesce(min(e.extname::text), '#' || min(dep.refobjid)::text)
                   FROM pg_depend dep LEFT JOIN pg_extension e ON e.oid = dep.refobjid
                  WHERE dep.classid = 'pg_proc'::regclass AND dep.objid = p.oid AND dep.deptype = 'e'
                 HAVING count(*) > 0) AS extension
       ) x
      WHERE ${NON_SYSTEM_SCHEMA_SQL} OR (p.prosecdef AND p.oid >= ${FIRST_NORMAL_OBJECT_ID})
      ORDER BY 1`
  )
  const result: Difference[] = []
  for (const row of rows) {
    if (row.security_definer) {
      const owner = `owned by ${row.owner}${row.extension === null ? '' : `, member of extension ${row.extension}`}`
      result.push(
        difference(
          'functions',
          'unexpected',
          `function ${row.name} (${owner}) runs with its owner's rights (SECURITY DEFINER)`
        )
      )
    }
    if (row.in_scope && row.public_execute) {
      result.push(
        difference(
          'functions',
          'unexpected',
          `PUBLIC has EXECUTE on function ${row.name} (owned by ${row.owner})`
        )
      )
    }
  }
  return result
}

/**
 * System schemas: no relation of any kind in pg_catalog or information_schema made after
 * initdb. Such a relation is outside every other area (they look only at non-system schemas),
 * yet a view there owned by a superuser and granted to PUBLIC shows every row of our tables.
 */
export async function checkSystemSchemas(db: Queryable): Promise<Difference[]> {
  const rows = await queryRows<{ target: string; owner: string }>(
    db,
    `SELECT ${RELKIND_LABEL_SQL} || ' ' || n.nspname || '.' || c.relname AS target, o.rolname AS owner
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_roles o ON o.oid = c.relowner
      WHERE c.oid >= ${FIRST_NORMAL_OBJECT_ID} AND n.nspname IN ('pg_catalog', 'information_schema')
      ORDER BY n.nspname, c.relname`
  )
  return rows.map((row) =>
    difference(
      'system-schemas',
      'unexpected',
      `${row.target} exists in a system schema (owned by ${row.owner}); it was not made by initdb`
    )
  )
}

const RULE_EVENTS: Record<string, string> = {
  '1': 'SELECT',
  '2': 'UPDATE',
  '3': 'INSERT',
  '4': 'DELETE',
}

/**
 * Rewrite rules (CREATE RULE) on relations in non-system schemas: none. A rule runs with the
 * table owner's rights: `ON INSERT TO query_log DO ALSO SELECT … FROM query_log` lets the
 * reader read the whole log, and `DO INSTEAD NOTHING` swallows writes. A view's own
 * `_RETURN` rule is reported too; views are not on the list either.
 */
export async function checkRewriteRules(db: Queryable): Promise<Difference[]> {
  const rows = await queryRows<{
    name: string
    target: string
    event: string
    instead: boolean
  }>(
    db,
    `SELECT r.rulename AS name, ${RELKIND_LABEL_SQL} || ' ' || n.nspname || '.' || c.relname AS target,
            r.ev_type::text AS event, r.is_instead AS instead
       FROM pg_rewrite r JOIN pg_class c ON c.oid = r.ev_class JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE ${NON_SYSTEM_SCHEMA_SQL}
      ORDER BY n.nspname, c.relname, r.rulename`
  )
  return rows.map((row) =>
    difference(
      'rewrite-rules',
      'unexpected',
      `rewrite rule ${row.name} on ${row.target} (ON ${RULE_EVENTS[row.event] ?? row.event} DO ${row.instead ? 'INSTEAD' : 'ALSO'})`
    )
  )
}

/**
 * Triggers on relations in non-system schemas, other than the ones Postgres makes itself for
 * constraints: none. A trigger can swallow a delete (BEFORE DELETE returning NULL) or change
 * rows, also with a built-in function that nobody owns.
 */
export async function checkTriggers(db: Queryable): Promise<Difference[]> {
  const rows = await queryRows<{ name: string; target: string; fn: string }>(
    db,
    `SELECT t.tgname AS name, ${RELKIND_LABEL_SQL} || ' ' || n.nspname || '.' || c.relname AS target,
            fn.nspname || '.' || f.proname || '()' AS fn
       FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_proc f ON f.oid = t.tgfoid JOIN pg_namespace fn ON fn.oid = f.pronamespace
      WHERE NOT t.tgisinternal AND ${NON_SYSTEM_SCHEMA_SQL}
      ORDER BY n.nspname, c.relname, t.tgname`
  )
  return rows.map((row) =>
    difference(
      'triggers',
      'unexpected',
      `trigger ${row.name} on ${row.target} runs function ${row.fn}`
    )
  )
}

/**
 * What the policies depend on: nothing but their own table and its columns. The stored text of
 * a rule cannot show which operator or function a name resolved to when the rule was made: a
 * rule re-created with the migration's exact text after a superuser made `public.&&` on text[]
 * reads the same and allows every row. Built-in objects leave no such row (they are pinned).
 */
export async function checkPolicyDependencies(
  db: Queryable
): Promise<Difference[]> {
  const rows = await queryRows<{ policy: string; object: string }>(
    db,
    `SELECT 'policy ' || p.polname || ' on table ' || n.nspname || '.' || c.relname AS policy,
            o.type || ' ' || o.identity AS object
       FROM pg_depend d
       JOIN pg_policy p ON d.classid = 'pg_policy'::regclass AND d.objid = p.oid
       JOIN pg_class c ON c.oid = p.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       CROSS JOIN LATERAL pg_identify_object(d.refclassid, d.refobjid, d.refobjsubid) o
      WHERE NOT (d.refclassid = 'pg_class'::regclass AND d.refobjid = p.polrelid)
      ORDER BY 1, 2`
  )
  return rows.map((row) =>
    difference(
      'policy-dependencies',
      'unexpected',
      `${row.policy} depends on ${row.object}`
    )
  )
}

/**
 * Rights on server parameters given to PUBLIC: none. (A grant naming one of the three logins
 * is reported by the acl-mentions area.) `GRANT SET ON PARAMETER log_statement TO PUBLIC`
 * would let the reader change what the server logs.
 */
export async function checkParameters(db: Queryable): Promise<Difference[]> {
  const rows = await queryRows<{
    parameter: string
    privilege: string
    grantable: boolean
  }>(
    db,
    `SELECT p.parname AS parameter, x.privilege_type AS privilege, x.is_grantable AS grantable
       FROM pg_parameter_acl p CROSS JOIN LATERAL aclexplode(p.paracl) x
      WHERE x.grantee = 0
      ORDER BY 1, 2`
  )
  return rows.map((row) =>
    difference(
      'parameters',
      'unexpected',
      `PUBLIC has ${row.privilege}${row.grantable ? ' WITH GRANT OPTION' : ''} on parameter ${row.parameter}`
    )
  )
}

/** Default privileges in our database: exactly the one listed entry. */
export async function checkDefaultPrivileges(
  db: Queryable
): Promise<Difference[]> {
  return withoutRepair(await diffDefaultPrivileges(db))
}

/** Extensions in our database: exactly plpgsql and vector. */
export async function checkExtensions(db: Queryable): Promise<Difference[]> {
  return withoutRepair(await diffExtensions(db))
}

const POLICY_COMMANDS: Record<string, PolicyCommand> = {
  r: 'SELECT',
  a: 'INSERT',
  w: 'UPDATE',
  d: 'DELETE',
  '*': 'ALL',
}

export interface Policy extends PolicyDefinition {
  schema: string
}

/** Every row-level security policy in the database, as stored. Roles 'PUBLIC' when it names nobody. */
export async function listPolicies(db: Queryable): Promise<Policy[]> {
  const rows = await queryRows<{
    schema: string
    table: string
    name: string
    cmd: string
    permissive: boolean
    roles: string[]
    using: string | null
    with_check: string | null
  }>(
    db,
    `SELECT n.nspname AS schema, c.relname AS table, p.polname AS name, p.polcmd::text AS cmd,
            p.polpermissive AS permissive,
            ARRAY(SELECT CASE WHEN r.oid = 0 THEN 'PUBLIC'
                              ELSE coalesce((SELECT rolname::text FROM pg_roles WHERE oid = r.oid), '#' || r.oid::text) END
                    FROM unnest(p.polroles) AS r(oid) ORDER BY 1)::text[] AS roles,
            pg_get_expr(p.polqual, p.polrelid) AS using,
            pg_get_expr(p.polwithcheck, p.polrelid) AS with_check
       FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      ORDER BY n.nspname, c.relname, p.polname`
  )
  return rows.map((row) => ({
    schema: row.schema,
    table: row.table,
    name: row.name,
    command: POLICY_COMMANDS[row.cmd] ?? (row.cmd as PolicyCommand),
    permissive: row.permissive,
    roles: row.roles,
    using: row.using,
    withCheck: row.with_check,
  }))
}

function describePolicy(policy: Policy | PolicyDefinition): string {
  const parts = [
    policy.command,
    policy.permissive ? 'permissive' : 'restrictive',
    `to ${policy.roles.join(', ')}`,
    `USING ${policy.using ?? '(none)'}`,
    `WITH CHECK ${policy.withCheck ?? '(none)'}`,
  ]
  return parts.join('; ')
}

/** The policies are exactly the four of the list: table, name, command, roles, USING and WITH CHECK text. */
export async function checkPolicies(db: Queryable): Promise<Difference[]> {
  const actual = await listPolicies(db)
  const result: Difference[] = []
  const matched = new Set<string>()
  for (const policy of actual) {
    const target = `policy ${policy.name} on table ${policy.schema}.${policy.table}`
    const expected = EXPECTED_POLICIES.find(
      (p) =>
        policy.schema === SCHEMA_NAME &&
        p.table === policy.table &&
        p.name === policy.name
    )
    if (!expected) {
      result.push(
        difference(
          'policies',
          'unexpected',
          `${target} exists (${describePolicy(policy)})`
        )
      )
      continue
    }
    matched.add(expected.name)
    const fields: [string, string, string][] = [
      ['command', policy.command, expected.command],
      [
        'kind',
        policy.permissive ? 'permissive' : 'restrictive',
        expected.permissive ? 'permissive' : 'restrictive',
      ],
      ['roles', policy.roles.join(', '), [...expected.roles].sort().join(', ')],
      ['USING', policy.using ?? '(none)', expected.using ?? '(none)'],
      [
        'WITH CHECK',
        policy.withCheck ?? '(none)',
        expected.withCheck ?? '(none)',
      ],
    ]
    for (const [field, have, want] of fields) {
      if (have !== want) {
        result.push(
          difference(
            'policies',
            'wrong',
            `${target} has ${field} ${have}, the list says ${want}`
          )
        )
      }
    }
  }
  for (const expected of EXPECTED_POLICIES) {
    if (!matched.has(expected.name)) {
      result.push(
        difference(
          'policies',
          'missing',
          `policy ${expected.name} on table ${SCHEMA_NAME}.${expected.table} does not exist (${describePolicy(expected)})`
        )
      )
    }
  }
  return result
}

export interface RlsException {
  schema: string
  name: string
  /** table, view, materialized view, foreign table, partitioned table or sequence */
  kind: string
  reasons: string[]
}

/**
 * Every relation the reader can read (any kind, any non-system schema, by effective privilege,
 * so also through PUBLIC, membership or a column grant) that is not an ordinary table with
 * row-level security enabled and forced and a SELECT (or ALL) policy that names the reader.
 * An empty list is the rule.
 */
export async function listReaderRlsExceptions(
  db: Queryable
): Promise<RlsException[]> {
  const rows = await queryRows<{
    schema: string
    name: string
    kind: string
    relkind: string
    enabled: boolean
    forced: boolean
    has_reader_policy: boolean
  }>(
    db,
    `SELECT n.nspname AS schema, c.relname AS name, ${RELKIND_LABEL_SQL} AS kind, c.relkind::text AS relkind,
            c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
            EXISTS (SELECT 1 FROM pg_policy p
                     WHERE p.polrelid = c.oid AND p.polcmd IN ('r', '*') AND l.oid = ANY(p.polroles)) AS has_reader_policy
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN pg_roles l
      WHERE l.rolname = $1 AND ${NON_SYSTEM_SCHEMA_SQL} AND c.relkind IN ${RELATION_KINDS_SQL}
        AND CASE WHEN c.relkind = 'S' THEN has_sequence_privilege(l.oid, c.oid, 'SELECT')
                 ELSE has_table_privilege(l.oid, c.oid, 'SELECT') OR has_any_column_privilege(l.oid, c.oid, 'SELECT') END
      ORDER BY n.nspname, c.relname`,
    [LOGINS.reader]
  )
  const exceptions: RlsException[] = []
  for (const row of rows) {
    const reasons: string[] = []
    if (row.relkind !== 'r')
      reasons.push(`it is a ${row.kind}, not an ordinary table`)
    if (!row.enabled) reasons.push('row-level security is not enabled')
    if (!row.forced) reasons.push('row-level security is not forced')
    if (!row.has_reader_policy)
      reasons.push(`no SELECT policy names ${LOGINS.reader}`)
    if (reasons.length > 0)
      exceptions.push({
        schema: row.schema,
        name: row.name,
        kind: row.kind,
        reasons,
      })
  }
  return exceptions
}

/** Row-level security: the reader-readable rule above, and RLS enabled and forced on the listed tables. */
export async function checkRls(db: Queryable): Promise<Difference[]> {
  const result = (await listReaderRlsExceptions(db)).map((e) =>
    difference(
      'rls',
      'unexpected',
      `${LOGINS.reader} can read ${e.kind} ${e.schema}.${e.name}, but ${e.reasons.join(', ')}`
    )
  )
  const rows = await queryRows<{
    name: string
    enabled: boolean
    forced: boolean
  }>(
    db,
    `SELECT c.relname AS name, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relkind = 'r' AND c.relname = ANY($2::text[])`,
    [SCHEMA_NAME, EXPECTED_RLS_TABLES]
  )
  for (const row of rows) {
    if (!row.enabled)
      result.push(
        difference(
          'rls',
          'missing',
          `row-level security is not enabled on table ${SCHEMA_NAME}.${row.name}`
        )
      )
    if (!row.forced)
      result.push(
        difference(
          'rls',
          'missing',
          `row-level security is not forced on table ${SCHEMA_NAME}.${row.name}`
        )
      )
  }
  return result
}

/**
 * Every index on a table in our schema is valid, ready and live (pg_index.indisvalid,
 * indisready, indislive; indcheckxmin is ignored). Knex's own tables are included. One line per
 * index that is not, listing only the flags that are false.
 */
export async function checkIndexes(db: Queryable): Promise<Difference[]> {
  const rows = await queryRows<{
    index: string
    table: string
    valid: boolean
    ready: boolean
    live: boolean
  }>(
    db,
    `SELECT ic.relname AS index, t.relname AS table,
            i.indisvalid AS valid, i.indisready AS ready, i.indislive AS live
       FROM pg_index i
       JOIN pg_class ic ON ic.oid = i.indexrelid
       JOIN pg_class t ON t.oid = i.indrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = $1 AND NOT (i.indisvalid AND i.indisready AND i.indislive)
      ORDER BY t.relname, ic.relname`,
    [SCHEMA_NAME]
  )
  return rows.map((row) => {
    const state = [
      row.valid ? null : 'not valid',
      row.ready ? null : 'not ready',
      row.live ? null : 'not live',
    ].filter((flag) => flag !== null)
    return difference(
      'indexes',
      'wrong',
      `index ${SCHEMA_NAME}.${row.index} on ${SCHEMA_NAME}.${row.table} is not usable: ${state.join(', ')}`
    )
  })
}

/**
 * The embedding column is vector(1536); it has exactly one usable index, and that index is the
 * good one: HNSW with vector_cosine_ops on the column itself, with no expression and no
 * condition (a partial index is not the good one). Every other index with the column as a key
 * column is reported once. The statistics target on access_paths is 1000.
 */
export async function checkVector(db: Queryable): Promise<Difference[]> {
  const result: Difference[] = []
  const columns = await queryRows<{
    name: string
    type: string
    stattarget: number | null
  }>(
    db,
    `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attstattarget AS stattarget
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relname = $2 AND a.attname = ANY($3::text[]) AND NOT a.attisdropped`,
    [
      SCHEMA_NAME,
      EXPECTED_VECTOR.table,
      [EXPECTED_VECTOR.column, EXPECTED_ACCESS_PATHS_STATISTICS.column],
    ]
  )
  const embedding = columns.find((c) => c.name === EXPECTED_VECTOR.column)
  const column = `column ${SCHEMA_NAME}.${EXPECTED_VECTOR.table}.${EXPECTED_VECTOR.column}`
  if (!embedding) {
    result.push(difference('vector', 'missing', `${column} does not exist`))
  } else if (embedding.type !== EXPECTED_VECTOR.type) {
    result.push(
      difference(
        'vector',
        'wrong',
        `${column} has type ${embedding.type}, the list says ${EXPECTED_VECTOR.type}`
      )
    )
  }
  const accessPaths = columns.find(
    (c) => c.name === EXPECTED_ACCESS_PATHS_STATISTICS.column
  )
  const statsColumn = `column ${SCHEMA_NAME}.${EXPECTED_ACCESS_PATHS_STATISTICS.table}.${EXPECTED_ACCESS_PATHS_STATISTICS.column}`
  if (!accessPaths) {
    result.push(
      difference('vector', 'missing', `${statsColumn} does not exist`)
    )
  } else if (
    accessPaths.stattarget !== EXPECTED_ACCESS_PATHS_STATISTICS.target
  ) {
    result.push(
      difference(
        'vector',
        'wrong',
        `${statsColumn} has statistics target ${accessPaths.stattarget ?? 'default'}, the list says ${EXPECTED_ACCESS_PATHS_STATISTICS.target}`
      )
    )
  }
  // One row per index that has the column as a key column (its first such key column), with
  // what decides whether it is the good index. Indexes that read the column only through an
  // expression or a condition are not looked for here (architecture.md Q33).
  const indexes = await queryRows<{
    index: string
    method: string
    opclass: string
    usable: boolean
    plain: boolean
    partial: boolean
  }>(
    db,
    `SELECT ic.relname AS index, am.amname AS method, opc.opcname AS opclass,
            (i.indisvalid AND i.indisready AND i.indislive) AS usable,
            (i.indnkeyatts = 1 AND i.indexprs IS NULL AND i.indpred IS NULL) AS plain,
            (i.indpred IS NOT NULL) AS partial
       FROM pg_index i
       JOIN pg_class ic ON ic.oid = i.indexrelid
       JOIN pg_am am ON am.oid = ic.relam
       JOIN pg_class t ON t.oid = i.indrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       JOIN pg_attribute a ON a.attrelid = t.oid AND a.attname = $3
       CROSS JOIN LATERAL (
              SELECT k.opclass
                FROM unnest(i.indkey::int2[], i.indclass::oid[]) WITH ORDINALITY AS k(attnum, opclass, position)
               WHERE k.attnum = a.attnum AND k.position <= i.indnkeyatts
               ORDER BY k.position
               LIMIT 1) AS key
       JOIN pg_opclass opc ON opc.oid = key.opclass
      WHERE n.nspname = $1 AND t.relname = $2
      ORDER BY 1`,
    [SCHEMA_NAME, EXPECTED_VECTOR.table, EXPECTED_VECTOR.column]
  )
  // An index that is not valid, ready and live is reported by the indexes area alone.
  const usable = indexes.filter((i) => i.usable)
  const good = usable.find(
    (i) =>
      i.method === EXPECTED_VECTOR.indexMethod &&
      i.opclass === EXPECTED_VECTOR.operatorClass &&
      i.plain
  )
  if (!good) {
    result.push(
      difference(
        'vector',
        'missing',
        `${column} has no ${EXPECTED_VECTOR.indexMethod} index with ${EXPECTED_VECTOR.operatorClass}`
      )
    )
  }
  for (const index of usable) {
    if (index !== good) {
      result.push(
        difference(
          'vector',
          'unexpected',
          `${column} has another index ${index.index} (${index.method}, ${index.opclass}${index.partial ? ', partial' : ''})`
        )
      )
    }
  }
  return result
}

/** The check areas in the order they run and are reported. */
export const CATALOGUE_CHECKS: readonly {
  area: CheckArea
  run: (db: Queryable) => Promise<Difference[]>
}[] = [
  { area: 'connection', run: checkConnection },
  { area: 'logins', run: checkLogins },
  { area: 'settings', run: checkSettings },
  { area: 'parameters', run: checkParameters },
  { area: 'memberships', run: checkMemberships },
  { area: 'ownership', run: checkOwnership },
  { area: 'database', run: checkDatabase },
  { area: 'schemas', run: checkSchemas },
  { area: 'relations', run: checkRelations },
  { area: 'columns', run: checkColumns },
  { area: 'system-schemas', run: checkSystemSchemas },
  { area: 'rewrite-rules', run: checkRewriteRules },
  { area: 'triggers', run: checkTriggers },
  { area: 'acl-mentions', run: checkAclMentions },
  { area: 'functions', run: checkFunctions },
  { area: 'default-privileges', run: checkDefaultPrivileges },
  { area: 'extensions', run: checkExtensions },
  { area: 'rls', run: checkRls },
  { area: 'policies', run: checkPolicies },
  { area: 'policy-dependencies', run: checkPolicyDependencies },
  { area: 'indexes', run: checkIndexes },
  { area: 'vector', run: checkVector },
]

/**
 * Run the whole catalogue check on the given connection (to our database; any login that can
 * read the catalogue, e.g. the owner, or a superuser inside a transaction it will roll back).
 * Returns every difference; an empty list means the database matches the closed list.
 */
export async function runCatalogueCheck(db: Queryable): Promise<Difference[]> {
  const result: Difference[] = []
  for (const check of CATALOGUE_CHECKS) {
    result.push(...(await check.run(db)))
  }
  return result
}
