#!/usr/bin/env bash
# Gate: the target's migrations must produce exactly the legacy schema and seed rows, both on an
# empty database and on top of an existing legacy (Liquibase) database, which is what production
# will be at cutover. On the existing database they must change nothing.
# Usage: schema-diff.sh <target-repo> <base-ref>
set -euo pipefail
target="$1"
. "$(dirname "$0")/lib.sh"

golden_schema="$target/parity/legacy-schema.sql"
golden_seed="$target/parity/legacy-seed.sql"
migrations="$target/server/migrations"

if [ ! -f "$golden_schema" ]; then
  if [ -d "$migrations" ] && [ -n "$(ls -A "$migrations")" ]; then
    echo "FAIL: server/migrations exists but parity/legacy-schema.sql does not. The db-baseline stage must land first."
    exit 1
  fi
  echo "SKIP: no golden schema and no migrations yet."
  exit 0
fi
[ -f "$golden_seed" ] || { echo "FAIL: parity/legacy-seed.sql is missing."; exit 1; }
[ -d "$migrations" ] || { echo "FAIL: parity/legacy-schema.sql exists but server/migrations does not."; exit 1; }

pg="factory-pg-$$"
trap 'podman rm -f "$pg" >/dev/null 2>&1 || true' EXIT
expected_schema="$(mktemp)"
expected_seed="$(mktemp)"

compare() {
  local scenario="$1" actual_schema actual_seed
  actual_schema="$(mktemp)"
  actual_seed="$(mktemp)"
  dump_schema "$pg" >"$actual_schema"
  dump_seed "$pg" >"$actual_seed"
  if ! diff -u "$expected_schema" "$actual_schema"; then
    echo "FAIL ($scenario): the schema differs from the legacy schema (diff above: - legacy, + target)."
    exit 1
  fi
  if ! diff -u "$expected_seed" "$actual_seed"; then
    echo "FAIL ($scenario): the rows or sequences differ from the legacy ones (diff above: - legacy, + target)."
    exit 1
  fi
  echo "OK"
}

echo "== Scenario 1: existing legacy database (production at cutover), run every migration: nothing may change"
start_postgres "$pg"
psql_in "$pg" -1 <"$golden_schema"
psql_in "$pg" -1 <"$golden_seed"
psql_in "$pg" <<SQL
CREATE TABLE $DB_SCHEMA.databasechangelog (id varchar(255) NOT NULL, author varchar(255) NOT NULL, filename varchar(255) NOT NULL, dateexecuted timestamp NOT NULL, orderexecuted int NOT NULL, exectype varchar(10) NOT NULL, md5sum varchar(35), description varchar(255), comments varchar(255), tag varchar(255), liquibase varchar(20), contexts varchar(255), labels varchar(255), deployment_id varchar(10));
CREATE TABLE $DB_SCHEMA.databasechangeloglock (id int PRIMARY KEY, locked boolean NOT NULL, lockgranted timestamp, lockedby varchar(255));
SQL
# PostgreSQL's own rendering of the golden files is the reference, so only semantic differences fail.
dump_schema "$pg" >"$expected_schema"
dump_seed "$pg" >"$expected_seed"
apply_migrations "$pg" "$migrations"
compare "existing legacy database"
podman rm -f "$pg" >/dev/null

echo "== Scenario 2: empty database, run every migration: must build the legacy schema and seed rows"
start_postgres "$pg"
apply_migrations "$pg" "$migrations"
compare "empty database"

echo "PASS: the target schema and seed rows equal the legacy ones in both scenarios."
