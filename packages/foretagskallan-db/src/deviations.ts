/**
 * Read the server's state for the parts the setup script owns, and compare it with the closed
 * list. Each difference is a Deviation: a sentence for the catalogue check, and (for most) the
 * one statement the setup script issues to repair it. The setup script and the catalogue check
 * both call these functions, so there is one comparison, not two.
 */
import {
  EXPECTED_DATABASE_PRIVILEGES,
  EXPECTED_DEFAULT_PRIVILEGES,
  EXPECTED_EXTENSIONS,
  EXPECTED_LOGIN_ATTRIBUTES,
  EXPECTED_LOGIN_SETTINGS,
  EXPECTED_SCHEMA_OWNER,
  EXPECTED_SCHEMA_PRIVILEGES,
  type LoginAttributes,
} from './closedList'
import {
  DATABASE_NAME,
  LOGIN_NAMES,
  SCHEMA_NAME,
  type LoginName,
} from './constants'
import { ident, literal, queryRows, type Queryable } from './connection'

export type CheckArea =
  | 'connection'
  | 'logins'
  | 'settings'
  | 'parameters'
  | 'memberships'
  | 'ownership'
  | 'database'
  | 'schemas'
  | 'relations'
  | 'columns'
  | 'system-schemas'
  | 'rewrite-rules'
  | 'triggers'
  | 'acl-mentions'
  | 'functions'
  | 'default-privileges'
  | 'extensions'
  | 'rls'
  | 'policies'
  | 'policy-dependencies'
  | 'indexes'
  | 'vector'

export type DifferenceKind = 'unexpected' | 'missing' | 'wrong'

/** One difference between the database and the closed list. */
export interface Difference {
  area: CheckArea
  kind: DifferenceKind
  /** A readable sentence that names the role, the object and the right, starting with the kind. */
  message: string
}

/** How the setup script repairs a deviation. Never a DROP, never a password change. */
export type Repair =
  | {
      type: 'sql'
      sql: string
      change: string
      connection: 'maintenance' | 'database'
    }
  | { type: 'create-login'; login: LoginName; change: string }

export interface Deviation extends Difference {
  repair?: Repair
}

function deviation(
  area: CheckArea,
  kind: DifferenceKind,
  text: string,
  repair?: Repair
): Deviation {
  return {
    area,
    kind,
    message: `${kind}: ${text}`,
    ...(repair ? { repair } : {}),
  }
}

/** SQL for a grantee: the PUBLIC keyword or a quoted role name. */
function granteeSql(grantee: string): string {
  return grantee === 'PUBLIC' ? 'PUBLIC' : ident(grantee)
}

/** SQL that turns an aclitem[] into json [{grantee, grantor, privilege, grantable}]. */
export function aclJsonSql(aclExpression: string): string {
  return `(SELECT coalesce(json_agg(json_build_object(
      'grantee', CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE coalesce((SELECT rolname FROM pg_roles WHERE oid = x.grantee), '#' || x.grantee::text) END,
      'grantor', coalesce((SELECT rolname FROM pg_roles WHERE oid = x.grantor), '#' || x.grantor::text),
      'privilege', x.privilege_type,
      'grantable', x.is_grantable) ORDER BY x.grantee, x.privilege_type), '[]'::json)
    FROM aclexplode(${aclExpression}) x)`
}

export interface AclEntry {
  grantee: string
  grantor: string
  privilege: string
  grantable: boolean
}

export interface AclDifference {
  kind: 'unexpected' | 'missing'
  grantee: string
  privilege: string
  /** true: the right is expected, only its grant option is not. */
  grantOptionOnly: boolean
}

/**
 * Compare ACL entries with the expected rights per grantee. Entries of `ignoreGrantee` (the
 * object's owner, whose own rights are not on the list) are skipped. No grant option is expected.
 */
