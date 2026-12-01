#!/usr/bin/env bash
# The rows of the existing tables after an update, against those expected (tools/check-upgrade.sh,
# step 6): every expected row is there as it is, and every other row is one the new migrations
# declare they insert (tools/check-upgrade.changes.json, `inserted`), each declaration naming one
# row that came, and each row that came named by one declaration. Prints nothing when so; otherwise
# says what differs, on stderr, and exits 1.
#   tools/upgrade-rows.sh <expected rows> <rows after> <declarations> <Camille's id>
# The rows: one line each, <table> TAB <the row as JSON>, sorted in the C locale (check-upgrade.sh's
# dump, then expect). The declarations: a JSON array, the new migrations' entries of the changes
# file; only those with `inserted` are read, the others are already in the expected rows. In an
# `inserted`, the value "$camille" stands for Camille's id.
set -euo pipefail

expected=${1:?upgrade-rows.sh: give the expected rows, the rows after, the declarations and the id of Camille}
after=${2:?upgrade-rows.sh: give the rows after the update}
declarations=${3:?upgrade-rows.sh: give the declarations, a JSON array}
camille=${4:?upgrade-rows.sh: give the id of Camille}

say() { echo "upgrade-rows.sh: $1" >&2; }

# A row expected and not there was changed or removed: no declaration allows it here.
gone=$(LC_ALL=C comm -23 "$expected" "$after")
if [ -n "$gone" ]; then
  say "rows changed or went (< expected after the update, > after), the first lines:"
  diff "$expected" "$after" | head -n 20 | cut -c 1-300 >&2 || true
  say "the update changed or removed rows of existing tables, beyond what its migrations declare."
  exit 1
fi

# The rows that came, each against the declared inserts: a declaration matches a row of its table
# whose every declared column holds the declared value.
came=$(LC_ALL=C comm -13 "$expected" "$after")
problems=$(printf '%s\n' "$came" | jq -R -s -r --arg camille "$camille" --slurpfile declared "$declarations" '
  def matches($declaration; $row):
    $declaration.table == $row.table
    and ($declaration.inserted | to_entries
      | all(. as $column | $row.row | has($column.key) and .[$column.key] == $column.value));

  [split("\n")[] | select(. != "") | index("\t") as $at
    | {line: ., table: .[:$at], row: (.[$at + 1:] | fromjson)}] as $rows
  | [$declared[0][] | select(has("inserted"))
    | .inserted |= with_entries(if .value == "$camille" then .value = $camille else . end)] as $inserts
  | ($inserts[] | . as $declaration | [$rows[] | select(matches($declaration; .))] | length
      | select(. != 1)
      | if . == 0 then "declared, but no such row came: \($declaration.why)"
        else "declared, but \(.) rows came that it names: \($declaration.why)" end),
    ($rows[] | . as $row | [$inserts[] | select(matches(.; $row))] | length
      | select(. != 1)
      | if . == 0 then "came, declared by none: \($row.line)"
        else "came, named by \(.) declarations: \($row.line)" end)')
if [ -n "$problems" ]; then
  say "rows of existing tables came, or did not, beyond what the new migrations declare they insert"
  say "(tools/check-upgrade.changes.json, \"inserted\"), the first lines:"
  printf '%s\n' "$problems" | head -n 20 | cut -c 1-300 >&2 || true
  say "the rows the update added to existing tables are not those its migrations declare."
  exit 1
fi
