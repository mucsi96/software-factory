#!/usr/bin/env bash
# Produce the parity goldens: run the legacy Liquibase changelog on an empty database and dump the
# resulting schema (legacy-schema.sql) and the rows the changelog itself inserts (legacy-seed.sql).
# Used once by the db-baseline stage.
# Usage: capture-legacy-schema.sh <changelog-search-dir> <changelog-file> <output-dir>
# Env: DB_SCHEMA, POSTGRES_IMAGE, LIQUIBASE_IMAGE
set -euo pipefail
changelog_dir="$(cd "$1" && pwd)"
changelog_file="$2"
out_dir="$3"
: "${LIQUIBASE_IMAGE:=docker.io/liquibase/liquibase:4.33}"
. "$(dirname "$0")/lib.sh"

pod="factory-liquibase-$$"
podman pod create --name "$pod" >/dev/null
trap 'podman pod rm -f "$pod" >/dev/null 2>&1 || true' EXIT
podman run -d --pod "$pod" --name "$pod-pg" -e POSTGRES_PASSWORD=postgres "$POSTGRES_IMAGE" >/dev/null
for _ in $(seq 1 60); do
  podman exec "$pod-pg" pg_isready -U postgres -q 2>/dev/null && break
  sleep 1
done
sleep 1
podman exec "$pod-pg" psql -v ON_ERROR_STOP=1 -U postgres -c "CREATE SCHEMA IF NOT EXISTS $DB_SCHEMA" >/dev/null

podman run --rm --pod "$pod" -v "$changelog_dir:/liquibase/changelog:ro,Z" "$LIQUIBASE_IMAGE" \
  --url="jdbc:postgresql://localhost:5432/postgres" \
  --username=postgres --password=postgres \
  --default-schema-name="$DB_SCHEMA" --liquibase-schema-name="$DB_SCHEMA" \
  --search-path=/liquibase/changelog --changelog-file="$changelog_file" \
  update

mkdir -p "$out_dir"
dump_schema "$pod-pg" >"$out_dir/legacy-schema.sql"
dump_seed "$pod-pg" >"$out_dir/legacy-seed.sql"
echo "Wrote $out_dir/legacy-schema.sql ($(wc -l <"$out_dir/legacy-schema.sql") lines)"
echo "Wrote $out_dir/legacy-seed.sql ($(wc -l <"$out_dir/legacy-seed.sql") rows)"