export function compareAcl(
  entries: readonly AclEntry[],
  expected: Readonly<Record<string, readonly string[]>>,
  ignoreGrantee: string | null
): AclDifference[] {
  const differences: AclDifference[] = []
  const actual = new Map<string, AclEntry>()
  for (const entry of entries) {
    if (entry.grantee === ignoreGrantee) continue
    actual.set(`${entry.grantee}\u0000${entry.privilege}`, entry)
    const wanted = expected[entry.grantee] ?? []
    if (!wanted.includes(entry.privilege)) {
      differences.push({
        kind: 'unexpected',
        grantee: entry.grantee,
        privilege: entry.privilege,
        grantOptionOnly: false,
      })
    } else if (entry.grantable) {
      differences.push({
        kind: 'unexpected',
        grantee: entry.grantee,
        privilege: entry.privilege,
        grantOptionOnly: true,
      })
    }
  }
  for (const [grantee, privileges] of Object.entries(expected)) {
    for (const privilege of privileges) {
      if (!actual.has(`${grantee}\u0000${privilege}`)) {
        differences.push({
          kind: 'missing',
          grantee,
          privilege,
          grantOptionOnly: false,
        })
      }
    }
  }
  return differences
}

// ---------------------------------------------------------------------------------------------
// Logins: existence and attributes

interface LoginRow {
  rolname: LoginName
  rolcanlogin: boolean
  rolsuper: boolean
  rolcreatedb: boolean
  rolcreaterole: boolean
  rolreplication: boolean
  rolbypassrls: boolean
  rolinherit: boolean
  rolconnlimit: number
  valid_until: string | null
}

const ATTRIBUTE_COLUMNS: Record<
  keyof LoginAttributes,
  { column: keyof LoginRow; on: string; off: string }
> = {
  canLogin: { column: 'rolcanlogin', on: 'LOGIN', off: 'NOLOGIN' },
  superuser: { column: 'rolsuper', on: 'SUPERUSER', off: 'NOSUPERUSER' },
  createDb: { column: 'rolcreatedb', on: 'CREATEDB', off: 'NOCREATEDB' },
  createRole: {
    column: 'rolcreaterole',
    on: 'CREATEROLE',
    off: 'NOCREATEROLE',
  },
  replication: {
    column: 'rolreplication',
    on: 'REPLICATION',
    off: 'NOREPLICATION',
  },
  bypassRls: { column: 'rolbypassrls', on: 'BYPASSRLS', off: 'NOBYPASSRLS' },
  inherit: { column: 'rolinherit', on: 'INHERIT', off: 'NOINHERIT' },
  connectionLimit: { column: 'rolconnlimit', on: '', off: '' },
}

/** The attribute clause of CREATE ROLE for a login, from the closed list. */
export function expectedAttributeClause(): string {
  const parts: string[] = []
  for (const [key, spec] of Object.entries(ATTRIBUTE_COLUMNS) as [
    keyof LoginAttributes,
    (typeof ATTRIBUTE_COLUMNS)[keyof LoginAttributes],
  ][]) {
    if (key === 'connectionLimit') {
      parts.push(
        `CONNECTION LIMIT ${EXPECTED_LOGIN_ATTRIBUTES.connectionLimit}`
      )
    } else {
      parts.push(EXPECTED_LOGIN_ATTRIBUTES[key] ? spec.on : spec.off)
    }
  }
  return parts.join(' ')
}

export async function readLogins(
  db: Queryable
): Promise<Map<LoginName, LoginRow>> {
  const rows = await queryRows<LoginRow>(
    db,
    `SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls,
            rolinherit, rolconnlimit,
            CASE WHEN rolvaliduntil IS NULL OR rolvaliduntil = 'infinity' THEN NULL ELSE rolvaliduntil::text END AS valid_until
       FROM pg_roles WHERE rolname = ANY($1::text[])`,
    [LOGIN_NAMES]
  )
  return new Map(rows.map((row) => [row.rolname, row]))
}

