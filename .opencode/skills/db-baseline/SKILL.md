---
name: db-baseline
description: Adopt the legacy production database in the target - capture the legacy schema and seed rows as frozen goldens, write the guarded Diesel baseline migration that builds them on an empty database and is a no-op on the existing legacy database, generate schema.rs, and port the legacy test data reset. Use in the factory's db-baseline bootstrap stage and when fixing its pull request.
---

# Database baseline

The new server must run, unchanged, against the production database the legacy server uses today,
and must also build that database from nothing for tests. This stage sets that up once. Every later
pull request is checked against what it produces (`schema-diff`, `migration-guard` gates).

Settings (schema, images, changelog paths) are in `.factory/factory.json` under `db`.

## Steps

1. **Capture the goldens** from the legacy Liquibase changelog (runs Liquibase and PostgreSQL in Podman):

   ```bash
   DB_SCHEMA=learn_language POSTGRES_IMAGE=<db.postgresImage> LIQUIBASE_IMAGE=<db.liquibaseImage> \
     bash .factory/gates/capture-legacy-schema.sh \
     .factory/legacy/<db.legacyChangelogDir> <db.legacyChangelogFile> parity
   ```

   This writes `parity/legacy-schema.sql` and `parity/legacy-seed.sql` (seed rows and sequence
   positions). Commit them unchanged. **Never edit them by hand.**

2. **Cross-check** against the real legacy server once: start the legacy test pod (see
   `.factory/legacy/test/test-pod.yaml` and the legacy README), dump its schema the same way
   (`pg_dump --schema-only --no-owner --no-privileges --schema=learn_language`, excluding the
   two `databasechangelog*` tables) and compare it with the golden semantically. Report any
   difference in the PR. If the server adds objects Liquibase doesn't (for example at startup),
   they belong in the baseline too.

3. **Write the baseline migration** `server/migrations/00000000000000_legacy_baseline/up.sql`.
   It must build the schema and seed rows on an empty database and do **nothing** on a database
   that the legacy application already manages. Use this proven pattern (Liquibase's table marks a
   legacy-managed database):

   ```sql
   DO $baseline$
   BEGIN
     IF to_regclass('learn_language.databasechangelog') IS NULL THEN
       EXECUTE $ddl$
         -- contents of parity/legacy-schema.sql, then parity/legacy-seed.sql, verbatim
       $ddl$;
     END IF;
   END
   $baseline$;
   ```

   No `down.sql`: migrations are forward-only.

4. **Diesel**: set `[print_schema] schema = "learn_language"` in `server/diesel.toml`, generate
   `server/src/schema.rs` from a database built by the baseline (the way the template's
   `server-stack` skill describes) and commit it. Make sure Diesel's own bookkeeping table stays
   out of the `learn_language` schema.

5. **Startup**: the server already runs pending migrations at startup. Check by hand that it
   starts against (a) an empty database and (b) a database loaded from the goldens plus empty
   `databasechangelog`/`databasechangeloglock` tables, and that `/healthz` reports healthy in both.

6. **Test harness**: port the legacy data reset (`cleanupDb` in `.factory/legacy/test/utils.ts`):
   truncate every `learn_language` table except the Liquibase tables, then refresh `card_view`.
   Put it in `test/db.ts` and use it where the template resets state. Use the legacy PostgreSQL
   image version in the test pod.

7. **Gates**, run locally before the pull request; both must pass:

   ```bash
   DB_SCHEMA=learn_language bash .factory/gates/schema-diff.sh . origin/main
   DB_SCHEMA=learn_language bash .factory/gates/migration-guard.sh . origin/main
   ```

Commit on branch `factory/bootstrap-db-baseline`, push, and open the pull request titled
`factory-bootstrap - db-baseline`. In the body, give the number of tables, views and seed rows,
the result of the cross-check and the two gate outputs. Then stop.
