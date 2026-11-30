#!/usr/bin/env bash
# The run of ci.yml that tested a Git tree, if one did (docs/ci-strategy.md, "One full run per
# tree"):
#   tools/tested-run.sh <tree> chromium   a run that tested it in Chromium or with every browser
#   tools/tested-run.sh <tree> full       a run that tested it with every browser and width
# Prints "<run id> <run url>" and exits 0; exits 1 when no run counts, 2 on a wrong argument or
# when GitHub cannot be read (never taken for "none"). Reads only, through `gh api`, with GH_REPO
# and a token that reads Actions.
#
# A run records what it tested as an artifact `tested-<tree>-<scope>`, from the last job of a run
# that passed whole. A record counts only when all of this holds, each read from GitHub here,
# never from the record itself:
# - the artifact has not expired, and it was made in this repository by a run started from this
#   repository: never a fork's, whose pull request runs here with a workflow of its own and could
#   name any tree;
# - that run is one of ci.yml (no other workflow), it is completed, and its conclusion is success,
#   which GitHub sets from its last attempt: a run attempted again that failed, or still running,
#   does not count.
set -euo pipefail

tree=${1:-}
scope=${2:-}
if ! [[ $tree =~ ^[0-9a-f]{40}$ ]]; then
  echo "tested-run.sh: '$tree' is not a tree's full SHA" >&2
  exit 2
fi

# Every browser and width holds Chromium: a full record answers both.
case "$scope" in
  full) names=("tested-$tree-full") ;;
  chromium) names=("tested-$tree-full" "tested-$tree-chromium") ;;
  *)
    echo "tested-run.sh: the scope is chromium or full, not '$scope'" >&2
    exit 2
    ;;
esac

if [ -z "${GH_REPO:-}" ]; then
  echo "tested-run.sh: GH_REPO names the repository, as owner/name" >&2
  exit 2
fi

repository=$(gh api "repos/$GH_REPO" --jq .id) || exit 2
workflow=$(gh api "repos/$GH_REPO/actions/workflows/ci.yml" --jq .id) || exit 2

for name in "${names[@]}"; do
  # The newest first.
  runs=$(gh api "repos/$GH_REPO/actions/artifacts?name=$name&per_page=100" --jq "
    [.artifacts[]
      | select(.name == \"$name\" and (.expired | not)
          and .workflow_run.repository_id == $repository
          and .workflow_run.head_repository_id == $repository)
      | .workflow_run.id]
    | unique | reverse | .[]") || exit 2
  for run in $runs; do
    info=$(gh api "repos/$GH_REPO/actions/runs/$run" --jq '
      [.workflow_id, .status, (.conclusion // "none"), (.head_repository.full_name // "none"),
        .html_url]
      | map(tostring) | join(" ")') || exit 2
    read -r run_workflow status conclusion head url <<< "$info"
    if [ "$run_workflow" != "$workflow" ]; then
      echo "tested-run.sh: $name is an artifact of run $run, not of ci.yml: it does not count" >&2
    elif [ "$head" != "$GH_REPO" ]; then
      echo "tested-run.sh: run $run, which recorded $name, comes from $head: it does not count" >&2
    elif [ "$status" != completed ] || [ "$conclusion" != success ]; then
      echo "tested-run.sh: run $run recorded $name, but is $status, $conclusion at its last attempt: it does not count" >&2
    else
      echo "$run $url"
      exit 0
    fi
  done
done
exit 1