export async function diffLogins(db: Queryable): Promise<Deviation[]> {
  const logins = await readLogins(db)
  const result: Deviation[] = []
  for (const login of LOGIN_NAMES) {
    const row = logins.get(login)
    if (!row) {
      result.push(
        deviation('logins', 'missing', `login ${login} does not exist`, {
          type: 'create-login',
          login,
          change: `create login ${login} (${expectedAttributeClause()})`,
        })
      )
      continue
    }
    for (const [key, spec] of Object.entries(ATTRIBUTE_COLUMNS) as [
      keyof LoginAttributes,
      (typeof ATTRIBUTE_COLUMNS)[keyof LoginAttributes],
    ][]) {
      const actual = row[spec.column]
      const expected = EXPECTED_LOGIN_ATTRIBUTES[key]
      if (actual === expected) continue
      if (key === 'connectionLimit') {
        result.push(
          deviation(
            'logins',
            'wrong',
            `login ${login} has CONNECTION LIMIT ${actual}, the list says ${expected}`,
            {
              type: 'sql',
              connection: 'maintenance',
              sql: `ALTER ROLE ${ident(login)} CONNECTION LIMIT ${EXPECTED_LOGIN_ATTRIBUTES.connectionLimit}`,
              change: `login ${login}: set CONNECTION LIMIT ${EXPECTED_LOGIN_ATTRIBUTES.connectionLimit}`,
            }
          )
        )
      } else {
        const want = expected ? spec.on : spec.off
        const have = actual ? spec.on : spec.off
        result.push(
          deviation(
            'logins',
            'wrong',
            `login ${login} has ${have}, the list says ${want}`,
            {
              type: 'sql',
              connection: 'maintenance',
              sql: `ALTER ROLE ${ident(login)} ${want}`,
              change: `login ${login}: set ${want}`,
            }
          )
        )
      }
    }
    if (row.valid_until !== null) {
      result.push(
        deviation(
          'logins',
          'wrong',
          `login ${login} has VALID UNTIL ${row.valid_until}, the list says no expiry`,
          {
            type: 'sql',
            connection: 'maintenance',
            sql: `ALTER ROLE ${ident(login)} VALID UNTIL 'infinity'`,
            change: `login ${login}: set VALID UNTIL 'infinity'`,
          }
        )
      )
    }
  }
  return result
}

// ---------------------------------------------------------------------------------------------
// Settings: on the three logins (anywhere), on our database, and for ALL roles (server-wide)

interface SettingRow {
  database: string | null
  role: string | null
  setting: string
}

function splitSetting(setting: string): { name: string; value: string } {
  const at = setting.indexOf('=')
  return at < 0
    ? { name: setting, value: '' }
    : { name: setting.slice(0, at), value: setting.slice(at + 1) }
}

/** A setting name as SQL: each dotted part quoted. */
function settingNameSql(name: string): string {
  return name.split('.').map(ident).join('.')
}

