// tools/tested-run.sh on made-up answers of GitHub's API (docs/ci-strategy.md, "One full run per
// tree"): a stand-in `gh` on the PATH answers each path from a JSON file the test writes, read
// through the call's own `--jq` filter, as gh does.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

const SCRIPT = join(import.meta.dirname, "tested-run.sh");

const REPOSITORY = "example/gousset";
const REPOSITORY_ID = 101;
const FORK = "someone/gousset";
const FORK_ID = 202;
const CI_WORKFLOW = 11;
const TREE = "0123456789abcdef0123456789abcdef01234567";

/** Answers `gh api <path> [--jq <filter>]` from `$FAKE_GH/<path, all but letters and digits as _>`. */
const FAKE_GH = `#!/usr/bin/env bash
path=$2
shift 2
filter=.
while [ $# -gt 0 ]; do
  case "$1" in --jq) filter=$2; shift 2 ;; *) shift ;; esac
done
file="$FAKE_GH/$(printf '%s' "$path" | tr -c 'A-Za-z0-9' '_')"
[ -f "$file" ] || { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
jq -r "$filter" "$file"
`;

/** An artifact as GitHub lists it: its name, and the run that made it. */
type Artifact = { name: string; run: number; expired?: boolean; from?: number };

/** A run of a workflow as GitHub shows it. */
type Run = {
  id: number;
  status: string;
  conclusion: string | null;
  workflow?: number;
  from?: string;
};

/** What the script did: its exit status and what it printed. */
type ScriptRun = { status: number | null; out: string; err: string };

const folders: Array<string> = [];

afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

const url = (run: number): string => `https://github.com/${REPOSITORY}/actions/runs/${run}`;

class Api {
  readonly folder = mkdtempSync(join(tmpdir(), "gousset-tested-run-"));
  readonly answers = join(this.folder, "answers");
  readonly env: NodeJS.ProcessEnv;

  constructor() {
    folders.push(this.folder);
    mkdirSync(this.answers);
    mkdirSync(join(this.folder, "bin"));
    writeFileSync(join(this.folder, "bin", "gh"), FAKE_GH);
    chmodSync(join(this.folder, "bin", "gh"), 0o755);
    this.env = {
      PATH: `${join(this.folder, "bin")}:${process.env.PATH ?? ""}`,
      HOME: this.folder,
      GH_REPO: REPOSITORY,
      FAKE_GH: this.answers,
    };
    this.answer(`repos/${REPOSITORY}`, JSON.stringify({ id: REPOSITORY_ID }));
    this.answer(`repos/${REPOSITORY}/actions/workflows/ci.yml`, JSON.stringify({ id: CI_WORKFLOW }));
    this.artifacts(`tested-${TREE}-full`);
    this.artifacts(`tested-${TREE}-chromium`);
  }

  /** The file the stand-in `gh` answers `path` from. */
  file(path: string): string {
    return join(this.answers, path.replaceAll(/[^A-Za-z0-9]/g, "_"));
  }

  answer(path: string, json: string): void {
    writeFileSync(this.file(path), json);
  }

  forget(path: string): void {
    rmSync(this.file(path));
  }

  /** The artifacts named `name`, as GitHub lists them for that name. */
  artifacts(name: string, ...artifacts: Array<Artifact>): void {
    const listed = artifacts.map((artifact) => ({
      name: artifact.name,
      expired: artifact.expired ?? false,
      workflow_run: {
        id: artifact.run,
        repository_id: REPOSITORY_ID,
        head_repository_id: artifact.from ?? REPOSITORY_ID,
      },
    }));

    this.answer(
      `repos/${REPOSITORY}/actions/artifacts?name=${name}&per_page=100`,
      JSON.stringify({ artifacts: listed }),
    );
  }

  run(run: Run): void {
    this.answer(
      `repos/${REPOSITORY}/actions/runs/${run.id}`,
      JSON.stringify({
        id: run.id,
        workflow_id: run.workflow ?? CI_WORKFLOW,
        status: run.status,
        conclusion: run.conclusion,
        head_repository: { full_name: run.from ?? REPOSITORY },
        html_url: url(run.id),
      }),
    );
  }

  find(...args: Array<string>): ScriptRun {
    const result = spawnSync(SCRIPT, args, { env: this.env, encoding: "utf8" });

    return { status: result.status, out: result.stdout, err: result.stderr };
  }
}

