/**
 * The closed list of architecture.md section 3: the one definition of the expected state.
 * The setup script makes the server match the parts it owns; the catalogue check compares
 * the whole database against all of it. What is not listed here is not allowed.
 */
import { DATABASE_NAME, LOGINS, SCHEMA_NAME, type LoginName } from './constants'

export { DATABASE_NAME, LOGINS, SCHEMA_NAME }

/** Login attributes, the same for all three logins. */
export interface LoginAttributes {
  canLogin: boolean
  superuser: boolean
  createDb: boolean
  createRole: boolean
  replication: boolean
  bypassRls: boolean
  inherit: boolean
  connectionLimit: number
}

export const EXPECTED_LOGIN_ATTRIBUTES: LoginAttributes = {
  canLogin: true,
  superuser: false,
  createDb: false,
  createRole: false,
  replication: false,
  bypassRls: false,
  inherit: true,
  connectionLimit: -1,
}

/**
 * Per-login settings (ALTER ROLE … SET, for all databases). Nothing else may exist: no
 * setting per login-in-database, and no setting on our database itself.
 */
export const EXPECTED_LOGIN_SETTINGS: Record<
  LoginName,
  Readonly<Record<string, string>>
> = {
  [LOGINS.owner]: {},
  [LOGINS.writer]: {},
  [LOGINS.reader]: {
    statement_timeout: '10s',
    idle_in_transaction_session_timeout: '10s',
  },
}

export type DatabasePrivilege = 'CONNECT' | 'TEMPORARY' | 'CREATE'
export const ALL_DATABASE_PRIVILEGES: readonly DatabasePrivilege[] = [
  'CONNECT',
  'TEMPORARY',
  'CREATE',
]

/** Rights on the database. PUBLIC has none; nobody else besides the database's owner has any. */
export const EXPECTED_DATABASE_PRIVILEGES: Record<
  LoginName,
  readonly DatabasePrivilege[]
> = {
  [LOGINS.owner]: ['CONNECT'],
  [LOGINS.writer]: ['CONNECT', 'TEMPORARY'],
  [LOGINS.reader]: ['CONNECT'],
}

export type SchemaPrivilege = 'USAGE' | 'CREATE'
export const ALL_SCHEMA_PRIVILEGES: readonly SchemaPrivilege[] = [
  'USAGE',
  'CREATE',
]

/** The only non-system schema, its owner, and the rights on it. PUBLIC has none. */
export const EXPECTED_SCHEMA_OWNER = 'pg_database_owner'
export const EXPECTED_SCHEMA_PRIVILEGES: Record<
  LoginName,
  readonly SchemaPrivilege[]
> = {
  [LOGINS.owner]: ['USAGE', 'CREATE'],
  [LOGINS.writer]: ['USAGE'],
  [LOGINS.reader]: ['USAGE'],
}

export type TablePrivilege =
  | 'SELECT'
  | 'INSERT'
  | 'UPDATE'
  | 'DELETE'
  | 'TRUNCATE'
  | 'REFERENCES'
  | 'TRIGGER'
  | 'MAINTAIN'
export const ALL_TABLE_PRIVILEGES: readonly TablePrivilege[] = [
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'TRUNCATE',
  'REFERENCES',
  'TRIGGER',
  'MAINTAIN',
]
/** The privileges has_any_column_privilege knows. */
export const COLUMN_PRIVILEGES: readonly TablePrivilege[] = [
  'SELECT',
  'INSERT',
  'UPDATE',
  'REFERENCES',
]
export type SequencePrivilege = 'USAGE' | 'SELECT' | 'UPDATE'
export const ALL_SEQUENCE_PRIVILEGES: readonly SequencePrivilege[] = [
  'USAGE',
  'SELECT',
  'UPDATE',
]

export interface ExpectedRelation {
  name: string
  kind: 'table' | 'sequence'
  /** Rights of the reader and the writer. The owner login owns every relation on the list. */
  grants: Partial<Record<LoginName, readonly TablePrivilege[]>>
}

/**
 * Every relation (table, view, materialised view, foreign table, sequence) allowed in a
 * non-system schema. All are owned by the owner login. Only `chunks` and `query_log`
 * carry rights for anyone but the owner. No grant option, no column grants, nothing for PUBLIC.
 */
export const EXPECTED_RELATIONS: readonly ExpectedRelation[] = [
  {
    name: 'chunks',
    kind: 'table',
    grants: {
      [LOGINS.reader]: ['SELECT'],
      [LOGINS.writer]: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    },
  },
  { name: 'query_log', kind: 'table', grants: { [LOGINS.reader]: ['INSERT'] } },
  { name: 'knex_migrations', kind: 'table', grants: {} },
  { name: 'knex_migrations_lock', kind: 'table', grants: {} },
  { name: 'chunks_id_seq', kind: 'sequence', grants: {} },
  { name: 'query_log_id_seq', kind: 'sequence', grants: {} },
  { name: 'knex_migrations_id_seq', kind: 'sequence', grants: {} },
  { name: 'knex_migrations_lock_index_seq', kind: 'sequence', grants: {} },
]