export async function diffSettings(db: Queryable): Promise<Deviation[]> {
  const rows = await queryRows<SettingRow>(
    db,
    `SELECT d.datname AS database, r.rolname AS role, unnest(s.setconfig) AS setting
       FROM pg_db_role_setting s
       LEFT JOIN pg_database d ON d.oid = s.setdatabase
       LEFT JOIN pg_roles r ON r.oid = s.setrole
      WHERE r.rolname = ANY($1::text[]) OR (s.setrole = 0 AND d.datname = $2)
         OR (s.setrole = 0 AND s.setdatabase = 0)`,
    [LOGIN_NAMES, DATABASE_NAME]
  )
  const result: Deviation[] = []
  const global = new Map<string, Map<string, string>>()
  for (const row of rows) {
    const { name, value } = splitSetting(row.setting)
    if (row.role === null && row.database === null) {
      // ALTER ROLE ALL SET: a server-wide default for every role in every database, the three
      // logins included. Not repaired: whether to remove it is for a person to decide.
      result.push(
        deviation(
          'settings',
          'unexpected',
          `every role has setting ${name}=${value} in every database (ALTER ROLE ALL SET)`
        )
      )
    } else if (row.role === null) {
      result.push(
        deviation(
          'settings',
          'unexpected',
          `database ${row.database} has setting ${name}=${value}`,
          {
            type: 'sql',
            connection: 'maintenance',
            sql: `ALTER DATABASE ${ident(DATABASE_NAME)} RESET ${settingNameSql(name)}`,
            change: `database ${DATABASE_NAME}: reset setting ${name}`,
          }
        )
      )
    } else if (row.database !== null) {
      result.push(
        deviation(
          'settings',
          'unexpected',
          `login ${row.role} has setting ${name}=${value} in database ${row.database}`,
          {
            type: 'sql',
            connection: 'maintenance',
            sql: `ALTER ROLE ${ident(row.role)} IN DATABASE ${ident(row.database)} RESET ${settingNameSql(name)}`,
            change: `login ${row.role}: reset setting ${name} in database ${row.database}`,
          }
        )
      )
    } else {
      const map = global.get(row.role) ?? new Map<string, string>()
      map.set(name, value)
      global.set(row.role, map)
    }
  }
  for (const login of LOGIN_NAMES) {
    const actual = global.get(login) ?? new Map<string, string>()
    const expected = EXPECTED_LOGIN_SETTINGS[login]
    for (const [name, value] of Object.entries(expected)) {
      const have = actual.get(name)
      const repair: Repair = {
        type: 'sql',
        connection: 'maintenance',
        sql: `ALTER ROLE ${ident(login)} SET ${settingNameSql(name)} = ${literal(value)}`,
        change: `login ${login}: set ${name} = ${value}`,
      }
      if (have === undefined) {
        result.push(
          deviation(
            'settings',
            'missing',
            `login ${login} lacks setting ${name}=${value}`,
            repair
          )
        )
      } else if (have !== value) {
        result.push(
          deviation(
            'settings',
            'wrong',
            `login ${login} has setting ${name}=${have}, the list says ${value}`,
            repair
          )
        )
      }
    }
    for (const [name, value] of actual) {
      if (name in expected) continue
      result.push(
        deviation(
          'settings',
          'unexpected',
          `login ${login} has setting ${name}=${value}`,
          {
            type: 'sql',
            connection: 'maintenance',
            sql: `ALTER ROLE ${ident(login)} RESET ${settingNameSql(name)}`,
            change: `login ${login}: reset setting ${name}`,
          }
        )
      )
    }
  }
  return result
}

// ---------------------------------------------------------------------------------------------
// Memberships: none, in either direction, predefined roles included

interface MembershipRow {
  role: string
  member: string
  grantor: string
  admin_option: boolean
  /** true when the grantor is not a superuser (its grant depends on its own admin option). */
  grantor_is_superuser: boolean
}

export async function diffMemberships(db: Queryable): Promise<Deviation[]> {
  const rows = await queryRows<MembershipRow>(
    db,
    `SELECT r.rolname AS role, m.rolname AS member, g.rolname AS grantor, a.admin_option,
            g.rolsuper AS grantor_is_superuser
       FROM pg_auth_members a
       JOIN pg_roles r ON r.oid = a.roleid
       JOIN pg_roles m ON m.oid = a.member
       JOIN pg_roles g ON g.oid = a.grantor
      WHERE r.rolname = ANY($1::text[]) OR m.rolname = ANY($1::text[]) OR g.rolname = ANY($1::text[])
      ORDER BY g.rolsuper, r.rolname, m.rolname`,
    [LOGIN_NAMES]
  )
  // Grants made by a non-superuser depend on that grantor's own membership; revoke them first.
  return rows.map((row) =>
    deviation(
      'memberships',
      'unexpected',
      `${row.member} is a member of ${row.role}${row.admin_option ? ' WITH ADMIN OPTION' : ''} (granted by ${row.grantor})`,
      {
        type: 'sql',
        connection: 'maintenance',
        sql: `REVOKE ${ident(row.role)} FROM ${ident(row.member)} GRANTED BY ${ident(row.grantor)}`,
        change: `revoke membership of ${row.member} in ${row.role} (granted by ${row.grantor})`,
      }
    )
  )
}

// ---------------------------------------------------------------------------------------------
// The database: existence, owner, rights

interface DatabaseRow {
  owner: string
  owner_is_superuser: boolean
  acl: AclEntry[]
}

export async function readDatabase(db: Queryable): Promise<DatabaseRow | null> {
  const rows = await queryRows<DatabaseRow>(
    db,
    `SELECT o.rolname AS owner, o.rolsuper AS owner_is_superuser,
            ${aclJsonSql("coalesce(d.datacl, acldefault('d', d.datdba))")} AS acl
       FROM pg_database d JOIN pg_roles o ON o.oid = d.datdba
      WHERE d.datname = $1`,
    [DATABASE_NAME]
  )
  return rows[0] ?? null
}

