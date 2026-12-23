#!/usr/bin/env bash
# Gate: an agent must not make tests pass by switching them off. No focused, skipped or
# expected-to-fail tests, and no deleted test files.
# Usage: test-guard.sh <target-repo> <base-ref>
set -euo pipefail
target="$1"
base="$2"
cd "$target"

fail=0
deleted="$(git diff --name-status --no-renames "$base"...HEAD | awk -F'\t' '$1 == "D" && ($2 ~ /^test\// || $2 ~ /\.test\.|\.spec\.|tests?\.rs$/) { print $2 }')"
if [ -n "$deleted" ]; then
  echo "FAIL: test files were deleted:"
  echo "$deleted"
  fail=1
fi

added="$(git diff -U0 "$base"...HEAD -- test client server extension 2>/dev/null | grep -E '^\+[^+]' || true)"
if grep -n -E '\b(test|it|describe)\.(only|skip|fixme|fail)\b|\b(xit|xdescribe|fit|fdescribe)\(|#\[ignore\]|test\.describe\.configure\(\{[^}]*retries' <<<"$added"; then
  echo "FAIL: the lines above focus, skip, mark as failing, ignore or retry tests."
  fail=1
fi

[ "$fail" -eq 0 ] && echo "PASS: no tests were switched off."
exit "$fail"
