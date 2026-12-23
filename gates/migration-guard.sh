#!/usr/bin/env bash
# Gate: migrations are forward-only and append-only, never destructive, and the golden legacy
# schema is never edited after it lands.
# Usage: migration-guard.sh <target-repo> <base-ref>
set -euo pipefail
target="$1"
base="$2"
cd "$target"

fail=0
changes="$(git diff --name-status --no-renames "$base"...HEAD)"

while IFS=$'\t' read -r status path; do
  [ -n "${path:-}" ] || continue
  case "$path" in
    parity/legacy-schema.sql | parity/legacy-seed.sql)
      if [ "$status" != "A" ]; then
        echo "FAIL: $path is a golden legacy file and must never change ($status)."
        fail=1
      fi
      ;;
    server/migrations/*/down.sql)
      if [ "$status" = "A" ]; then
        echo "FAIL: $path: migrations are forward-only, don't add down.sql."
        fail=1
      fi
      ;;
    server/migrations/*)
      if [ "$status" != "A" ]; then
        echo "FAIL: $path: a merged migration must never be edited or deleted ($status). Add a new migration instead."
        fail=1
      fi
      ;;
  esac
done <<<"$changes"

added_sql="$(awk -F'\t' '$1 == "A" && $2 ~ /^server\/migrations\/.*\.sql$/ { print $2 }' <<<"$changes")"
destructive='\b(DROP[[:space:]]+(TABLE|COLUMN|SCHEMA|VIEW|MATERIALIZED|TYPE|INDEX|CONSTRAINT|FUNCTION|TRIGGER)|TRUNCATE|DELETE[[:space:]]+FROM|UPDATE[[:space:]]+[[:alnum:]_."]+[[:space:]]+SET|RENAME|ALTER[[:space:]]+COLUMN[[:space:]]+[[:alnum:]_"]+[[:space:]]+(SET[[:space:]]+DATA[[:space:]]+)?TYPE)\b'
for file in $added_sql; do
  if grep -n -i -E "$destructive" "$file"; then
    echo "FAIL: $file contains a destructive or data-rewriting statement (lines above)."
    echo "      During the migration the schema must stay identical to the legacy schema; data is never rewritten."
    fail=1
  fi
done

[ "$fail" -eq 0 ] && echo "PASS: migrations are append-only and non-destructive."
exit "$fail"