export async function diffDatabase(
  db: Queryable,
  superuser: string | null
): Promise<Deviation[]> {
  const row = await readDatabase(db)
  if (!row) {
    return [
      deviation(
        'database',
        'missing',
        `database ${DATABASE_NAME} does not exist`,
        {
          type: 'sql',
          connection: 'maintenance',
          sql: `CREATE DATABASE ${ident(DATABASE_NAME)} TEMPLATE template0 ENCODING 'UTF8'`,
          change: `create database ${DATABASE_NAME}, owned by ${superuser ?? 'the connected superuser'}`,
        }
      ),
    ]
  }
  const result: Deviation[] = []
  const ownerIsLogin = (LOGIN_NAMES as readonly string[]).includes(row.owner)
  if (ownerIsLogin || !row.owner_is_superuser) {
    const why = ownerIsLogin ? 'one of the three logins' : 'not a superuser'
    result.push(
      deviation(
        'database',
        'wrong',
        `database ${DATABASE_NAME} is owned by ${row.owner}, which is ${why}`,
        superuser
          ? {
              type: 'sql',
              connection: 'maintenance',
              sql: `ALTER DATABASE ${ident(DATABASE_NAME)} OWNER TO ${ident(superuser)}`,
              change: `database ${DATABASE_NAME}: change owner from ${row.owner} to ${superuser}`,
            }
          : undefined
      )
    )
  }
  for (const difference of compareAcl(
    row.acl,
    EXPECTED_DATABASE_PRIVILEGES,
    row.owner
  )) {
    const on = `ON DATABASE ${ident(DATABASE_NAME)}`
    const target = `database ${DATABASE_NAME}`
    result.push(aclDeviation('database', difference, target, on, 'maintenance'))
  }
  return result
}

function aclDeviation(
  area: CheckArea,
  difference: AclDifference,
  target: string,
  onSql: string,
  connection: 'maintenance' | 'database'
): Deviation {
  const { grantee, privilege } = difference
  if (difference.kind === 'missing') {
    return deviation(
      area,
      'missing',
      `${grantee} lacks ${privilege} on ${target}`,
      {
        type: 'sql',
        connection,
        sql: `GRANT ${privilege} ${onSql} TO ${granteeSql(grantee)}`,
        change: `grant ${privilege} on ${target} to ${grantee}`,
      }
    )
  }
  if (difference.grantOptionOnly) {
    return deviation(
      area,
      'unexpected',
      `${grantee} has ${privilege} WITH GRANT OPTION on ${target}`,
      {
        type: 'sql',
        connection,
        sql: `REVOKE GRANT OPTION FOR ${privilege} ${onSql} FROM ${granteeSql(grantee)}`,
        change: `revoke grant option for ${privilege} on ${target} from ${grantee}`,
      }
    )
  }
  return deviation(
    area,
    'unexpected',
    `${grantee} has ${privilege} on ${target}`,
    {
      type: 'sql',
      connection,
      sql: `REVOKE ${privilege} ${onSql} FROM ${granteeSql(grantee)}`,
      change: `revoke ${privilege} on ${target} from ${grantee}`,
    }
  )
}

// ---------------------------------------------------------------------------------------------
// Inside our database: extensions, schemas, default privileges

/** SQL condition: the namespace alias `n` is not a system schema (pg_catalog, pg_toast, temp schemas, information_schema). */
export const NON_SYSTEM_SCHEMA_SQL = `(n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema')`

export async function diffExtensions(db: Queryable): Promise<Deviation[]> {
  const rows = await queryRows<{ extname: string }>(
    db,
    `SELECT extname FROM pg_extension ORDER BY extname`
  )
  const actual = new Set(rows.map((row) => row.extname))
  const result: Deviation[] = []
  for (const name of EXPECTED_EXTENSIONS) {
    if (!actual.has(name)) {
      result.push(
        deviation(
          'extensions',
          'missing',
          `extension ${name} is not installed in database ${DATABASE_NAME}`,
          {
            type: 'sql',
            connection: 'database',
            sql: `CREATE EXTENSION ${ident(name)} SCHEMA ${ident(SCHEMA_NAME)}`,
            change: `create extension ${name} in database ${DATABASE_NAME}`,
          }
        )
      )
    }
  }
  for (const name of actual) {
    if (!EXPECTED_EXTENSIONS.includes(name)) {
      result.push(
        deviation(
          'extensions',
          'unexpected',
          `extension ${name} is installed in database ${DATABASE_NAME}`
        )
      )
    }
  }
  return result
}

