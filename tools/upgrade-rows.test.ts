// tools/upgrade-rows.sh on rows written as tools/check-upgrade.sh writes them (one line each,
// <table> TAB <the row as JSON>, sorted), with the declarations of tools/check-upgrade.changes.json
// it would read: only the rows the new migrations declare they insert may come.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

const SCRIPT = join(import.meta.dirname, "upgrade-rows.sh");

/** Camille's id, as check-upgrade.sh knows it once the release made her. */
const CAMILLE = "019a0000-0000-7000-8000-00000000ca01";

/** Another user's id. */
const DOMINIQUE = "019a0000-0000-7000-8000-00000000d001";

/** A column's value in a dumped row. */
type Value = string | number | boolean | null;

/** Some columns of a row, by name. */
type Columns = Readonly<Record<string, Value>>;

/** A row of a table, as check-upgrade.sh dumps it. */
type Row = { table: string; columns: Columns };

/** A declaration of tools/check-upgrade.changes.json: rows it changes, or a row it inserts. */
type Declaration =
  | { why: string; table: string; where: Columns; set: Columns }
  | { why: string; table: string; inserted: Columns };

/** What tools/upgrade-rows.sh did: its exit status and what it said. */
type ScriptRun = { status: number | null; err: string };

const ACCOUNT: Row = {
  table: "account",
  columns: { id: "019a0000-0000-7000-8000-000000000a01", user_id: CAMILLE, name: "Courant" },
};

const SHIPPED: Row = {
  table: "import_profile",
  columns: { id: "019a0000-0000-7000-8000-000000000b01", user_id: null, name: "Exemple Bank CSV" },
};

const COPY_ID = "019a0000-0000-7000-8000-000000000b02";

/** Camille's copy of the shipped profile, which a migration inserts. */
const COPY: Row = {
  table: "import_profile",
  columns: {
    id: COPY_ID,
    user_id: CAMILLE,
    name: "Exemple Bank CSV",
    created_at: "2026-12-01T10:00:00+00:00",
  },
};

const COPY_WHY = "#258: Camille's copy of the shipped profile she used";

const COPY_DECLARED: Declaration = {
  why: COPY_WHY,
  table: "import_profile",
  inserted: { user_id: "$camille", name: "Exemple Bank CSV" },
};

const folders: Array<string> = [];

afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

/** The rows as check-upgrade.sh writes them: one line each, sorted (ASCII, as in the C locale). */
function dumped(rows: Array<Row>): string {
  return rows
    .map((row) => `${row.table}\t${JSON.stringify(row.columns)}\n`)
    .toSorted()
    .join("");
}

/** Runs the script on the rows expected, the rows after the update and the declarations. */
function upgradeRows(
  expected: Array<Row>,
  after: Array<Row>,
  declarations: Array<Declaration>,
): ScriptRun {
  const folder = mkdtempSync(join(tmpdir(), "gousset-upgrade-rows-"));

  folders.push(folder);
  writeFileSync(join(folder, "expected"), dumped(expected));
  writeFileSync(join(folder, "after"), dumped(after));
  writeFileSync(join(folder, "changes"), JSON.stringify(declarations));

  const run = spawnSync(
    SCRIPT,
    [join(folder, "expected"), join(folder, "after"), join(folder, "changes"), CAMILLE],
    { encoding: "utf8" },
  );

  return { status: run.status, err: run.stderr };
}

describe("tools/upgrade-rows.sh", () => {
  it("passes when the rows after the update are the rows expected", () => {
    const result = upgradeRows([ACCOUNT, SHIPPED], [ACCOUNT, SHIPPED], []);

    expect(result.err).toBe("");
    expect(result.status).toBe(0);
  });

  it("passes over a declared change, which the rows expected already hold", () => {
    const renamed: Row = { ...ACCOUNT, columns: { ...ACCOUNT.columns, name: "Joint" } };

    const change: Declaration = {
      why: "an invented rename",
      table: "account",
      where: { name: "Courant" },
      set: { name: "Joint" },
    };

    const result = upgradeRows([renamed, SHIPPED], [renamed, SHIPPED], [change]);

    expect(result.err).toBe("");
    expect(result.status).toBe(0);
  });

  it("passes when a row came that a declaration inserts", () => {
    const declared: Declaration = {
      why: COPY_WHY,
      table: "import_profile",
      inserted: { name: "Exemple Bank CSV" },
    };

    const result = upgradeRows([ACCOUNT, SHIPPED], [ACCOUNT, SHIPPED, COPY], [declared]);

    expect(result.err).toBe("");
    expect(result.status).toBe(0);
  });

  it("fails when a row came that no declaration names", () => {
    const result = upgradeRows([ACCOUNT, SHIPPED], [ACCOUNT, SHIPPED, COPY], []);

    expect(result.status).toBe(1);
    expect(result.err).toContain("came, declared by none: import_profile\t");
    expect(result.err).toContain(COPY_ID);
  });

  it("fails when a declared row did not come, naming the declaration's why", () => {
    const result = upgradeRows([ACCOUNT, SHIPPED], [ACCOUNT, SHIPPED], [COPY_DECLARED]);

    expect(result.status).toBe(1);
    expect(result.err).toContain(`declared, but no such row came: ${COPY_WHY}`);
  });

  it("fails when the row that came holds another value than the one declared", () => {
    const declared: Declaration = {
      why: COPY_WHY,
      table: "import_profile",
      inserted: { user_id: "$camille", name: "Autre Banque CSV" },
    };

    const result = upgradeRows([ACCOUNT, SHIPPED], [ACCOUNT, SHIPPED, COPY], [declared]);

    expect(result.status).toBe(1);
    expect(result.err).toContain("came, declared by none: import_profile\t");
    expect(result.err).toContain(`declared, but no such row came: ${COPY_WHY}`);
  });

  it("fails when a declared row came twice", () => {
    const twice: Row = {
      ...COPY,
      columns: { ...COPY.columns, id: "019a0000-0000-7000-8000-000000000b03" },
    };

    const result = upgradeRows(
      [ACCOUNT, SHIPPED],
      [ACCOUNT, SHIPPED, COPY, twice],
      [COPY_DECLARED],
    );

    expect(result.status).toBe(1);
    expect(result.err).toContain(`declared, but 2 rows came that it names: ${COPY_WHY}`);
  });

  it("fails when an existing row changed, though a declared insert names its new values", () => {
    const renamed: Row = { ...ACCOUNT, columns: { ...ACCOUNT.columns, name: "Joint" } };

    const declared: Declaration = {
      why: "an invented account",
      table: "account",
      inserted: { name: "Joint" },
    };

    const result = upgradeRows([ACCOUNT, SHIPPED], [renamed, SHIPPED], [declared]);

    expect(result.status).toBe(1);
    expect(result.err).toContain("rows changed or went");
    expect(result.err).toContain('"name":"Courant"');
  });

  it('replaces "$camille" with the id it is given, and only that id', () => {
    const passed = upgradeRows([ACCOUNT, SHIPPED], [ACCOUNT, SHIPPED, COPY], [COPY_DECLARED]);
    const dominique: Row = { ...COPY, columns: { ...COPY.columns, user_id: DOMINIQUE } };
    const failed = upgradeRows([ACCOUNT, SHIPPED], [ACCOUNT, SHIPPED, dominique], [COPY_DECLARED]);

    expect(passed.err).toBe("");
    expect(passed.status).toBe(0);
    expect(failed.status).toBe(1);
    expect(failed.err).toContain(`came, declared by none: import_profile\t{"id":"${COPY_ID}"`);
    expect(failed.err).toContain(DOMINIQUE);
  });
});