describe("tools/tested-run.sh", () => {
  it("finds a run that passed with every browser, for a full ask and a Chromium one", () => {
    const api = new Api();

    api.artifacts(`tested-${TREE}-full`, { name: `tested-${TREE}-full`, run: 7 });
    api.run({ id: 7, status: "completed", conclusion: "success" });

    for (const scope of ["full", "chromium"]) {
      const found = api.find(TREE, scope);

      expect(found.status).toBe(0);
      expect(found.out).toBe(`7 ${url(7)}\n`);
    }
  });

  it("takes a Chromium run for a Chromium ask, never for a full one", () => {
    const api = new Api();

    api.artifacts(`tested-${TREE}-chromium`, { name: `tested-${TREE}-chromium`, run: 8 });
    api.run({ id: 8, status: "completed", conclusion: "success" });

    expect(api.find(TREE, "chromium").out).toBe(`8 ${url(8)}\n`);

    const full = api.find(TREE, "full");

    expect(full.status).toBe(1);
    expect(full.out).toBe("");
  });

  it("never counts a fork's record, whatever the run says", () => {
    const api = new Api();

    api.artifacts(
      `tested-${TREE}-full`,
      { name: `tested-${TREE}-full`, run: 9, from: FORK_ID },
      { name: `tested-${TREE}-full`, run: 10 },
    );
    api.run({ id: 9, status: "completed", conclusion: "success", from: FORK });
    api.run({ id: 10, status: "completed", conclusion: "success", from: FORK });

    const found = api.find(TREE, "full");

    expect(found.status).toBe(1);
    expect(found.out).toBe("");
    expect(found.err).toContain(`run 10, which recorded tested-${TREE}-full, comes from ${FORK}`);
  });

  it("never counts a run that failed at its last attempt, nor one still running", () => {
    const api = new Api();

    api.artifacts(
      `tested-${TREE}-full`,
      { name: `tested-${TREE}-full`, run: 11 },
      { name: `tested-${TREE}-full`, run: 12 },
    );
    api.run({ id: 11, status: "completed", conclusion: "failure" });
    api.run({ id: 12, status: "in_progress", conclusion: null });

    const found = api.find(TREE, "chromium");

    expect(found.status).toBe(1);
    expect(found.out).toBe("");
    expect(found.err).toContain("run 11 recorded");
    expect(found.err).toContain("is completed, failure at its last attempt");
    expect(found.err).toContain("is in_progress, none at its last attempt");
  });

  it("never counts another workflow's artifact, an expired one, nor another name", () => {
    const api = new Api();

    api.artifacts(
      `tested-${TREE}-full`,
      { name: `tested-${TREE}-full`, run: 13 },
      { name: `tested-${TREE}-full`, run: 14, expired: true },
      { name: `tested-${TREE}-full-copy`, run: 15 },
    );
    api.run({ id: 13, status: "completed", conclusion: "success", workflow: 99 });
    api.run({ id: 14, status: "completed", conclusion: "success" });
    api.run({ id: 15, status: "completed", conclusion: "success" });

    const found = api.find(TREE, "full");

    expect(found.status).toBe(1);
    expect(found.out).toBe("");
    expect(found.err).toContain("an artifact of run 13, not of ci.yml");
  });

  it("takes the newest run that counts", () => {
    const api = new Api();

    api.artifacts(
      `tested-${TREE}-full`,
      { name: `tested-${TREE}-full`, run: 30 },
      { name: `tested-${TREE}-full`, run: 32 },
      { name: `tested-${TREE}-full`, run: 31 },
    );
    api.run({ id: 30, status: "completed", conclusion: "success" });
    api.run({ id: 31, status: "completed", conclusion: "success" });
    api.run({ id: 32, status: "completed", conclusion: "cancelled" });

    expect(api.find(TREE, "full").out).toBe(`31 ${url(31)}\n`);
  });

  it("refuses a wrong tree or scope, and never takes an unreadable API for no run", () => {
    const api = new Api();

    expect(api.find("abc123", "full").status).toBe(2);
    expect(api.find(TREE.toUpperCase(), "full").status).toBe(2);
    expect(api.find(TREE, "firefox").status).toBe(2);
    expect(api.find(TREE).status).toBe(2);

    api.forget(`repos/${REPOSITORY}/actions/artifacts?name=tested-${TREE}-full&per_page=100`);

    const unreadable = api.find(TREE, "chromium");

    expect(unreadable.status).toBe(2);
    expect(unreadable.out).toBe("");
  });
});
