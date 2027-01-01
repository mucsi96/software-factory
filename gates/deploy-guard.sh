#!/usr/bin/env bash
# Gate: nothing the factory merges may deploy. Every job of a workflow that deploys, or publishes a
# package, an image or a release, must wait for the repository variable DEPLOY_ENABLED, which only
# the owner sets, when the factory's work is done. The condition is on the job, or on each of its
# steps that deploys or publishes. What the script can't read fails.
# Usage: deploy-guard.sh <target-repo> <base-ref>
set -euo pipefail
target="$1"
cd "$target"

# Reads one workflow by its indentation. Prints a finding per job and exits with 1 if there is one.
# \047 is a single quote.
check_jobs='
function trim(s) { sub(/^[ \t]+/, "", s); sub(/[ \t]+$/, "", s); return s }

# The line up to its comment: a # at the start or after a space, outside quotes.
function uncommented(s,   i, c, quote) {
  for (i = 1; i <= length(s); i++) {
    c = substr(s, i, 1)
    if (quote != "") {
      if (c == "\\" && quote == "\"") i++
      else if (c == quote) quote = ""
    }
    else if (c == "\"" || c == "\047") quote = c
    else if (c == "#" && (i == 1 || substr(s, i - 1, 1) ~ /[ \t]/)) return substr(s, 1, i - 1)
  }
  return s
}

function deploys(s,   value) {
  if (match(s, /(^|[^A-Za-z0-9_-])(push:([ \t]|$)|["\047]push["\047]:)/)) {
    value = tolower(trim(substr(s, RSTART + RLENGTH)))
    if (value !~ /^["\047]?false["\047]?([ \t,}]|$)/) return 1
  }
  return s ~ /azure\/login|scripts\/deploy\.sh|helm (upgrade|install)|kubectl |az storage|twingate/ \
    || s ~ /(docker|podman)([ \t]+(image|compose|manifest))?[ \t]+push([^A-Za-z0-9_-]|$)/ \
    || s ~ /[ \t]--push([^A-Za-z0-9_-]|$)|^--push([ \t]|$)|push=true/ \
    || s ~ /(npm|yarn|cargo)([ \t]+-[^ \t]+([ \t]+[^- \t][^ \t]*)?)*([ \t]+npm)?[ \t]+publish([^A-Za-z0-9_-]|$)/ \
    || s ~ /twine[ \t]+upload|gh[ \t]+release[ \t]+(create|upload)/ \
    || s ~ /action-gh-release|create-release@|release-action@|gh-action-pypi-publish/
}

# Whether an expression is true only if DEPLOY_ENABLED is: the comparison is one of the parts that
# && joins, and no || outside brackets offers another way.
function waits(s,   i, c, two, depth, quoted, start, found) {
  s = trim(s)
  start = 1
  for (i = 1; i <= length(s); i++) {
    c = substr(s, i, 1)
    two = substr(s, i, 2)
    if (c == "\047") quoted = !quoted
    else if (quoted) continue
    else if (c == "(") depth++
    else if (c == ")") { if (--depth < 0) return 0 }
    else if (depth == 0 && two == "||") return 0
    else if (depth == 0 && two == "&&") {
      if (waits(substr(s, start, i - start))) found = 1
      start = i + 2
      i++
    }
  }
  if (start > 1) return found || waits(substr(s, start))
  if (s ~ /^\(.*\)$/) return waits(substr(s, 2, length(s) - 2))
  return s ~ /^vars\.DEPLOY_ENABLED[ \t]*==[ \t]*\047true\047$/
}

