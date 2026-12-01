import { readFileSync } from "node:fs";

import { CsvDefinition, LIBRARY } from "@gousset/import";
import { Schema } from "effect";
import { describe, expect, test } from "vite-plus/test";

// The update's copies of the profiles shipped until 0.6 (#258): the migration that makes them
// writes, for each key, the name, the header and the definition a user's copy takes. They must be
// the library's version 1 of that key, which the copy is linked to, so that a copy is never told it
// was changed when it was not, and reads its files as the shipped profile did.

const MIGRATION = readFileSync(
  new URL(
    "../../../db/src/migrations/20261201200016_import_profile_library_copies/migration.sql",
    import.meta.url,
  ),
  "utf8",
);

/** A literal of the migration's SQL, as Postgres reads it: `''` is a quote, `U&` escapes. */
function literal(written: string, unicode: boolean): string {
  const quoted = written.replaceAll("''", "'");

  return unicode
    ? quoted.replaceAll(/\\([\da-f]{4})/gi, (_all, code: string) =>
        String.fromCodePoint(Number.parseInt(code, 16)),
      )
    : quoted;
}

/** Each copy the migration writes, by key: its rank, name, header and definition. */
function copies() {
  const row =
    /\('([a-z-]+)', (\d+), '((?:[^']|'')*)', (U&)?'((?:[^']|'')*)', '((?:[^']|'')*)'::jsonb\)/g;

  return [...MIGRATION.matchAll(row)].map((match) => {
    const [, key = "", rank = "", name = "", unicode, header = "", definition = ""] = match;

    return {
      key,
      rank: Number(rank),
      name: literal(name, false),
      header: literal(header, unicode !== undefined),
      definition: Schema.decodeUnknownSync(Schema.fromJsonString(CsvDefinition))(
        literal(definition, false),
      ),
    };
  });
}

describe("the update's copies of the profiles shipped until 0.6", () => {
  const statements = LIBRARY.filter((each) => each.reads === "statement");

  test("are the library's version 1 of each statement's profile, in its order", () => {
    expect(copies().map(({ key, rank }) => ({ key, rank }))).toEqual(
      statements.map((each, index) => ({ key: each.key, rank: index + 1 })),
    );

    for (const copy of copies()) {
      const found = statements.find((each) => each.key === copy.key);

      expect(found?.version, copy.key).toBe(1);
      expect(copy.name, copy.key).toBe(found?.name);
      expect(copy.header, copy.key).toBe(found?.header);
      expect(copy.definition, copy.key).toEqual(found?.profile);
    }
  });
});