interface SchemaRow {
  name: string
  owner: string
  acl: AclEntry[]
}

export async function diffSchemas(db: Queryable): Promise<Deviation[]> {
  const rows = await queryRows<SchemaRow>(
    db,
    `SELECT n.nspname AS name, o.rolname AS owner,
            ${aclJsonSql("coalesce(n.nspacl, acldefault('n', n.nspowner))")} AS acl
       FROM pg_namespace n JOIN pg_roles o ON o.oid = n.nspowner
      WHERE ${NON_SYSTEM_SCHEMA_SQL}
      ORDER BY n.nspname`
  )
  const result: Deviation[] = []
  const expected: Record<string, readonly string[]> = EXPECTED_SCHEMA_PRIVILEGES
  let found = false
  for (const row of rows) {
    if (row.name !== SCHEMA_NAME) {
      result.push(
        deviation(
          'schemas',
          'unexpected',
          `schema ${row.name} exists (owned by ${row.owner})`
        )
      )
      continue
    }
    found = true
    if (row.owner !== EXPECTED_SCHEMA_OWNER) {
      result.push(
        deviation(
          'schemas',
          'wrong',
          `schema ${SCHEMA_NAME} is owned by ${row.owner}, the list says ${EXPECTED_SCHEMA_OWNER}`,
          {
            type: 'sql',
            connection: 'database',
            sql: `ALTER SCHEMA ${ident(SCHEMA_NAME)} OWNER TO ${ident(EXPECTED_SCHEMA_OWNER)}`,
            change: `schema ${SCHEMA_NAME}: change owner from ${row.owner} to ${EXPECTED_SCHEMA_OWNER}`,
          }
        )
      )
    }
    for (const difference of compareAcl(row.acl, expected, row.owner)) {
      result.push(
        aclDeviation(
          'schemas',
          difference,
          `schema ${SCHEMA_NAME}`,
          `ON SCHEMA ${ident(SCHEMA_NAME)}`,
          'database'
        )
      )
    }
  }
  if (!found) {
    result.push(
      deviation('schemas', 'missing', `schema ${SCHEMA_NAME} does not exist`)
    )
  }
  return result
}

const DEFAULT_ACL_OBJECTS: Record<
  string,
  { sql: string; label: string; acldefault: string }
> = {
  r: { sql: 'TABLES', label: 'tables', acldefault: 'r' },
  S: { sql: 'SEQUENCES', label: 'sequences', acldefault: 's' },
  f: { sql: 'FUNCTIONS', label: 'functions', acldefault: 'f' },
  T: { sql: 'TYPES', label: 'types', acldefault: 'T' },
  n: { sql: 'SCHEMAS', label: 'schemas', acldefault: 'n' },
  L: { sql: 'LARGE OBJECTS', label: 'large objects', acldefault: 'L' },
}

interface DefaultAclRow {
  role: string
  schema: string | null
  objtype: string
  actual: AclEntry[]
  builtin: AclEntry[]
}

