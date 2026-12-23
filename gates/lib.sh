# shellcheck shell=bash
# Shared helpers for the gate scripts. Source it; don't run it.

: "${DB_SCHEMA:?DB_SCHEMA is required}"
: "${POSTGRES_IMAGE:=docker.io/library/postgres:17.5-bullseye}"

# Normalized schema dump: no comments, session settings, \restrict keys, ownership or blank lines,
# so two dumps of the same schema compare equal.
normalize_schema() {
  grep -v -E '^(--|SET |SELECT pg_catalog\.set_config|\\restrict|\\unrestrict)' \
    | sed -E 's/[[:space:]]+$//' \
    | grep -v -E '^$'
}

# Start a throwaway PostgreSQL container with the given name. The caller removes it.
start_postgres() {
  local name="$1"
  podman run -d --rm --name "$name" -e POSTGRES_PASSWORD=postgres "$POSTGRES_IMAGE" >/dev/null
  for _ in $(seq 1 60); do
    if podman exec "$name" pg_isready -U postgres -q 2>/dev/null; then
      sleep 2
      return 0
    fi
    sleep 1
  done
  echo "PostgreSQL did not become ready" >&2
  podman logs "$name" >&2
  return 1
}

psql_in() {
  local name="$1"
  shift
  podman exec -i "$name" psql -v ON_ERROR_STOP=1 -q -U postgres -d postgres "$@"
}

dump_schema() {
  local name="$1"
  podman exec "$name" pg_dump -U postgres -d postgres --schema-only --no-owner --no-privileges \
    --schema="$DB_SCHEMA" \
    --exclude-table="$DB_SCHEMA.databasechangelog" \
    --exclude-table="$DB_SCHEMA.databasechangeloglock" \
    | normalize_schema
}

# Rows the migrations themselves create (seed data) and sequence positions, one statement per line, sorted.
dump_seed() {
  local name="$1"
  podman exec "$name" pg_dump -U postgres -d postgres --data-only --inserts --rows-per-insert=1 \
    --schema="$DB_SCHEMA" \
    --exclude-table="$DB_SCHEMA.databasechangelog" \
    --exclude-table="$DB_SCHEMA.databasechangeloglock" \
    | grep -E '^(INSERT |SELECT pg_catalog.setval)' | LC_ALL=C sort || true
}

# Apply the target's Diesel migrations in order, each in one transaction, the way Diesel does.
apply_migrations() {
  local name="$1" dir="$2"
  find "$dir" -mindepth 1 -maxdepth 1 -type d | sort | while read -r migration; do
    if [ -f "$migration/up.sql" ]; then
      psql_in "$name" -1 <"$migration/up.sql" || {
        echo "Migration failed: ${migration#"$dir"/}" >&2
        return 1
      }
    fi
  done
}
