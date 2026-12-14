# foretagskallan-db

The database package for Företagskällan's RAG system. RAG means the API searches indexed archive pages and the language model answers from them. This package holds four things for the new Postgres database, and nothing else:

- the **setup script**, which only a superuser can run;
- the **knex migrations**, which create the tables, indexes, rules and table rights. There are two tables: `chunks` (a chunk is one piece of page text with its vector, the search's unit) and the usage log `query_log` (one row per question);
- the **catalogue check**, which reads the database's own catalogue and fails on anything outside the closed list of rights;
- the **access-rule tests**, which prove the rules against a real Postgres.

The package gives other packages **commands, not code**. Nothing imports it. `foretagskallan-api` and `foretagskallan-indexer` build their test databases by running its commands from the checkout.

The decisions behind it are in the docs repo `foretagskallan-rag`: `docs/architecture.md` section 3 (database, logins, the closed list, the rules), section 5 (`query_log`) and section 10 (tests and CI). The work is specified in `specs/01-database-package.md`. Where this README and `architecture.md` disagree, `architecture.md` wins.

There is no reset command, no seed script, no Docker image for this package, and no rollback.

## Contents

- [Requirements](#requirements)
- [The local database](#the-local-database)
- [The tests](#the-tests)
- [The commands](#the-commands)
- [A test database for another package](#a-test-database-for-another-package)
- [Pinned versions](#pinned-versions)
- [For the cluster step](#for-the-cluster-step)
- [Rotating a password](#rotating-a-password)
- [The logins, the rules and the closed list](#the-logins-the-rules-and-the-closed-list)
- [Migrations](#migrations)
- [What the catalogue check covers](#what-the-catalogue-check-covers)

## Requirements

- **Node 24**, from `.nvmrc` (`nvm use` in this directory).
- **pnpm 10.17.0** (`npm install -g pnpm@10.17.0`, as the CI jobs do).
- **Docker**, with a running daemon. The local build and the tests start containers with the `docker` CLI.

Install once, in this directory:

```sh
pnpm install
```

`pnpm run format` formats the code with prettier (`.prettierrc`); `pnpm run lint` and `pnpm run typecheck` are what CI runs besides the tests.

## The local database

```sh
pnpm run db:local
```

This builds an empty, correct database on your laptop. It:

1. starts a container named `foretagskallan-db-local` from the [pinned image](#pinned-versions), with the label `foretagskallan-db.role=local`, published only on `127.0.0.1:5434` (the reading room's local Postgres uses 5433);
2. generates random passwords for the superuser and the three logins, and keeps them in the container's environment (and, at the end, in `.env.local`);
3. runs the setup script, "migrate to latest" and the catalogue check against it;
4. on success, writes `.env.local` in this directory.

It takes **no arguments and no connection settings**. It builds only in its own container, so it cannot be pointed at another database. Any argument makes it stop with exit code 2.

**Running it again is safe.** It reuses the container (and starts it if it is stopped), the setup script prints `setup: no change`, and new migrations are applied. Run it again after you pull a new migration. It refuses a container with that name that lacks the label, runs another image, or is published on another address. It never removes a container, a volume or any data.

**`.env.local`** holds the eight `FORETAGSKALLAN_DB_*` variables for the local container, passwords included, with file mode 0600. The repo's `.gitignore` ignores it (`.env*`); never commit it. Nothing reads it automatically. It is there so you can run the [commands](#the-commands) by hand, or copy one login's values into another package's local settings: the API takes only the reader's, the indexer only the writer's. To load it into your shell:

```sh
set -a; . ./.env.local; set +a
```

**There is no reset command.** To start over, remove the container yourself and build again:

```sh
docker rm -f -v foretagskallan-db-local
pnpm run db:local
```

Example output of a second run:

```text
local: reusing running container foretagskallan-db-local (098dd1c630bf)
setup: no change
migrate: already at latest
catalogue check: OK
local: wrote …/packages/foretagskallan-db/.env.local (mode 0600) with the FORETAGSKALLAN_DB_* variables for 127.0.0.1:5434
```

## The tests

```sh
pnpm run test
```

The tests run only against a database that the test run built itself. They take **no connection string**, as an argument or from the environment.

- Before any test, the run starts its own throwaway containers from the pinned image: a name of the form `foretagskallan-db-test-<random>`, the label `foretagskallan-db.role=test`, a port on `127.0.0.1` that Docker picks, and the data on tmpfs (in memory). It builds the main one with the setup script and the migrations.
- It also starts a **decoy** database, which logs every connection. It then points `DATABASE_URL`, `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` and all eight `FORETAGSKALLAN_DB_*` variables at the decoy. Code that falls back to the environment instead of its explicit settings would hit the decoy. After the tests, the run fails if the decoy received a TCP connection or has a `foretagskallan*` login or database. Proof 18 (`tests/proof-18-own-database-only.test.ts`) shows that this detector works: on a second, control decoy, a node-pg client with no settings, given only `PG*` variables, is seen.
- After the tests, it removes exactly the containers it started, by id. It never touches `foretagskallan-db-local` or any other container.
- **Start it through pnpm** (`pnpm run test`). The harness's `runCli` helper runs the commands the way another package would, through pnpm, and finds pnpm from the environment that `pnpm run` sets. Started any other way, it stops with an error.
- The test files run one at a time, because they share one database. The first run pulls the image.

The CI job `.github/workflows/foretagskallan-db.yaml` runs `pnpm install --frozen-lockfile`, `pnpm run lint`, `pnpm run typecheck` and `pnpm run test` on every pull request to `main` that touches this package or the workflow. It uses the runner's Docker and passes no database settings. It is not a required check.

## The commands

Four commands run from environment variables alone. The first three build and check the database. Run them **in this order**:

1. `pnpm run db:setup`: the setup script, as a superuser.
2. `pnpm run db:migrate`: "migrate to latest", as the owner login.
3. `pnpm run db:check`: the catalogue check, read-only, as the owner login.

The fourth is a repair, run only when `db:migrate` says so:

4. `pnpm run db:unlock`: frees knex's migration lock, as the owner login. See [When migrate cannot take knex's lock](#when-migrate-cannot-take-knexs-lock).

### Variables

The login names (`foretagskallan_owner`, `foretagskallan_writer`, `foretagskallan_reader`) and the database name (`foretagskallan`) are fixed in the code. They are not settings.

| Variable | `db:setup` | `db:migrate`, `db:check`, `db:unlock` | What it is |
|---|---|---|---|
| `FORETAGSKALLAN_DB_HOST` | required | required | The Postgres server's host name or address. |
| `FORETAGSKALLAN_DB_PORT` | required | required | Its port, 1–65535. |
| `FORETAGSKALLAN_DB_SUPERUSER` | required | not read | The superuser login that runs the setup. |
| `FORETAGSKALLAN_DB_SUPERUSER_PASSWORD` | required | not read | Its password. |
| `FORETAGSKALLAN_DB_SUPERUSER_DATABASE` | optional, default `postgres` | not read | The database the setup connects to first, before `foretagskallan` exists. |
| `FORETAGSKALLAN_DB_OWNER_PASSWORD` | required | required | The password of `foretagskallan_owner`. |
| `FORETAGSKALLAN_DB_WRITER_PASSWORD` | required | not read | The password of `foretagskallan_writer`. |
| `FORETAGSKALLAN_DB_READER_PASSWORD` | required | not read | The password of `foretagskallan_reader`. |

- `db:setup` needs all three login passwords on **every** run, also when the logins exist. It uses a password to create a login that is missing, and compares it with the stored password of a login that exists. It never changes a stored password. See [The password check](#the-password-check).
- An empty value counts as missing. Every password must be printable ASCII (space to `~`).
- All variables are checked before anything connects. A missing or bad one stops the command with one line per problem, and nothing is created.
- The commands never read `DATABASE_URL` or any `PG*` variable.

### What they print, and exit codes

Normal output goes to stdout. On failure, the reason goes to stderr.

| Command | Prints | Exit code |
|---|---|---|
| `db:setup` | One `change: …` line per change it makes, then `setup: no change` or `setup: N change(s)`. On a password mismatch, then also one `password mismatch: …` line per login on stderr, and a last line saying what to do. | 0 when done. 1 on a missing or bad variable, a connection that is not a superuser, a password mismatch, or any failure. |
| `db:migrate` | `applied: <file>` per migration it runs, then `migrate: N migration(s) applied` or `migrate: already at latest`. | 0 when done. 1 on any failure, among them a lock wait of more than 2 seconds and a lock it cannot take. |
| `db:check` | One `difference: …` line per difference, then `catalogue check: OK` or `catalogue check: N difference(s)`. | 0 when the database matches the list. 1 when it differs, or on any failure. |
| `db:unlock` | `unlock: freed knex's migration lock` or `unlock: knex's migration lock was not set`. | 0 when done. 1 when it refuses (an `unlock refused: …` line on stderr), or on any failure. |

`db:local` exits 0 when done, 1 on a failure, and 2 when given an argument.

A failure prints its reason on stderr, never a stack trace. Except for a bad variable, a password mismatch and a refusal of `db:unlock`, that is one line starting with the command's name, then `failed:`. The names are `setup`, `migrate`, `catalogue check`, `unlock` and `local build`. Two failures are common to them:

- **It cannot reach the server.** `db:setup`, `db:migrate`, `db:check` and `db:unlock` print nothing on stdout then. The line names the host and port from the variables, and in brackets the reason node-pg gave, if any:

  ```text
  migrate failed: could not connect to the server at 127.0.0.1:1 (connect ECONNREFUSED 127.0.0.1:1)
  migrate failed: could not connect to the server at localhost:1 (ECONNREFUSED)
  ```

  An unreachable host gives up after 10 seconds, with the reason `timeout expired`.
- **The server refuses the owner's password** (SQLSTATE 28P01), in `db:migrate`, `db:check`, `db:unlock` or `db:local`. Postgres gives the same answer for a wrong password and for a login that does not exist, so the line names both:

  ```text
  migrate failed: the server refused the password of foretagskallan_owner (28P01): either FORETAGSKALLAN_DB_OWNER_PASSWORD is wrong, or the login does not exist on this server because db:setup has not run there
  ```

When a migration fails, `db:migrate` names it, then gives the error's own message. For a migration that runs `SELECT 1/0`:

```text
migrate failed: migration 20261212000000_probe_throws.js failed: SELECT 1/0 - division by zero
```

A lock wait of more than 2 seconds and a lock it cannot take have lines of their own (see [The 2-second lock limit](#the-2-second-lock-limit) and [When migrate cannot take knex's lock](#when-migrate-cannot-take-knexs-lock)).

A setup run on a bare server, shortened:

```text
change: create login foretagskallan_owner (LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT CONNECTION LIMIT -1)
…
change: login foretagskallan_reader: set statement_timeout = 10s
change: create database foretagskallan, owned by postgres
change: revoke CONNECT on database foretagskallan from PUBLIC
…
change: default privileges for functions created by foretagskallan_owner in all schemas: revoke EXECUTE from PUBLIC
setup: 19 change(s)
```

### From outside the package

The commands work from any directory with `pnpm --dir`:

```sh
pnpm --silent --dir path/to/packages/foretagskallan-db run db:setup
pnpm --silent --dir path/to/packages/foretagskallan-db run db:migrate
pnpm --silent --dir path/to/packages/foretagskallan-db run db:check
```

They run TypeScript with `tsx` from this package's `node_modules`, so run `pnpm --dir path/to/packages/foretagskallan-db install --frozen-lockfile` first.

## A test database for another package

`foretagskallan-api` and `foretagskallan-indexer` build their own test database like this. They import nothing from this package.

1. Install this package's dependencies.
2. Start your own container from the **pinned image** (copy the reference from [Pinned versions](#pinned-versions)).
3. Wait until the server accepts TCP connections. `db:setup` connects once and does not retry. Stop with an error if the container stops, or is not ready within 120 seconds.
4. Run `db:setup`, `db:migrate` and `db:check` in order, with the variables set.

```sh
set -eu
DB_PACKAGE=path/to/packages/foretagskallan-db
IMAGE='pgvector/pgvector:0.8.7-pg17@sha256:b513c48566e4777cd3370451400000c78eda6a08131d68f4c31d4a76f27bd8fd'
CONTAINER=${CONTAINER:-my-test-db}
PORT=${PORT:-55439}

pnpm --dir "$DB_PACKAGE" install --frozen-lockfile

export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
docker run --detach --name "$CONTAINER" --publish "127.0.0.1:$PORT:5432" --env POSTGRES_PASSWORD "$IMAGE"

# The image first runs a socket-only server to initialise; a TCP check waits for the real one.
# Stop with an error if the container exits, or is not ready within 120 seconds.
deadline=$(( $(date +%s) + 120 ))
until docker exec "$CONTAINER" pg_isready --quiet -h 127.0.0.1 -U postgres 2>/dev/null; do
  if [ "$(docker inspect --format '{{.State.Running}}' "$CONTAINER" 2>/dev/null)" != true ]; then
    echo "container $CONTAINER stopped during start-up; its last log lines:" >&2
    docker logs --tail 20 "$CONTAINER" >&2
    exit 1
  fi
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "container $CONTAINER was not ready within 120 seconds" >&2
    exit 1
  fi
  sleep 1
done

export FORETAGSKALLAN_DB_HOST=127.0.0.1
export FORETAGSKALLAN_DB_PORT="$PORT"
export FORETAGSKALLAN_DB_SUPERUSER=postgres
export FORETAGSKALLAN_DB_SUPERUSER_PASSWORD="$POSTGRES_PASSWORD"
export FORETAGSKALLAN_DB_OWNER_PASSWORD="$(openssl rand -hex 24)"
export FORETAGSKALLAN_DB_WRITER_PASSWORD="$(openssl rand -hex 24)"
export FORETAGSKALLAN_DB_READER_PASSWORD="$(openssl rand -hex 24)"

pnpm --silent --dir "$DB_PACKAGE" run db:setup
pnpm --silent --dir "$DB_PACKAGE" run db:migrate
pnpm --silent --dir "$DB_PACKAGE" run db:check
```

`--env POSTGRES_PASSWORD` with no value passes the value from your environment, so the password is not on the command line. Your tests then connect as `foretagskallan_reader` or `foretagskallan_writer` with those passwords, to the database `foretagskallan`. `CONTAINER` and `PORT` default to `my-test-db` and `55439`; set them to run several at once. If the container stops during start-up (for example when `POSTGRES_PASSWORD` is not passed), the wait prints its last log lines and exits 1 within a second or two. Remove the container yourself when done (`docker rm -f -v "$CONTAINER"`).

## Pinned versions

| What | Value |
|---|---|
| Image | `pgvector/pgvector:0.8.7-pg17@sha256:b513c48566e4777cd3370451400000c78eda6a08131d68f4c31d4a76f27bd8fd` |
| PostgreSQL | 17.12 |
| pgvector | 0.8.7 |

The image is pinned by digest (the `sha256:` part), so every pull gets the same bytes. The local build, the tests and CI all use it. It is set in `src/constants.ts`. No command prints it, so when it changes, change this README in the same pull request.

**The cluster must run PostgreSQL 17, the same major version, with pgvector 0.8 or later.** Nothing in this package checks the server's version or the extension's version. Whoever sets up the server must make sure of it.

## For the cluster step

Nothing exists in the cluster yet (`architecture.md` Q6). This section is what that step needs from this package.

### Two steps, two logins

1. **The setup script is run by hand, by a superuser. The deploy never runs it.** It needs the superuser password, which nothing automatic should hold. Run it once to build the database, and again whenever you want the logins put back in line with the list.
2. **The deploy step runs only `db:migrate` and then `db:check`, as `foretagskallan_owner`, once per deploy, as one Kubernetes Job.** It needs only `FORETAGSKALLAN_DB_HOST`, `FORETAGSKALLAN_DB_PORT` and `FORETAGSKALLAN_DB_OWNER_PASSWORD`. A non-zero exit from either command fails the deploy. The check runs read-only: the session starts with `default_transaction_read_only=on`, and the check runs in one read-only transaction that is rolled back. The deploy may overlap the indexer's nightly job: the writer's temporary tables are not reported as a difference.

**Neither the API nor the indexer ever holds the owner password.** `foretagskallan-api` gets only the reader's password, the indexer only the writer's. This package cannot enforce that; the cluster setup must.

### Migrate runs once per deploy, as one Job

`db:migrate` runs **once per deploy, as one Kubernetes Job**, and `db:check` after it. Never at pod start, and never once per replica. The reading room's search service runs `knex migrate:latest` at the start of every pod; do not copy that.

knex's own lock is the only guard against two runs at once, and the second run fails rather than waits (see [When migrate cannot take knex's lock](#when-migrate-cannot-take-knexs-lock)). On a fresh database it is weaker still: knex creates its tables outside any transaction, so two first runs at once can fail with a duplicate key, or leave two rows in the lock table.

### The 2-second lock limit

"Migrate to latest" waits **at most 2 seconds for any one lock**. The limit is `lock_timeout = 2s`, a startup setting of the migrate connection only (`db:migrate`, and the migrate step of `db:local`). It is never set on a login, so no other connection gets it.

It keeps searches working during a deploy. A migration that needs an exclusive lock on `chunks` (`ADD COLUMN`, `ALTER COLUMN TYPE`, `DROP INDEX`, `CREATE POLICY`, `ALTER POLICY`) waits behind an open indexer transaction, and every search queued behind the migration would otherwise fail at the reader's 10 seconds. The limit applies to each wait, so a migration that waits twice can hold searches up for twice as long.

When a wait runs out, `db:migrate` exits 1 and names the migration:

```text
migrate failed: migration <file> waited more than 2 seconds for a lock and was stopped; rerun the deploy once the blocking transaction has ended
```

knex's lock is left free. While every migration is transactional (all are today), nothing of the run is applied. A person reruns the deploy once the blocking transaction has ended, for example after the indexer's nightly job. There is no retry inside `db:migrate`.

**A future migration that builds, drops or rebuilds an index concurrently** (`CREATE INDEX CONCURRENTLY`, `DROP INDEX CONCURRENTLY`, `REINDEX … CONCURRENTLY`) cannot run in a transaction, and may need to wait longer. None exists. When one is written, it **ships alone, in its own deploy, and lifts the limit itself**. How it does that is designed and tested when it is written (`architecture.md` Q34). Until then, such a migration that waits more than 2 seconds fails, and leaves an index that `db:check` reports as not usable (see [Index states and their repair](#index-states-and-their-repair)).

### When migrate cannot take knex's lock

knex keeps its migration lock in the table `knex_migrations_lock`: one row, with an `is_locked` flag. When `db:migrate` cannot take the lock, it exits 1 with one of three lines. It picks the line by reading the lock table after its own run was rolled back.

| Line | What it means | What to do |
|---|---|---|
| `migrate failed: another migrate run is in progress, or a killed run's session is still open; rerun when it has ended` | One row, flag not set: another session holds the row and has not committed. | Wait until that run or session has ended, then rerun the deploy. |
| `migrate failed: knex's migration lock is set. If no migrate run is live, free it with db:unlock` | One row, flag set: by a live run of a migration outside a transaction, or by a killed one. | Make sure no migrate run is live, run `db:unlock`, then rerun the deploy. |
| `migrate failed: knex's lock table holds N rows; repair it by hand (see the README)` | The table does not hold exactly one row. | [Repair it by hand](#repairing-the-lock-table-by-hand). |

While every migration is transactional, knex takes the lock, runs the migrations and frees the lock in one transaction, so a killed run never leaves the flag set. Only a run that includes a `transaction: false` migration can.

**`db:unlock`** sets the flag back. It runs as `foretagskallan_owner`, with the same variables as `db:migrate`, and runs only `UPDATE knex_migrations_lock SET is_locked = 0 WHERE is_locked <> 0`. It never deletes a row. It refuses, changes nothing and exits 1 in two cases:

- **Another session of `foretagskallan_owner` is connected to `foretagskallan`**, which may be a live migrate run. It names each session:

  ```text
  unlock refused: other sessions of foretagskallan_owner are connected to foretagskallan; rerun when they have ended
    pid <pid>, application <name>, started <time>
  ```

- **The lock table does not hold exactly one row, or does not exist:**

  ```text
  unlock refused: knex's lock table holds N rows; repair it by hand (see the README)
  unlock refused: knex's lock table does not exist
  ```

Otherwise it exits 0 and prints `unlock: freed knex's migration lock`, or `unlock: knex's migration lock was not set` when there was nothing to free.

#### Repairing the lock table by hand

A person does this, connected as `foretagskallan_owner` to `foretagskallan`, while no migrate run is live. When the table holds more than one row, keep one and clear its flag:

```sql
DELETE FROM knex_migrations_lock WHERE ctid <> (SELECT min(ctid) FROM knex_migrations_lock);
UPDATE knex_migrations_lock SET is_locked = 0;
```

When the table is empty:

```sql
INSERT INTO knex_migrations_lock (is_locked) VALUES (0);
```

An empty table does not stop a deploy: `db:migrate` inserts a row itself before it takes the lock (knex 3.3.0, `table-creator.js`). It only makes `db:unlock` refuse.

### What the setup script does on every run

It reads the server's state, compares it with the closed list, and makes them match:

- It creates what is missing: the three logins, the database `foretagskallan` (owned by the superuser it connects as), and the `vector` extension.
- It makes the logins match the list: attributes, settings, memberships (in either direction) and rights on the database. It also puts back the database's owner and the rights on the schema `public`, and the default privileges.
- **It makes the logins match in both directions**, so it also undoes a deliberate lock-out: a login set to `NOLOGIN`, given a `VALID UNTIL` date or a connection limit gets `LOGIN`, no expiry and no limit back on the next run. To lock a login out for a while, do not run the setup script until you want it back, or change the list.
- It **prints each change** as a `change: …` line. A second run prints `setup: no change`.
- It **never deletes anything**: no `DROP`, no data removed. It does take away what is not on the list: it revokes rights, memberships and settings, also from `PUBLIC` and other roles on our database and schema. A change made by hand is undone by the next run.
- It **never changes the password of an existing login.** A password is set once, when the login is created. On every run, setup compares each login's stored password with its variable, and fails on a mismatch: see [The password check](#the-password-check).
- It stops before connecting if a variable is missing, and stops if the connected login is not a superuser.
- A few differences it does not repair, such as an extra extension, an extra schema, or a setting for every role on the server (`ALTER ROLE ALL SET …`, which is server-wide). It still exits 0 then; `db:check` reports them, and a person decides.
- Two states it cannot converge from. It stops with exit code 1 and a `setup failed: …` line, and a superuser must clear them by hand:
  - a third role holds a right on the database `WITH GRANT OPTION` and has granted it onward (`could not revoke … : dependent privileges exist`). Revoke it with `CASCADE` from that role, then run the setup again;
  - `plpgsql` was dropped from the database (`extension "plpgsql" must be installed in schema "pg_catalog"`). Run `CREATE EXTENSION plpgsql` in `foretagskallan`, then run the setup again.

It does not touch the server's other databases. A login can still connect to the server's `postgres` database. Whether to remove that is part of Q6.

### The password check

Last, after every other repair, setup compares the stored password of each of the three logins with the password in its variables. It reads the stored verifier from `pg_authid` and compares it in its own process. Neither the password nor the verifier is sent in any SQL text, so neither can reach the server log. Setup **never changes a stored password**.

These count as a mismatch:

- a different password;
- no stored password;
- a stored password that is not a SCRAM-SHA-256 verifier, md5 included. Setup stores SCRAM, so anything else means someone stored the password again;
- a SCRAM-SHA-256 verifier with more than 100,000 iterations. Whoever stores a password chooses the count, and hashing a very high one can take minutes, so setup reports it without hashing. PostgreSQL's default is 4,096.

On a mismatch, setup still makes every other repair and prints its usual `change:` lines and count on stdout. Then it prints on stderr one line per mismatched login and one line saying what to do, and exits 1:

```text
setup: no change
password mismatch: foretagskallan_reader: the stored password is different from FORETAGSKALLAN_DB_READER_PASSWORD
setup: no password was changed; rotate each password named above by hand (see "Rotating a password" in the package README)
```

The other reasons read `no password is stored`, `the stored password is not SCRAM-SHA-256` and `the stored verifier has N iterations, above the cap of 100000`.

**What to do:** rotate each named login's password by hand, as in [Rotating a password](#rotating-a-password), so that the stored password and the secret match again. If the secret given to setup was only stale or mistyped, correcting it and running setup again is enough.

**The deploy cannot see passwords.** Only a superuser can read stored passwords, so only setup can make this check; the deploy step runs as the owner. Every login can change its own password, remove it or store it as md5, and nothing reports that until setup runs again. Between setup runs, the earlier signal of a mismatch is failed logins in the API (or the indexer): SQLSTATE 28P01, `password authentication failed for user "foretagskallan_reader"`.

### Passwords

- **Printable ASCII only** (space to `~`), and not empty. The commands refuse anything else before they connect.
- **From the environment only**: Kubernetes secrets in the cluster. Never from a file in git. The package has no built-in password.
- The setup script creates each login with a SCRAM-SHA-256 verifier (a salted hash of the password) that it computes itself, never with the clear password, so the clear password is in no SQL text. The statement runs in a transaction of its own that first turns off, for that transaction only, every setting that would write the statement to the log: `log_statement`, `log_min_error_statement`, `log_min_duration_statement`, `log_min_duration_sample`, `debug_print_parse`, `debug_print_rewritten` and `debug_print_plan`. Before that transaction starts it sets `log_transaction_sample_rate` to 0 for the session (sampling is decided when a transaction starts), and resets it afterwards. Proof 16 shows that neither the password nor the verifier reaches the log, whether the statement succeeds or fails, on a server that logs every statement and on one that also samples durations and transactions and prints parse trees. Other ways to capture SQL (an extension such as `pg_stat_statements` or `auto_explain`, a proxy in front of the server) are not covered.

### Connections are made without TLS

Every connection the package opens has TLS turned off (`ssl: false` in `src/connection.ts`), and the commands do not read `PGSSLMODE`. That is fine for a local container. **It is a limit the cluster step must decide on**: either the database is reached only inside the cluster's network, or `src/connection.ts` is changed to use TLS before the commands run against it.

### Every connection must be direct, with no pooler

Every login, the owner, the writer and the reader, connects straight to the PostgreSQL server, with no connection pooler (such as PgBouncer) in between. The 2-second lock limit is a startup setting of the migrate connection, and a pooler may not pass startup settings on. The same goes for the read-only start of `db:check`'s session.

## Rotating a password

The setup script will not do it: it never changes the password of a login that exists. If only the secret changes, the stored password stays as it was, and the next setup run fails with a [password mismatch](#the-password-check) for that login.

Rotation is a manual step for a superuser:

1. Choose a new password: printable ASCII, generated, for example with `openssl rand -hex 24`.
2. Connect with `psql` as a superuser. First turn off, for this session only, every setting that writes statements to the server log:

   ```sql
   SET log_statement = 'none';
   SET log_min_error_statement = 'panic';
   SET log_min_duration_statement = -1;
   SET log_min_duration_sample = -1;
   SET log_transaction_sample_rate = 0;
   SET debug_print_parse = off;
   SET debug_print_rewritten = off;
   SET debug_print_plan = off;
   ```

   Then, in the same session, run `\password foretagskallan_reader` (or the login you are rotating). psql asks for the password twice, computes the SCRAM verifier itself and sends only the verifier, in an `ALTER USER … PASSWORD 'SCRAM-SHA-256$…'` statement.
   - **Without the `SET` lines, that statement and its verifier reach the server log** whenever `log_statement` is `ddl` or `all`. A verifier is not the password, but it lets someone test password guesses offline.
   - With them, neither the verifier nor the clear password reaches the log, whether the statement succeeds or fails. Checked on 2026-12-10 on the pinned image, with the server at `log_statement` `ddl` and `all` and `log_min_duration_statement = 0`.
   - These are the settings the setup script turns off for its own password statements.
   - Do not use `ALTER ROLE … PASSWORD '…'` with the clear password: a failed statement, or a server that logs statements, writes it to the log.
3. Update the Kubernetes secret that holds the password, including the copy the setup script reads.
4. Restart what uses it: the API for the reader, the indexer for the writer, the deploy step for the owner. Connections that are already open keep working until they close.

Between steps 2 and 3, a setup run fails with a password mismatch for that login. After step 3 it exits 0 again, which confirms that the stored password and the secret match.

On a laptop, do not rotate passwords on `foretagskallan-db-local`: `db:local` reads them from the container's environment, so its next run stops at setup with a password mismatch and writes no `.env.local`. Start over instead.

## The logins, the rules and the closed list

### Who may do what

| Login | May | Used by |
|---|---|---|
| `foretagskallan_owner` | Owns the tables, indexes and rules, and runs the migrations. Reads `query_log`. Not a superuser, and does not own the database, so it cannot drop it. | Only the migration step |
| `foretagskallan_writer` | Reads, inserts, updates and deletes chunks. May create temporary tables. No `TRUNCATE`, nothing on `query_log`, no timeouts. | The indexer |
| `foretagskallan_reader` | Reads chunks, always filtered by the read rule. Inserts into `query_log`, and nothing else there. No temporary tables. A `statement_timeout` and an `idle_in_transaction_session_timeout` of 10 seconds, set on the login. | `foretagskallan-api` |

All three are not superusers, have no `BYPASSRLS` (the right to skip row-level security), cannot create databases or logins, and are members of no other role. `CONNECT` on the database is taken from `PUBLIC` and given back to the three by name. A function the owner creates cannot be run by `PUBLIC`.

**The reader's two timeouts are defaults set on the login.** Every new session starts with them, but a session can change them with `SET statement_timeout = …`. They protect against mistakes (a query that runs away, a transaction left open), not against code that runs SQL it was given.

**A login can also store settings on itself**, and PostgreSQL cannot prevent it. The reader can run `ALTER ROLE foretagskallan_reader SET statement_timeout = 0`, and every new session then starts with no timeout. `db:check` reports such a stored value, for example `difference: wrong: login foretagskallan_reader has setting statement_timeout=0, the list says 10s`, and the next `db:setup` puts it back. So the API does not rely on the login's settings: it sets the reader's timeouts itself on its own connections. That is built by the `rag` mode's spec, not in this package.

**The reader can create large objects.** By Postgres default every login can: `lo_create`, `lo_creat` and `lo_from_bytea` are executable by `PUBLIC`. Revoking `EXECUTE` on them from `PUBLIC` would stop it, but that is an accepted risk (decided 2026-12-11). So setup does not revoke it, and the check does not look at those rights. The API has no reason to create one. If it ever does, `db:check` fails with `unexpected: foretagskallan_reader owns large object … in database foretagskallan` until a superuser removes it with `lo_unlink`.

### The four rules

Row-level security (RLS) means the database itself hides rows: a query gets only the rows a rule allows. RLS is on and forced on both tables, and there are exactly four rules. Each names its login.

| Rule | Table | For | Login | Allows |
|---|---|---|---|---|
| `chunks_read` | `chunks` | `SELECT` | reader | Rows whose `access_paths` share a value with the request's grants in the setting `app.grants`. No grants, a missing or an empty setting match nothing. |
| `chunks_write` | `chunks` | `ALL` | writer | Every row. |
| `query_log_insert` | `query_log` | `INSERT` | reader | Any insert. `INSERT … RETURNING` fails, because the reader cannot read. |
| `query_log_read` | `query_log` | `SELECT` | owner | Every row. |

A path is a document's place in the archive at one of four levels: deponent (`D`), arkivbildare (`D>A`), series (`D>A>S`) and volym (`D>A>S>V`). Each chunk carries its document's path at every level, and a student's grants are paths of the same form, for example `Ericsson>Telefonaktiebolaget LM Ericsson (Huvudförteckning)`.

### Changing anything

**What is not on the list is not allowed.** The list is `src/closedList.ts`, and it must match `architecture.md` section 3.

A new table, view, function, right or rule is added to `src/closedList.ts` in the same pull request as the migration that creates it. Until it is, the catalogue check fails, as a test and as `db:check`. For example:

- a new table goes in `EXPECTED_RELATIONS`, together with the sequence of its identity column (`<table>_<column>_seq`);
- a table the reader can read also needs RLS on and forced, a read rule for the reader, an entry in `EXPECTED_RLS_TABLES`, and its rule in `EXPECTED_POLICIES`;
- a new rule goes in `EXPECTED_POLICIES`, with the text Postgres stores for it;
- a new function that the owner owns goes in `EXPECTED_OWNED_BY_OWNER` (until then the check reports `foretagskallan_owner owns function …`). A view, a trigger, a rewrite rule (`CREATE RULE`) or a function that runs with its owner's rights has no place in the list yet; adding one means extending the list and the check first.

Any new right, rule, table, view or function is a decision for the dev team, not a fix to get the check green.

## Migrations

- Plain CommonJS knex migrations in `migrations/`, with the rules and rights as raw SQL. They run as `foretagskallan_owner`, which is not a superuser. No migration needs one.
- Run them with `pnpm run db:migrate` ("migrate to latest"). There is no other migration command.
- **Down migrations refuse.** Each one throws `not reversible: write a new migration`. There is no rollback command.
- **A migration is never edited once it has run in the cluster.** Undoing a change is a new forward migration, reviewed in a pull request.
- Nothing in the package deletes data. A forward migration could still drop a table; review is the guard, and the backup (Q6) is the recovery.
- "Migrate to latest" waits at most 2 seconds for any lock. A migration that builds, drops or rebuilds an index concurrently ships alone in its own deploy and lifts that limit itself: see [The 2-second lock limit](#the-2-second-lock-limit).
- RLS is forced on `chunks`, and the owner has no rule there. So a migration that changes rows in `chunks` as the owner changes nothing, unless a rule for the owner is added (which is a change to the list).

## What the catalogue check covers

The check reads the catalogue of the database `foretagskallan` and reports every difference from `src/closedList.ts`, in both directions. Each area below is one function in `src/catalogue.ts`, and a proof has a control for each that shows the exact difference it reports (proof 12; for **indexes**, `tests/fix1-f08-unusable-indexes.test.ts`). It checks:

- **connection**: that it is connected to `foretagskallan`;
- **logins**: the three logins' attributes (`LOGIN`, superuser, create database, create role, replication, `BYPASSRLS`, inherit, connection limit), and that none has an expiry date;
- **settings**: exactly the reader's two timeouts; none per login in one database; none on the database; none for every role on the server (`ALTER ROLE ALL SET`);
- **parameters**: no right on a server parameter given to `PUBLIC` (`GRANT SET ON PARAMETER … TO PUBLIC`);
- **memberships** of the three logins in either direction, predefined roles included: none;
- **ownership** in every database of the server: the reader and the writer own nothing; the owner owns exactly the listed tables and sequences and its one default-privilege entry. The writer's temporary tables (and their sequences) in `foretagskallan` are not reported: creating them is its listed right, for the indexer's nightly comparison. A temporary table of any other login is reported;
- **database**: owned by a superuser that is not one of the three, and exactly the listed rights, held directly or through `PUBLIC` or membership;
- **schemas**: only `public`, owned by `pg_database_owner`, with exactly the listed rights;
- **relations**: every table, view, materialised view, foreign table and sequence outside the system schemas: only the listed ones, owned by the owner, with exactly the listed rights for anyone and no grant option; and the reader's and writer's effective rights on each, column rights included;
- **columns**: no column grants;
- **system schemas**: no relation in `pg_catalog` or `information_schema` that was made after the server was initialised (object id 16384 or higher), such as a view there granted to `PUBLIC`;
- **rewrite rules** (`CREATE RULE`) on any relation outside the system schemas: none. A rule runs with the table owner's rights, so `ON INSERT TO query_log DO ALSO SELECT …` would show the reader the whole log;
- **triggers** on any relation outside the system schemas, other than the ones Postgres makes for constraints: none, also one that runs a built-in function;
- **acl-mentions**: any right or rule anywhere on the server that names one of the three logins and is not on the list (for example `EXECUTE` on one of pgvector's functions, or `SET` on a parameter, granted by name);
- **functions**: outside extensions and system schemas, none that runs with its owner's rights (`SECURITY DEFINER`) and none that `PUBLIC` can run; and anywhere, extension members and system schemas included, no `SECURITY DEFINER` function made after the server was initialised (pgvector has none);
- **default privileges**: exactly the one listed entry;
- **extensions**: exactly `plpgsql` and `vector`;
- **RLS**: every relation the reader can read is a table with RLS on and forced and a read rule for the reader; RLS on and forced on `chunks` and `query_log`;
- **policies**: exactly the four rules, with their command, kind, logins and stored text;
- **policy dependencies**: each rule depends on nothing but its own table and its columns. The stored text alone cannot show which operator or function a name resolved to: a rule re-created with the migration's exact text after a superuser made an always-true `public.&&` on `text[]` reads the same and lets the reader see every row;
- **indexes**: every index on a table in `public`, knex's own tables included, is valid, ready and live. One line per index that is not (see [Index states and their repair](#index-states-and-their-repair));
- **vector**: `embedding` is `vector(1536)`, and it has the good index: HNSW with `vector_cosine_ops` on `embedding` itself, with no expression and no condition, and valid, ready and live. A partial or expression cosine index does not count; without the good index the check reports `missing: column public.chunks.embedding has no hnsw index with vector_cosine_ops`. Any other usable index with `embedding` as a key column is reported on one line, which says when it is partial. Indexes that read `embedding` only through an expression or a condition are not reported. The statistics target on `access_paths` is 1000.

It does **not** check:

- the other columns of the two tables, their constraints, or which GIN and btree indexes exist (only that every index is usable);
- that every migration file has run (it sees only what the migrations created);
- what a function does. A function owned by one of the three logins is caught through ownership; one owned by another role is checked only for the properties above. A function in a system schema that does not run with its owner's rights is not reported, because a dropped and re-created `plpgsql` makes such functions too;
- operators, types, casts, event triggers, publications, foreign servers and other objects that no right in the list names, unless a rule depends on them or one of the three logins owns them or is named in their rights;
- what a session sets for itself (for example the reader lowering its own `statement_timeout`);
- large objects, beyond who owns them and rights that name the three logins (a superuser's large object granted to `PUBLIC` is not reported), and not the right to create them (`EXECUTE` on `lo_create`, `lo_creat` and `lo_from_bytea` for `PUBLIC`);
- passwords, `pg_hba.conf`, TLS, or the server's own settings (`postgresql.conf`, `ALTER SYSTEM`);
- the PostgreSQL or pgvector version;
- the server's other databases, beyond ownership and rights that name the three logins (so not who may connect to `postgres`);
- what other logins on the server can do, beyond the rights written on our database and its objects (a superuser can always do everything);
- the data.

### Index states and their repair

An index is usable only when Postgres marks it valid, ready and live. A failed or cancelled concurrent build (`CREATE INDEX CONCURRENTLY`, `DROP INDEX CONCURRENTLY`, `REINDEX … CONCURRENTLY`) leaves an index that is not. Postgres keeps it but does not search with it, so a search that should use it becomes a sequential scan. The check reports each such index on one line, with the flags that are false:

```text
difference: wrong: index public.chunks_document_id_unique_idx on public.chunks is not usable: not valid, not ready
```

That one is the leftover of a failed `CREATE UNIQUE INDEX CONCURRENTLY`.

An unusable index is reported on that line only. If it is the cosine index on `embedding`, the `missing: … has no hnsw index with vector_cosine_ops` line follows too, because the column then has no good index.

To repair it, a person rebuilds it with `REINDEX INDEX public.<name>`, or drops the index and creates it again with the definition from its migration. An index that no migration made, such as the leftover of a failed build, is dropped. While a plain `REINDEX INDEX` runs, it blocks writes to the table and, in practice, every query on it, searches included: the planner locks every index of a table it plans for. A superuser's `REINDEX … CONCURRENTLY` that is still running when the deploy's check runs fails that check.