# Whether the value of an `if` waits for DEPLOY_ENABLED, in any of the ways YAML writes a text.
function switched_off(s,   header) {
  s = trim(s)
  if (match(s, /^[|>][-+0-9]*/)) {
    header = substr(s, 1, RLENGTH)
    s = trim(substr(s, RLENGTH + 1))
  }
  else if (s ~ /^".*"$/) s = substr(s, 2, length(s) - 2)
  else if (s ~ /^\047.*\047$/) { s = substr(s, 2, length(s) - 2); gsub(/\047\047/, "\047", s) }
  if (index(s, "${{")) {
    # With any text around ${{ }}, also the line end that a block without "-" keeps, GitHub takes
    # the whole as a text, which is always true.
    if (header != "" && header !~ /-/) return 0
    if (index(s, "${{") != 1 || substr(s, length(s) - 1) != "}}") return 0
    s = substr(s, 4, length(s) - 5)
    if (index(s, "${{")) return 0
  }
  return waits(s)
}

function unreadable(what) {
  print "FAIL: " file ": " what " can\047t be read. Write every job as a block of its own lines below `jobs:`."
  failed = 1
}

function finish(   i, lines) {
  if (job != "" && !switched_off(condition[0]))
    for (i = 0; i <= steps; i++)
      if (i == 0 || !switched_off(condition[i])) lines = lines found[i]
  if (lines != "") {
    print "FAIL: " file ": the job `" job "` can deploy or publish without waiting for `if: vars.DEPLOY_ENABLED == \047true\047`:"
    printf "%s", lines
    failed = 1
  }
  split("", condition)
  split("", found)
  job = ""
  steps = step = in_steps = in_if = key_indent = item_indent = step_indent = 0
}

{
  sub(/\r$/, "")
  text = uncommented($0)
  sub(/[ \t]+$/, "", text)
  if (text == "") next
  match(text, /^ */)
  indent = RLENGTH
  body = substr(text, indent + 1)
}

indent == 0 {
  finish()
  in_jobs = body == "jobs:"
  if (in_jobs) { has_jobs = 1; job_indent = 0 }
  next
}

!in_jobs { next }

!job_indent { job_indent = indent }

indent <= job_indent {
  finish()
  if (indent == job_indent && body ~ /^["\047]?[A-Za-z_][A-Za-z0-9_-]*["\047]?:$/) {
    job = body
    gsub(/["\047:]/, "", job)
  }
  else unreadable("line " NR)
  next
}

job == "" { next }

{
  if (!key_indent) key_indent = indent
  if (in_if && indent > if_indent) { condition[step] = condition[step] " " body; next }
  in_if = 0

  if (in_steps && indent <= key_indent && body !~ /^-/) in_steps = step = 0
  if (in_steps && body ~ /^-([ \t]|$)/ && (!item_indent || indent == item_indent)) {
    item_indent = indent
    step = ++steps
    match(body, /^-[ \t]*/)
    indent += RLENGTH
    body = substr(body, RLENGTH + 1)
    step_indent = body == "" ? 0 : indent
  }
  else if (step && !step_indent) step_indent = indent

  if (indent == (step ? step_indent : key_indent)) {
    if (body ~ /^if:([ \t]|$)/) {
      condition[step] = substr(body, 4)
      in_if = 1
      if_indent = indent
      next
    }
    if (!step && body == "steps:") { in_steps = 1; next }
    # An alias stands for lines of another job, which may deploy.
    alias = body ~ /^(\*|[A-Za-z-]+:[ \t]+\*)/
  }
  else alias = 0
  if (alias || deploys(body)) found[step] = found[step] "      line " NR ": " body (alias ? " (a YAML alias, which this check doesn\047t follow)" : "") "\n"
}

END {
  finish()
  if (!has_jobs) unreadable("`jobs:`")
  exit failed
}
'

fail=0
shopt -s nullglob
for wf in .github/workflows/*.yml .github/workflows/*.yaml; do
  awk -v file="$wf" "$check_jobs" "$wf" || fail=1
done

repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
if [ "$(gh variable get DEPLOY_ENABLED --repo "$repo" 2>/dev/null || true)" = "true" ]; then
  echo "FAIL: DEPLOY_ENABLED is true on $repo. The factory never merges into a repository that deploys;"
  echo "      unset the variable until its work here is done, or stop the factory."
  fail=1
fi

[ "$fail" -eq 0 ] && echo "PASS: no workflow can deploy while DEPLOY_ENABLED is unset."
exit "$fail"
