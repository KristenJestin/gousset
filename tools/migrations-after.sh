#!/usr/bin/env bash
# This branch's own migrations, dated and chained after those of the branch it lands on
# (docs/releases.md, "Landing next/x.y"; docs/data-model.md, "Migrations").
#
#   tools/migrations-after.sh <base> [--at <YYYYMMDDHHMMSS>]
#   tools/migrations-after.sh --check
#
# With <base> (origin/dev), run once <base> is merged into this branch and the merge committed: the
# migrations of packages/db/src/migrations that <base> does not have are this branch's own. When
# the first of them does not come after the last of <base>'s, each is renamed (git mv), in their
# order (each after those it builds on, else by name), one second after the one before, from now
# (or --at, in UTC) and after <base>'s last; the name after the timestamp stays, and its SQL is not
# touched. Their snapshots are chained, in that order, into one line after <base>'s: the first
# builds on <base>'s last (the snapshots no other of <base>'s builds on), each next one on the one
# before it, two built side by side on one parent included. A file of the tree that named a renamed
# folder (tools/check-upgrade.changes.json, a test; not Markdown, whose examples stay) names the
# new one. Nothing is committed. Run again after <base> moved and was merged in again, it does
# the same from <base>'s new last migration.
#
# --check: every snapshot of the folder has an id of its own, and every parent it names (prevIds)
# is a migration whose name comes before its own, or Drizzle's origin (all zeros) for the first.
# After a rename, this branch's own migrations must also leave one migration that is no one's
# parent: the last.
#
# Exits 0 when done (or nothing was to be done), 1 when refused or the check fails, 2 when misused.
# Needs git, jq and GNU date.
set -euo pipefail
export LC_ALL=C

usage() {
  echo "usage: tools/migrations-after.sh <base> [--at YYYYMMDDHHMMSS] | --check" >&2
  exit 2
}

fail() {
  echo "migrations-after.sh: $1" >&2
  exit 1
}

root=$(git rev-parse --show-toplevel)
cd "$root"
folder=packages/db/src/migrations
origin=00000000-0000-0000-0000-000000000000
rebased=

# Every migration of the tree, in the order of the names: <name> TAB <id> TAB <parents, by commas>.
graph() {
  local dir name
  for dir in "$folder"/*/; do
    dir=${dir%/}
    name=${dir##*/}
    # A link would be renamed here and its snapshot rewritten wherever it leads.
    [ ! -L "$dir" ] || fail "$name is a symbolic link, not a migration's folder."
    [ -f "$dir/migration.sql" ] || fail "$name has no migration.sql."
    [ -f "$dir/snapshot.json" ] || fail "$name has no snapshot.json."
    jq -r --arg name "$name" '[$name, .id, (.prevIds | join(","))] | @tsv' "$dir/snapshot.json" ||
      fail "$name/snapshot.json cannot be read."
  done
}

