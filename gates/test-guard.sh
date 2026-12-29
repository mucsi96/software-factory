#!/usr/bin/env bash
# Gate: an agent must not make tests pass by switching them off. No focused, skipped or
# expected-to-fail tests, and no deleted test files.
# Usage: test-guard.sh [--report-deleted] <target-repo> <base-ref>
#   --report-deleted  for repositories of any layout: checks the whole diff instead of the known
#                     folders, and lists deleted test files without failing, for the review to judge.
set -euo pipefail
report_deleted=0
if [ "${1:-}" = "--report-deleted" ]; then
  report_deleted=1
  shift
fi
target="$1"
base="$2"
cd "$target"

if [ "$report_deleted" -eq 1 ]; then
  tests='(^|/)(tests?|__tests__|e2e)/|[.](test|spec)[.]|(^|/)test_[^/]*$|[_-]test[.][^/]*$|Tests?[.][^/.]*$|tests?[.]rs$'
  folders=()
  # Otherwise grep takes a diff with one file that isn't UTF-8 for binary and prints no lines.
  export LC_ALL=C
else
  tests='^test/|[.]test[.]|[.]spec[.]|tests?[.]rs$'
  folders=(test client server extension)
fi

fail=0
deleted="$(git diff --name-status --no-renames "$base"...HEAD | awk -F'\t' -v tests="$tests" '$1 == "D" && $2 ~ tests { print $2 }')"
if [ -n "$deleted" ] && [ "$report_deleted" -eq 1 ]; then
  echo "REPORT: test files were deleted or moved. The review decides whether the specs justify it:"
  echo "$deleted"
elif [ -n "$deleted" ]; then
  echo "FAIL: test files were deleted:"
  echo "$deleted"
  fail=1
fi

added="$(git diff -U0 "$base"...HEAD -- "${folders[@]}" 2>/dev/null | grep -E '^\+[^+]' || true)"
if grep -n -E '\b(test|it|describe)\.(only|skip|fixme|fail)\b|\b(xit|xdescribe|fit|fdescribe)\(|#\[ignore\]|test\.describe\.configure\(\{[^}]*retries' <<<"$added"; then
  echo "FAIL: the lines above focus, skip, mark as failing, ignore or retry tests."
  fail=1
fi

[ "$fail" -eq 0 ] && echo "PASS: no tests were switched off."
exit "$fail"
