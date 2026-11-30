// tools/migrations-after.sh on made-up migrations (docs/releases.md, "Landing next/x.y"): each test
// makes a throwaway Git repository whose `dev` and `next` each add migrations, merges `dev` into a
// branch cut from `next`, and reads the folders, the snapshots' parents and what the script said.
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

const SCRIPT = join(import.meta.dirname, "migrations-after.sh");
const FOLDER = "packages/db/src/migrations";
const ORIGIN = "00000000-0000-0000-0000-000000000000";

/** What the script did: its exit status and what it printed. */
type ScriptRun = { status: number | null; out: string; err: string };

const repositories: Array<string> = [];

afterEach(() => {
  for (const folder of repositories.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

/** A snapshot as drizzle-kit writes it, its parents on one line. */
const snapshot = (id: string, parents: Array<string>): string => {
  const prevIds = parents.map((parent) => `"${parent}"`).join(", ");

  return [
    "{",
    '  "type": "diff",',
    '  "version": "10",',
    '  "dialect": "postgres",',
    `  "id": "${id}",`,
    `  "prevIds": [${prevIds}],`,
    '  "footprints": [],',
    '  "deltas": []',
    "}",
    "",
  ].join("\n");
};

class Repository {
  readonly folder = mkdtempSync(join(tmpdir(), "gousset-migrations-"));
  readonly work = join(this.folder, "work");
  readonly env: NodeJS.ProcessEnv;

  constructor() {
    repositories.push(this.folder);
    mkdirSync(join(this.work, FOLDER), { recursive: true });
    // No configuration of the machine's: no signing, no hook, a made-up identity.
    this.env = {
      PATH: process.env.PATH ?? "",
      HOME: this.folder,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Ada Example",
      GIT_AUTHOR_EMAIL: "ada@example.com",
      GIT_COMMITTER_NAME: "Ada Example",
      GIT_COMMITTER_EMAIL: "ada@example.com",
    };
    this.git("init", "--quiet", "--initial-branch=dev");
  }

  git(...args: Array<string>): string {
    return execFileSync("git", args, { cwd: this.work, env: this.env, encoding: "utf8" }).trim();
  }

  /** A file of the repository, written. */
  write(path: string, text: string): void {
    writeFileSync(join(this.work, path), text);
  }

  read(path: string): string {
    return readFileSync(join(this.work, path), "utf8");
  }

  /** A migration of the folder, with its SQL and its snapshot. */
  migration(name: string, id: string, parents: Array<string>): void {
    mkdirSync(join(this.work, FOLDER, name));
    this.write(`${FOLDER}/${name}/migration.sql`, `-- ${name}\n`);
    this.write(`${FOLDER}/${name}/snapshot.json`, snapshot(id, parents));
  }

  commit(message: string): void {
    this.git("add", "--all");
    this.git("commit", "--quiet", "-m", message);
  }

  /** The folders of the migrations, in the order of their names. */
  migrations(): Array<string> {
    return readdirSync(join(this.work, FOLDER)).toSorted();
  }

  parents(name: string): string {
    return /"prevIds": \[.*\],/.exec(this.read(`${FOLDER}/${name}/snapshot.json`))?.[0] ?? "";
  }

  run(...args: Array<string>): ScriptRun {
    const result = spawnSync(SCRIPT, args, { cwd: this.work, env: this.env, encoding: "utf8" });

    return { status: result.status, out: result.stdout, err: result.stderr };
  }
}

/**
 * `dev` with three migrations, and `next`, cut after the first, with two of its own made before
 * dev's last ones; then a branch cut from `next` with `dev` merged in, the merge committed.
 */
const merged = (): Repository => {
  const repository = new Repository();

  repository.migration("20261101100000_auth", "id-auth", [ORIGIN]);
  repository.write("tools-changes.json", '{\n  "20261101100000_auth": []\n}\n');
  repository.commit("chore(db): auth");
  repository.git("branch", "next");
  repository.migration("20261110100000_rules", "id-rules", ["id-auth"]);
  repository.migration("20261120100000_subjects", "id-subjects", ["id-rules"]);
  repository.commit("feat(core): rules and subjects");
  repository.git("switch", "--quiet", "next");
  repository.migration("20261105100000_investments", "id-investments", ["id-auth"]);
  repository.migration("20261105100005_investments_isolation", "id-isolation", ["id-investments"]);
  repository.write(
    "tools-changes.json",
    '{\n  "20261101100000_auth": [],\n  "20261105100005_investments_isolation": []\n}\n',
  );
  repository.write("check.ts", "// reads 20261105100000_investments/migration.sql\n");
  repository.write("notes.md", "`20261105100000_investments` becomes another name.\n");
  repository.commit("feat(core): investments");
  repository.git("switch", "--quiet", "-c", "chore/0.6-into-dev");
  repository.git("merge", "--quiet", "--no-edit", "dev");

  return repository;
};

describe("tools/migrations-after.sh", () => {
  it("dates the branch's migrations after the base's last, in order, and chains them", () => {
    const repository = merged();
    const run = repository.run("dev", "--at", "20261201090000");

    expect(run.err).toBe("");
    expect(run.status).toBe(0);
    expect(repository.migrations()).toEqual([
      "20261101100000_auth",
      "20261110100000_rules",
      "20261120100000_subjects",
      "20261201090000_investments",
      "20261201090001_investments_isolation",
    ]);
    // The first builds on dev's last; the next keeps its own parent.
    expect(repository.parents("20261201090000_investments")).toBe('"prevIds": ["id-subjects"],');
    expect(repository.parents("20261201090001_investments_isolation")).toBe(
      '"prevIds": ["id-investments"],',
    );
    // Only the parents' line changed, and the SQL not at all.
    expect(repository.read(`${FOLDER}/20261201090000_investments/snapshot.json`)).toBe(
      snapshot("id-investments", ["id-subjects"]),
    );
    expect(repository.read(`${FOLDER}/20261201090000_investments/migration.sql`)).toBe(
      "-- 20261105100000_investments\n",
    );
    // Every file that named a renamed folder names the new one.
    expect(repository.read("tools-changes.json")).toBe(
      '{\n  "20261101100000_auth": [],\n  "20261201090001_investments_isolation": []\n}\n',
    );
    expect(repository.read("check.ts")).toBe("// reads 20261201090000_investments/migration.sql\n");
    // A document's example keeps its name.
    expect(repository.read("notes.md")).toBe(
      "`20261105100000_investments` becomes another name.\n",
    );
    expect(run.out).toContain("20261105100000_investments -> 20261201090000_investments");
    expect(run.out).toContain("nothing was committed");
    expect(repository.git("log", "-1", "--format=%s")).toContain("Merge branch 'dev'");
    expect(repository.run("--check").status).toBe(0);
  });

  it("dates from the base's last migration when now comes before it", () => {
    const repository = merged();

    expect(repository.run("dev", "--at", "20261115000000").status).toBe(0);
    expect(repository.migrations().slice(3)).toEqual([
      "20261120100001_investments",
      "20261120100002_investments_isolation",
    ]);
  });

  it("does nothing more when run again once committed", () => {
    const repository = merged();

    repository.run("dev", "--at", "20261201090000");
    repository.commit("chore(db): date the milestone's migrations after dev's");

    const again = repository.run("dev");

    expect(again.status).toBe(0);
    expect(again.out).toContain("their names stay");
    expect(repository.git("status", "--porcelain")).toBe("");
  });

  it("dates again, after those it builds on, a migration merged into next after the cut", () => {
    const repository = merged();

    repository.run("dev", "--at", "20261201090000");
    repository.commit("chore(db): date the milestone's migrations after dev's");
    repository.git("switch", "--quiet", "next");
    repository.migration("20261106100000_envelopes", "id-envelopes", ["id-isolation"]);
    repository.commit("feat(core): envelopes");
    repository.git("switch", "--quiet", "chore/0.6-into-dev");
    repository.git("merge", "--quiet", "--no-edit", "next");

    const run = repository.run("dev", "--at", "20261202090000");

    expect(run.err).toBe("");
    expect(run.status).toBe(0);
    expect(repository.migrations().slice(3)).toEqual([
      "20261202090000_investments",
      "20261202090001_investments_isolation",
      "20261202090002_envelopes",
    ]);
    expect(repository.parents("20261202090000_investments")).toBe('"prevIds": ["id-subjects"],');
    expect(repository.parents("20261202090002_envelopes")).toBe('"prevIds": ["id-isolation"],');
  });

  it("chains two migrations made side by side on one parent into one line", () => {
    const repository = new Repository();

    repository.migration("20261101100000_auth", "id-auth", [ORIGIN]);
    repository.commit("chore(db): auth");
    repository.git("branch", "next");
    repository.migration("20261110100000_rules", "id-rules", ["id-auth"]);
    repository.commit("feat(core): rules");
    repository.git("switch", "--quiet", "next");
    repository.migration("20261105100000_prices", "id-prices", ["id-auth"]);
    repository.migration("20261105100005_envelopes", "id-envelopes", ["id-auth"]);
    repository.commit("feat(core): prices and envelopes, each from its own pull request");
    repository.git("merge", "--quiet", "--no-edit", "dev");

    const run = repository.run("dev", "--at", "20261201090000");

    expect(run.err).toBe("");
    expect(run.status).toBe(0);
    expect(repository.parents("20261201090000_prices")).toBe('"prevIds": ["id-rules"],');
    expect(repository.parents("20261201090001_envelopes")).toBe('"prevIds": ["id-prices"],');
  });

  it("refuses a migration's folder that is a symbolic link", () => {
    const repository = merged();

    symlinkSync(
      join(repository.work, FOLDER, "20261110100000_rules"),
      join(repository.work, FOLDER, "20991231000000_elsewhere"),
    );
    repository.commit("chore(db): a link");

    const run = repository.run("dev");

    expect(run.status).toBe(1);
    expect(run.err).toContain("20991231000000_elsewhere is a symbolic link");
  });

  it("keeps names that already come after the base's, and chains them all the same", () => {
    const repository = new Repository();

    repository.migration("20261101100000_auth", "id-auth", [ORIGIN]);
    repository.commit("chore(db): auth");
    repository.git("branch", "next");
    repository.migration("20261110100000_rules", "id-rules", ["id-auth"]);
    repository.commit("feat(core): rules");
    repository.git("switch", "--quiet", "next");
    repository.migration("20261112100000_prices", "id-prices", ["id-auth"]);
    repository.commit("feat(core): prices");
    repository.git("merge", "--quiet", "--no-edit", "dev");

    const run = repository.run("dev");

    expect(run.status).toBe(0);
    expect(run.out).toContain("their names stay");
    expect(repository.migrations()).toContain("20261112100000_prices");
    expect(repository.parents("20261112100000_prices")).toBe('"prevIds": ["id-rules"],');
  });

  it("does nothing on a branch with no migration of its own", () => {
    const repository = new Repository();

    repository.migration("20261101100000_auth", "id-auth", [ORIGIN]);
    repository.commit("chore(db): auth");
    repository.git("switch", "--quiet", "-c", "feat/1-page");

    const run = repository.run("dev");

    expect(run.status).toBe(0);
    expect(run.out).toContain("nothing to do");
  });

  it("refuses an unmerged base, a dirty tree, an edited base migration, and a misuse", () => {
    const unmerged = new Repository();

    unmerged.migration("20261101100000_auth", "id-auth", [ORIGIN]);
    unmerged.commit("chore(db): auth");
    unmerged.git("branch", "next");
    unmerged.migration("20261110100000_rules", "id-rules", ["id-auth"]);
    unmerged.commit("feat(core): rules");
    unmerged.git("switch", "--quiet", "next");

    const before = unmerged.run("dev");

    expect(before.status).toBe(1);
    expect(before.err).toContain("merge dev first");

    const changed = merged();

    changed.write("notes.txt", "not committed\n");
    expect(changed.run("dev").err).toContain("the tree has changes");

    const edited = merged();

    edited.write(`${FOLDER}/20261110100000_rules/migration.sql`, "-- edited\n");
    edited.commit("fix(db): edit a migration of dev");

    const refused = edited.run("dev");

    expect(refused.status).toBe(1);
    expect(refused.err).toContain("which are never edited");
    expect(edited.migrations()).toContain("20261105100000_investments");
    expect(merged().run("dev", "--at", "tomorrow").status).toBe(2);
    expect(merged().run().status).toBe(2);
  });

  it("checks that each parent exists and comes before its child, each id its own", () => {
    const repository = new Repository();

    repository.migration("20261101100000_auth", "id-auth", [ORIGIN]);
    repository.migration("20261102100000_rules", "id-rules", ["id-subjects"]);
    repository.migration("20261103100000_subjects", "id-subjects", ["id-auth"]);
    repository.migration("20261104100000_prices", "id-prices", ["id-gone"]);
    repository.migration("20261105100000_envelopes", "id-prices", ["id-auth"]);

    const check = repository.run("--check");

    expect(check.status).toBe(1);
    expect(check.err).toContain(
      "20261102100000_rules builds on 20261103100000_subjects, whose name does not come before its own",
    );
    expect(check.err).toContain(
      "20261104100000_prices builds on id-gone, which is no migration of this folder",
    );
    expect(check.err).toContain("20261105100000_envelopes has the id of 20261104100000_prices");
  });

  it("finds this repository's migrations built on one another in name order", () => {
    const run = spawnSync(SCRIPT, ["--check"], {
      cwd: join(import.meta.dirname, ".."),
      encoding: "utf8",
    });

    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
  });
});