# The check (above). With `one-leaf`, also a single migration that is no one's parent.
check() {
  graph | awk -F '\t' -v origin="$origin" -v one_leaf="${1:-}" '
    {
      name[NR] = $1
      id[NR] = $2
      parents[NR] = $3
      if ($2 == "") { print $1 " has no id."; bad = 1 }
      else if ($2 in at) { print $1 " has the id of " name[at[$2]] "."; bad = 1 }
      at[$2] = NR
    }
    END {
      for (i = 1; i <= NR; i++) {
        count = split(parents[i], parent, ",")
        if (count == 0) { print name[i] " names no parent (prevIds)."; bad = 1 }
        for (j = 1; j <= count; j++) {
          if (parent[j] == origin) {
            if (i != 1) { print name[i] " builds on nothing (prevIds " origin "), but is not the first."; bad = 1 }
          } else if (!(parent[j] in at)) {
            print name[i] " builds on " parent[j] ", which is no migration of this folder."; bad = 1
          } else if (at[parent[j]] >= i) {
            print name[i] " builds on " name[at[parent[j]]] ", whose name does not come before its own."; bad = 1
          } else {
            child[parent[j]] = 1
          }
        }
      }
      if (one_leaf != "" && !bad) {
        leaves = 0
        for (i = 1; i <= NR; i++) if (!(id[i] in child)) { leaves++; last = last " " name[i] }
        if (leaves != 1) { print leaves " migrations are no one'"'"'s parent, where only the last should be:" last; bad = 1 }
      }
      exit bad
    }' >&2 || fail "the migrations of $folder do not form one history in the order of their names (above).${rebased:+ Nothing was committed: git reset --hard puts the branch back as it was.}"
}

[ $# -ge 1 ] || usage
if [ "$1" = --check ]; then
  [ $# -eq 1 ] || usage
  check
  echo "migrations-after.sh: the migrations of $folder build on one another in the order of their names."
  exit 0
fi

base=$1
shift
now=
while [ $# -gt 0 ]; do
  case "$1" in
    --at)
      [ $# -ge 2 ] || usage
      now=$2
      shift 2
      ;;
    *) usage ;;
  esac
done

# A timestamp of a migration's name, as seconds since 1970 (UTC); fails on one that is no date.
seconds() {
  [[ $1 =~ ^[0-9]{14}$ ]] || return 1
  date -u -d "${1:0:4}-${1:4:2}-${1:6:2} ${1:8:2}:${1:10:2}:${1:12:2}" +%s 2> /dev/null
}

if [ -n "$now" ]; then
  now=$(seconds "$now") || usage
else
  now=$(date -u +%s)
fi

git rev-parse --verify --quiet "$base^{commit}" > /dev/null || fail "$base is no commit here (fetch it first)."
[ -z "$(git status --porcelain)" ] || fail "the tree has changes: commit the merge of $base first."

mapfile -t theirs < <(git ls-tree -d --name-only "$base" "$folder/" | sed 's|.*/||')
[ ${#theirs[@]} -gt 0 ] || fail "$base has no migrations in $folder."
for name in "${theirs[@]}"; do
  [ -d "$folder/$name" ] || fail "$base's migration $name is not in this tree: merge $base first."
done

# Forward only: a migration of the base is never edited (AGENTS.md, "Migrations").
if ! git diff --quiet "$base" -- "${theirs[@]/#/$folder/}"; then
  fail "this branch changed migrations of $base, which are never edited: $(git diff --name-only "$base" -- "${theirs[@]/#/$folder/}" | tr '\n' ' ')"
fi

lines=$(graph)
mapfile -t ours < <(cut -f 1 <<< "$lines" | grep -vxF -f <(printf '%s\n' "${theirs[@]}") || true)
if [ ${#ours[@]} -eq 0 ]; then
  echo "migrations-after.sh: this branch has no migration $base does not have: nothing to do."
  exit 0
fi

last=${theirs[-1]}
# The leaves of the base: its snapshots none of its others builds on, in the order of the names.
mapfile -t leaves < <(
  for name in "${theirs[@]}"; do cat "$folder/$name/snapshot.json"; done |
    jq -rs 'map(.prevIds[]) as $built | .[] | select(.id as $id | any($built[]; . == $id) | not) | .id'
)
[ ${#leaves[@]} -gt 0 ] || fail "no migration of $base is its last: its snapshots build on one another in a loop."

# This branch's own migrations: their ids, and the parents each names among them.
declare -A own=() id_of=() own_parents=()
for name in "${ours[@]}"; do
  id_of[$name]=$(jq -r .id "$folder/$name/snapshot.json")
  own[${id_of[$name]}]=1
done
for name in "${ours[@]}"; do
  own_parents[$name]=
  while IFS= read -r parent; do
    if [ -n "${own[$parent]:-}" ]; then own_parents[$name]+="$parent "; fi
  done < <(jq -r '.prevIds[]' "$folder/$name/snapshot.json")
done

# Their order: each after those it builds on, else in the order of the names (one merged into
# next/x.y after the cut may have an older name than those it builds on).
order=()
declare -A placed=()
while [ ${#order[@]} -lt ${#ours[@]} ]; do
  next=
  for name in "${ours[@]}"; do
    [ -z "${placed[${id_of[$name]}]:-}" ] || continue
    ready=1
    for parent in ${own_parents[$name]}; do
      [ -n "${placed[$parent]:-}" ] || ready=
    done
    if [ -n "$ready" ]; then
      next=$name
      break
    fi
  done
  [ -n "$next" ] || fail "this branch's migrations build on one another in a loop, or share an id."
  order+=("$next")
  placed[${id_of[$next]}]=1
done

# The new names, all decided before anything moves.
declare -A renamed=()
if [ "${order[*]}" = "${ours[*]}" ] && [[ ${ours[0]} > $last ]]; then
  echo "migrations-after.sh: this branch's migrations come after $last already: their names stay."
else
  start=$(seconds "${last:0:14}") || fail "$last has no timestamp."
  start=$((start + 1))
  [ "$now" -le "$start" ] || start=$now
  i=0
  for name in "${order[@]}"; do
    [[ $name =~ ^[0-9]{14}_ ]] || fail "$name has no timestamp."
    new="$(date -u -d "@$((start + i))" +%Y%m%d%H%M%S)_${name:15}"
    [ ! -e "$folder/$new" ] || fail "$new is already a migration of this tree."
    renamed[$name]=$new
    i=$((i + 1))
  done
fi

# One line: the first on the base's last, each next one on the one before it.
kept=("${leaves[@]}")
for name in "${order[@]}"; do
  new=${renamed[$name]:-$name}
  if [ "$new" != "$name" ]; then
    git mv "$folder/$name" "$folder/$new"
    echo "migrations-after.sh: $name -> $new"
  fi

  snapshot=$folder/$new/snapshot.json
  mapfile -t parents < <(jq -r '.prevIds[]' "$snapshot")
  if [ "${kept[*]}" != "${parents[*]}" ]; then
    # prevIds is one line, as drizzle-kit and the formatter write it: only that line changes.
    [ "$(grep -c '^  "prevIds": \[.*\],$' "$snapshot")" = 1 ] ||
      fail "$new/snapshot.json has no prevIds on one line of its own: chain it by hand."
    line="  \"prevIds\": [$(printf '"%s", ' "${kept[@]}" | sed 's/, $//')],"
    awk -v line="$line" '/^  "prevIds": \[.*\],$/ { print line; next } { print }' "$snapshot" > "$snapshot.new"
    mv "$snapshot.new" "$snapshot"
    [ "$(jq -c '.prevIds' "$snapshot")" = "$(printf '%s\n' "${kept[@]}" | jq -Rsc 'split("\n")[:-1]')" ] ||
      fail "$new/snapshot.json was not chained as it should be."
    echo "migrations-after.sh: $new builds on ${kept[*]} (was ${parents[*]})"
  fi
  kept=("${id_of[$name]}")
done

# The files that named a renamed folder name the new one; the names hold only [0-9a-z_]. Markdown is
# left as it is: a document's example, or the history it tells, keeps its name.
for name in "${!renamed[@]}"; do
  while IFS= read -r -d '' file; do
    sed -i "s/$name/${renamed[$name]}/g" "$file"
    echo "migrations-after.sh: $file names ${renamed[$name]}"
  done < <(git grep -lzF "$name" -- . ":!$folder" ":!*.md" || true)
done

rebased=1
check one-leaf
echo "migrations-after.sh: done. Review it (git status, git diff), then commit; nothing was committed."
