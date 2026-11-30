#!/usr/bin/env bash
# The run of ci.yml that tested a Git tree, if one did (docs/ci-strategy.md, "One full run per
# tree"):
#   tools/tested-run.sh <tree> chromium   a run that tested it in Chromium or with every browser
#   tools/tested-run.sh <tree> full       a run that tested it with every browser and width
# Prints "<run id> <run url>" and exits 0; exits 1 when no run counts, 2 on a wrong argument or
# when GitHub cannot be read (never taken for "none"). Reads only, through `gh api`, with GH_REPO
# and a token that reads Actions and the repository.
#
# A run records what it tested as an artifact `tested-<tree>-<scope>`, from its last job. The
# workflow that uploads it chooses that name, so the name proves nothing: a record counts only when
# GitHub's own answers tie it to what the run tested, every one of these read here:
# - the artifact has not expired, and it was made in this repository by a run started from this
#   repository, never a fork's;
# - the run is one of ci.yml, completed, and a success, which GitHub sets from its last attempt:
#   a run attempted again that failed, or still running, does not count;
# - the run is a push, the nightly run or a run by hand, and the tree of the commit it ran on (its
#   head_sha) is <tree>: the workflow that ran is then that tree's own ci.yml, which runs the real
#   tests. A pull request's run never counts: it runs the workflow of a merge commit GitHub does
#   not name in the run, against a base it does not keep, so nothing ties it to a tree;
# - the run's last attempt holds the jobs verify, ui and e2e, passed, and every shard of the
#   record's scope, `ui <scope> i/n` and `e2e <scope> i/n` for each i up to n, passed: read from
#   the run's jobs, not from the record's name.
set -euo pipefail

tree=${1:-}
scope=${2:-}
if ! [[ $tree =~ ^[0-9a-f]{40}$ ]]; then
  echo "tested-run.sh: '$tree' is not a tree's full SHA" >&2
  exit 2
fi

# Every browser and width holds Chromium: a full record answers both.
case "$scope" in
  full) scopes=(full) ;;
  chromium) scopes=(full chromium) ;;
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

# The jobs of a run's last attempt, a line each: name, a tab, conclusion.
jobs=
# A job of $jobs, by its name, passed.
passed() {
  awk -F '\t' -v name="$1" '$1 == name && $2 == "success" { ok = 1 } END { exit !ok }' <<< "$jobs"
}
# Every shard of a check in a scope passed: `<check> <scope> i/n`, as many as n, none failed.
shards_passed() { # <check> <scope>
  awk -F '\t' -v check="$1" -v scope="$2" '
    $1 ~ ("^" check " " scope " [0-9]+/[0-9]+$") {
      split($1, words, " ")
      split(words[3], at, "/")
      if (!(at[1] in seen)) { seen[at[1]] = 1; shards++ }
      total = at[2]
      if ($2 != "success") failed++
    }
    END { exit !(shards > 0 && failed == 0 && shards == total) }' <<< "$jobs"
}

for recorded in "${scopes[@]}"; do
  name="tested-$tree-$recorded"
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
      [.workflow_id, .event, .status, (.conclusion // "none"),
        (.head_repository.full_name // "none"), .head_sha, .html_url]
      | map(tostring) | join(" ")') || exit 2
    read -r run_workflow event status conclusion head sha url <<< "$info"
    refused="run $run recorded $name, but"
    if [ "$run_workflow" != "$workflow" ]; then
      echo "tested-run.sh: $refused it is not a run of ci.yml: it does not count" >&2
      continue
    fi
    if [ "$head" != "$GH_REPO" ]; then
      echo "tested-run.sh: $refused it comes from $head: it does not count" >&2
      continue
    fi
    if [ "$status" != completed ] || [ "$conclusion" != success ]; then
      echo "tested-run.sh: $refused it is $status, $conclusion at its last attempt: it does not count" >&2
      continue
    fi
    case "$event" in
      push | schedule | workflow_dispatch) ;;
      *)
        echo "tested-run.sh: $refused it is a $event run, which no commit ties to a tree: it does not count" >&2
        continue
        ;;
    esac
    commit_tree=$(gh api "repos/$GH_REPO/git/commits/$sha" --jq .tree.sha) || exit 2
    if [ "$commit_tree" != "$tree" ]; then
      echo "tested-run.sh: $refused it ran on $sha, whose tree is $commit_tree: it does not count" >&2
      continue
    fi
    jobs=$(gh api "repos/$GH_REPO/actions/runs/$run/jobs?per_page=100" --paginate \
      --jq '.jobs[] | "\(.name)\t\(.conclusion // "none")"') || exit 2
    if ! passed verify || ! passed ui || ! passed e2e ||
      ! shards_passed ui "$recorded" || ! shards_passed e2e "$recorded"; then
      echo "tested-run.sh: $refused its jobs do not show verify, ui and e2e passed with every shard of $recorded: it does not count" >&2
      continue
    fi
    echo "$run $url"
    exit 0
  done
done
exit 1
