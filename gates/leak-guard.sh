#!/usr/bin/env bash
# Gate: nothing of the old implementation leaks into the new application. The specs carry only
# business logic, and everything built from them must read as if written from scratch.
#  - FAIL on any term of leak-terms.txt ("legacy" and similar wording), or of the project's own list
#    (`leakTerms` in its project.json, which the factory writes to .factory/leak-terms.txt), in an
#    added line or an added file path. A term that is no valid expression fails too.
#  - HINT (doesn't fail) on names of types and constants that also exist in the legacy code, whatever
#    its languages and folders are. The same domain can produce the same names independently, so the
#    review gate judges them; it reads the hints in .factory/out/leak-guard.txt.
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
# With a term that can't be used, those terms instead, and status 3.
status=0
hits="$(printf '%s\n%s\n' "$added" "$names" | perl -e '
  my ($general, $own) = @ARGV;
  my $read = sub { open my $fh, "<", shift or die "leak-guard: $!\n"; map { chomp; $_ } <$fh> };
  my @terms = grep { !/^\s*(#|$)/ } $read->($general);
  # One term per line, without comments: a term of a project can begin with "#".
  push @terms, grep { /\S/ } $read->($own) if -e $own;
  my (@usable, @unusable);
  for my $t (@terms) {
    my $re = eval { qr/$t/ };
    if (defined $re) { push @usable, [$t, $re] } else { push @unusable, "  [$t] " . ($@ =~ s/ at -e line.*//sr) . "\n" }
  }
  if (@unusable) { print @unusable; exit 3 }
  while (my $l = <STDIN>) {
    chomp $l;
    my ($loc, $text) = $l =~ /^(.*?:\d+):(.*)$/ or next;
    for (@usable) { my ($t, $re) = @$_; if ($text =~ $re) { print "  $loc: [$t] ", substr($text, 0, 160), "\n"; last } }
  }' "$here/leak-terms.txt" .factory/leak-terms.txt)" || status=$?
case "$status" in 0 | 3) ;; *) exit "$status" ;; esac

hints=""
if [ -n "$legacy" ] && [ -d "$legacy" ]; then
  # Only what git tracks there, so neither dependencies nor build output. No match is no error.
  identifiers="$(
    cd "$legacy"
    {
      # Declared types, in the words of the usual languages ("enum class OrderState", "type orderState struct").
      git grep --no-color -IhoE '\b((class|interface|enum|record|struct|trait|protocol|type)\s+)+[A-Za-z_][A-Za-z0-9_]*' | awk '{ print $NF }' |
        grep -E '[a-z0-9][A-Z]|[A-Z]{2}[a-z]{2}|[A-Za-z0-9]_[A-Za-z0-9]' || true # at least two words
      # Constants with at least two words (IN_REVIEW), in files that have an enum.
      git grep --no-color -zlIiw enum | xargs -0 -r grep -howE -e '[A-Z][A-Z0-9]*(_[A-Z0-9]+)+' -- || true
    } | sort -u
  )"
  if [ -n "$identifiers" ] && [ -n "$added" ]; then
    hints="$(cut -d: -f3- <<<"$added" | grep -owFf <(printf '%s\n' "$identifiers") | sort | uniq -c | sort -rn | head -40 || true)"
  fi
fi

{
  if [ "$status" = 3 ]; then
    echo "FAIL: these terms are no valid Perl expressions, so nothing was checked. The change can't fix that: the owner"
    echo "      corrects them in \`leakTerms\` of the project's project.json (or in the factory's gates/leak-terms.txt)."
    echo "$hits"
  elif [ -n "$hits" ]; then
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
