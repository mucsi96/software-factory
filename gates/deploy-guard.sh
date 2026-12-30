#!/usr/bin/env bash
# Gate: nothing the factory merges may deploy. Any workflow that can reach Azure, Kubernetes or
# production storage must be switched off by the repository variable DEPLOY_ENABLED, which only the
# owner sets, when the factory's work is done.
# Usage: deploy-guard.sh <target-repo> <base-ref>
set -euo pipefail
target="$1"
cd "$target"

fail=0
shopt -s nullglob
for wf in .github/workflows/*.yml .github/workflows/*.yaml; do
  if grep -q -E 'azure/login|scripts/deploy\.sh|helm (upgrade|install)|kubectl |az storage|twingate' "$wf"; then
    if ! grep -q "vars.DEPLOY_ENABLED == 'true'" "$wf"; then
      echo "FAIL: $wf can deploy but no job is gated by \`if: vars.DEPLOY_ENABLED == 'true'\`."
      fail=1
    fi
  fi
done

repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
if [ "$(gh variable get DEPLOY_ENABLED --repo "$repo" 2>/dev/null || true)" = "true" ]; then
  echo "FAIL: DEPLOY_ENABLED is true on $repo. The factory never merges into a repository that deploys;"
  echo "      unset the variable until its work here is done, or stop the factory."
  fail=1
fi

[ "$fail" -eq 0 ] && echo "PASS: no workflow can deploy while DEPLOY_ENABLED is unset."
exit "$fail"
