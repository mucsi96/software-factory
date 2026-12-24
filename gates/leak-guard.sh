#!/usr/bin/env bash
# Gate: nothing of the old implementation leaks into the new application. The specs carry only
# business logic, and everything built from them must read as if written from scratch.
#  - FAIL on any term of leak-terms.txt (the old stacks, "legacy" and similar wording) in an added
#    line or an added file path.
#  - HINT (doesn't fail) on type names and enum constants that also exist in the legacy code. The
#    same domain can produce the same names independently, so the review gate judges them; it
#    reads the hints in .factory/out/leak-guard.txt.
# Usage: leak-guard.sh <target-repo> <base-ref> [<legacy-checkout>]
set -euo pipefail
target="$1"
base="$2"
legacy="${3:-}"
here="$(cd "$(dirname "$0")" && pwd)"
cd "$target"
mkdir -p .factory/out
report=.factory/out/leak-guard.txt

# Not written by the factory's agents from requirements: lockfiles, binaries and the owner's design system.
paths=(. ':!*package-lock.json' ':!*Cargo.lock' ':!*pnpm-lock.yaml' ':!*.png' ':!*.jpg' ':!*.ico' ':!*.svg' ':!DESIGN.md' ':!design/**')

# Added lines as "<file>:<line>:<text>".
added="$(git diff -U0 --no-color --no-ext-diff "$base"...HEAD -- "${paths[@]}" | awk '
  /^\+\+\+ / { file = substr($0, 7); next }
  /^@@ / { split($3, a, ","); line = substr(a[1], 2); next }
  /^\+/ { print file ":" line ":" substr($0, 2); line++ }
')"
names="$(git diff --name-only --diff-filter=AR "$base"...HEAD -- "${paths[@]}" | awk '{ print $0 ":0:" $0 }')"

# "<file>:<line>: [<term>] <text>" for every added line or path whose text matches a term.
hits="$(printf '%s\n%s\n' "$added" "$names" | perl -e '
  open my $fh, "<", shift or die;
  my @terms = grep { !/^\s*(#|$)/ } map { chomp; $_ } <$fh>;
  while (my $l = <STDIN>) {
    chomp $l;
    my ($loc, $text) = $l =~ /^(.*?:\d+):(.*)$/ or next;
    for my $t (@terms) { if ($text =~ /$t/) { print "  $loc: [$t] ", substr($text, 0, 160), "\n"; last } }
  }' "$here/leak-terms.txt")"

hints=""
if [ -n "$legacy" ] && [ -d "$legacy" ]; then
  identifiers="$(
    {
      # Java types and Angular/TypeScript exported types with at least two words (CardReadiness).
      grep -rhoE '\b(class|enum|interface|record)\s+[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*' "$legacy/server" --include='*.java' 2>/dev/null | awk '{ print $NF }'
      grep -rhoE 'export (abstract )?(class|interface|enum|type) [A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*' "$legacy/client/src" --include='*.ts' 2>/dev/null | awk '{ print $NF }'
      # Java enum constants with at least two words (IN_REVIEW).
      grep -rlE '\benum\s+[A-Z]' "$legacy/server" --include='*.java' 2>/dev/null |
        xargs -r grep -hoE '^\s*[A-Z][A-Z0-9]*(_[A-Z0-9]+)+\s*[(,;]' | grep -oE '[A-Z][A-Z0-9_]+'
    } | sort -u
  )"
  if [ -n "$identifiers" ] && [ -n "$added" ]; then
    hints="$(cut -d: -f3- <<<"$added" | grep -owFf <(printf '%s\n' "$identifiers") | sort | uniq -c | sort -rn | head -40 || true)"
  fi
fi

{
  if [ -n "$hits" ]; then
    echo "FAIL: the change talks about or copies the old implementation. Remove every line below: describe"
    echo "      the behavior itself (specs) or write the code from the specs, idiomatically for this stack."
    echo "$hits"
  else
    echo "PASS: no old-stack terms or legacy wording in the added lines."
  fi
  if [ -n "$hints" ]; then
    echo
    echo "HINT (not a failure): names that also exist in the legacy code, with their number of added occurrences."
    echo "The review gate judges whether they are natural names for this domain or copied from the old design:"
    echo "$hints"
  fi
} | tee "$report"

[ -z "$hits" ]