/**
 * Default privileges in our database: exactly one entry. Functions the owner login creates
 * are not executable by PUBLIC; only the owner keeps EXECUTE.
 */
export interface ExpectedDefaultPrivilege {
  role: LoginName
  /** null: for all schemas. */
  schema: string | null
  /** pg_default_acl.defaclobjtype */
  objectType: 'r' | 'S' | 'f' | 'T' | 'n' | 'L'
  acl: readonly { grantee: string; privilege: string; grantable: boolean }[]
}

export const EXPECTED_DEFAULT_PRIVILEGES: readonly ExpectedDefaultPrivilege[] =
  [
    {
      role: LOGINS.owner,
      schema: null,
      objectType: 'f',
      acl: [{ grantee: LOGINS.owner, privilege: 'EXECUTE', grantable: false }],
    },
  ]

export const EXPECTED_EXTENSIONS: readonly string[] = ['plpgsql', 'vector']

export type PolicyCommand = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'ALL'

export interface PolicyDefinition {
  table: string
  name: string
  command: PolicyCommand
  permissive: boolean
  /** Role names; 'PUBLIC' when the policy names nobody. */
  roles: readonly string[]
  /** The expression as Postgres stores it (pg_get_expr), or null. */
  using: string | null
  withCheck: string | null
}

/**
 * The four rules of architecture.md sections 3 and 5, with the text Postgres stores for them.
 * The migration creates them from the same source text (migrations/*.js).
 */
export const EXPECTED_POLICIES: readonly PolicyDefinition[] = [
  {
    table: 'chunks',
    name: 'chunks_read',
    command: 'SELECT',
    permissive: true,
    roles: [LOGINS.reader],
    using:
      "(access_paths && COALESCE((NULLIF(current_setting('app.grants'::text, true), ''::text))::text[], '{}'::text[]))",
    withCheck: null,
  },
  {
    table: 'chunks',
    name: 'chunks_write',
    command: 'ALL',
    permissive: true,
    roles: [LOGINS.writer],
    using: 'true',
    withCheck: 'true',
  },
  {
    table: 'query_log',
    name: 'query_log_insert',
    command: 'INSERT',
    permissive: true,
    roles: [LOGINS.reader],
    using: null,
    withCheck: 'true',
  },
  {
    table: 'query_log',
    name: 'query_log_read',
    command: 'SELECT',
    permissive: true,
    roles: [LOGINS.owner],
    using: 'true',
    withCheck: null,
  },
]

/** Tables with row-level security enabled and forced. */
export const EXPECTED_RLS_TABLES: readonly string[] = ['chunks', 'query_log']

/** Vector search (architecture.md section 6, indexer.md section 5). */
export const EXPECTED_VECTOR = {
  table: 'chunks',
  column: 'embedding',
  type: 'vector(1536)',
  indexMethod: 'hnsw',
  operatorClass: 'vector_cosine_ops',
} as const

export const EXPECTED_ACCESS_PATHS_STATISTICS = {
  table: 'chunks',
  column: 'access_paths',
  target: 1000,
} as const

/**
 * Objects the owner login owns in our database (pg_shdepend deptype 'o'), described the way
 * the catalogue check describes them (schema-qualified). It owns nothing anywhere else.
 */
export const EXPECTED_OWNED_BY_OWNER: readonly string[] = [
  ...EXPECTED_RELATIONS.map(
    (relation) => `${relation.kind} ${SCHEMA_NAME}.${relation.name}`
  ),
  `default privileges for functions created by ${LOGINS.owner} in all schemas`,
]

/**
 * Explicit ACL entries naming one of the three logins (pg_shdepend deptype 'a').
 * `database` entries live in the shared catalogue; the rest in our database.
 */
export const EXPECTED_ACL_MENTIONS: readonly {
  login: LoginName
  object: string
}[] = [
  ...Object.keys(EXPECTED_DATABASE_PRIVILEGES).map((login) => ({
    login: login as LoginName,
    object: `database ${DATABASE_NAME}`,
  })),
  ...Object.keys(EXPECTED_SCHEMA_PRIVILEGES).map((login) => ({
    login: login as LoginName,
    object: `schema ${SCHEMA_NAME}`,
  })),
  ...EXPECTED_RELATIONS.flatMap((relation) =>
    Object.keys(relation.grants).map((login) => ({
      login: login as LoginName,
      object: `${relation.kind} ${SCHEMA_NAME}.${relation.name}`,
    }))
  ),
]

/** Policies naming one of the three logins (pg_shdepend deptype 'r'). */
export const EXPECTED_POLICY_MENTIONS: readonly {
  login: string
  object: string
}[] = EXPECTED_POLICIES.flatMap((policy) =>
  policy.roles.map((login) => ({
    login,
    object: `policy ${policy.name} on table ${SCHEMA_NAME}.${policy.table}`,
  }))
)