export async function diffDefaultPrivileges(
  db: Queryable
): Promise<Deviation[]> {
  const expectedKeys = EXPECTED_DEFAULT_PRIVILEGES.map((entry) => ({
    role: entry.role,
    schema: entry.schema,
    objtype: entry.objectType,
  }))
  const acldefaultType = `CASE k.objtype WHEN 'S' THEN 's' ELSE k.objtype END::"char"`
  const rows = await queryRows<DefaultAclRow>(
    db,
    `WITH expected AS (
       SELECT e.role, e.schema, e.objtype FROM json_to_recordset($1::json) AS e(role text, schema text, objtype text)
     ), keys AS (
       SELECT da.defaclrole AS role_oid, da.defaclnamespace AS ns, da.defaclobjtype::text AS objtype, da.defaclacl AS acl, true AS has_row
         FROM pg_default_acl da
       UNION ALL
       SELECT r.oid, coalesce(n.oid, 0), e.objtype, NULL, false
         FROM expected e JOIN pg_roles r ON r.rolname = e.role LEFT JOIN pg_namespace n ON n.nspname = e.schema
        WHERE NOT EXISTS (SELECT 1 FROM pg_default_acl da
                           WHERE da.defaclrole = r.oid AND da.defaclnamespace = coalesce(n.oid, 0)
                             AND da.defaclobjtype::text = e.objtype)
     )
     SELECT r.rolname AS role, n.nspname AS schema, k.objtype,
            ${aclJsonSql(`CASE WHEN k.has_row THEN k.acl WHEN k.ns = 0 THEN acldefault(${acldefaultType}, k.role_oid) END`)} AS actual,
            ${aclJsonSql(`CASE WHEN k.ns = 0 THEN acldefault(${acldefaultType}, k.role_oid) END`)} AS builtin
       FROM keys k JOIN pg_roles r ON r.oid = k.role_oid LEFT JOIN pg_namespace n ON n.oid = k.ns
      ORDER BY r.rolname, n.nspname NULLS FIRST, k.objtype`,
    [JSON.stringify(expectedKeys)]
  )
  const result: Deviation[] = []
  for (const row of rows) {
    const spec = DEFAULT_ACL_OBJECTS[row.objtype]
    const label = spec?.label ?? `objects of type ${row.objtype}`
    const where =
      row.schema === null ? 'in all schemas' : `in schema ${row.schema}`
    const target = `default privileges for ${label} created by ${row.role} ${where}`
    const expectedEntry = EXPECTED_DEFAULT_PRIVILEGES.find(
      (entry) =>
        entry.role === row.role &&
        entry.schema === row.schema &&
        entry.objectType === row.objtype
    )
    // Target: the listed entry; otherwise the built-in default (all schemas) or nothing (one schema).
    const targetEntries = expectedEntry ? expectedEntry.acl : row.builtin
    const expected: Record<string, string[]> = {}
    for (const entry of targetEntries)
      (expected[entry.grantee] ??= []).push(entry.privilege)
    const prefix = `ALTER DEFAULT PRIVILEGES FOR ROLE ${ident(row.role)}${row.schema === null ? '' : ` IN SCHEMA ${ident(row.schema)}`}`
    for (const difference of compareAcl(row.actual, expected, null)) {
      const { grantee, privilege } = difference
      const objects = spec?.sql ?? row.objtype
      if (difference.kind === 'missing') {
        // Only an entry of the list is granted back. A row that is not on the list is never
        // loosened back to the built-in default: that stays a difference for a human.
        result.push(
          deviation(
            'default-privileges',
            'missing',
            `${target} lack ${privilege} for ${grantee}`,
            spec &&
              expectedEntry && {
                type: 'sql',
                connection: 'database',
                sql: `${prefix} GRANT ${privilege} ON ${objects} TO ${granteeSql(grantee)}`,
                change: `${target}: grant ${privilege} to ${grantee}`,
              }
          )
        )
      } else if (difference.grantOptionOnly) {
        result.push(
          deviation(
            'default-privileges',
            'unexpected',
            `${target} give ${privilege} WITH GRANT OPTION to ${grantee}`,
            spec && {
              type: 'sql',
              connection: 'database',
              sql: `${prefix} REVOKE GRANT OPTION FOR ${privilege} ON ${objects} FROM ${granteeSql(grantee)}`,
              change: `${target}: revoke grant option for ${privilege} from ${grantee}`,
            }
          )
        )
      } else {
        result.push(
          deviation(
            'default-privileges',
            'unexpected',
            `${target} give ${privilege} to ${grantee}`,
            spec && {
              type: 'sql',
              connection: 'database',
              sql: `${prefix} REVOKE ${privilege} ON ${objects} FROM ${granteeSql(grantee)}`,
              change: `${target}: revoke ${privilege} from ${grantee}`,
            }
          )
        )
      }
    }
  }
  return result
}
