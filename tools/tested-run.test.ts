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
const OTHER_TREE = "fedcba9876543210fedcba9876543210fedcba98";
const FULL = `tested-${TREE}-full`;
const CHROMIUM = `tested-${TREE}-chromium`;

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

/** A job of a run's last attempt. */
type Job = { name: string; conclusion: string | null };

/** A run of a workflow as GitHub shows it, with the tree of its commit and its jobs. */
type Run = {
  id: number;
  status?: string;
  conclusion?: string | null;
  event?: string;
  workflow?: number;
  from?: string;
  tree?: string;
  jobs?: Array<Job>;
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

/** The jobs of a run of ci that passed in a scope: verify, ui, e2e and every shard. */
const passedJobs = (scope: string, ui: number, e2e: number): Array<Job> => [
  { name: "plan", conclusion: "success" },
  { name: "verify", conclusion: "success" },
  { name: "ui", conclusion: "success" },
  { name: "e2e", conclusion: "success" },
  ...Array.from({ length: ui }, (_, i) => ({
    name: `ui ${scope} ${i + 1}/${ui}`,
    conclusion: "success",
  })),
  ...Array.from({ length: e2e }, (_, i) => ({
    name: `e2e ${scope} ${i + 1}/${e2e}`,
    conclusion: "success",
  })),
  { name: "tested", conclusion: "success" },
];

const FULL_JOBS = passedJobs("full", 4, 6);
const CHROMIUM_JOBS = passedJobs("chromium", 2, 3);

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
    this.artifacts(FULL);
    this.artifacts(CHROMIUM);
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

  /** A run, the commit it ran on with its tree, and the jobs of its last attempt. */
  run(run: Run): void {
    const sha = `${String(run.id).padStart(4, "0")}${"c".repeat(36)}`;

    this.answer(
      `repos/${REPOSITORY}/actions/runs/${run.id}`,
      JSON.stringify({
        id: run.id,
        workflow_id: run.workflow ?? CI_WORKFLOW,
        event: run.event ?? "push",
        status: run.status ?? "completed",
        conclusion: run.conclusion === undefined ? "success" : run.conclusion,
        head_repository: { full_name: run.from ?? REPOSITORY },
        head_sha: sha,
        html_url: url(run.id),
      }),
    );
    this.answer(
      `repos/${REPOSITORY}/git/commits/${sha}`,
      JSON.stringify({ sha, tree: { sha: run.tree ?? TREE } }),
    );
    this.answer(
      `repos/${REPOSITORY}/actions/runs/${run.id}/jobs?per_page=100`,
      JSON.stringify({ jobs: run.jobs ?? FULL_JOBS }),
    );
  }

  find(...args: Array<string>): ScriptRun {
    const result = spawnSync(SCRIPT, args, { env: this.env, encoding: "utf8" });

    return { status: result.status, out: result.stdout, err: result.stderr };
  }
}

describe("tools/tested-run.sh", () => {
  it("finds a push, a nightly run or a run by hand that passed, for a full ask and a Chromium one", () => {
    for (const event of ["push", "schedule", "workflow_dispatch"]) {
      const api = new Api();

      api.artifacts(FULL, { name: FULL, run: 7 });
      api.run({ id: 7, event });

      for (const scope of ["full", "chromium"]) {
        const found = api.find(TREE, scope);

        expect(found.status).toBe(0);
        expect(found.out).toBe(`7 ${url(7)}\n`);
      }
    }
  });

  it("takes a Chromium run for a Chromium ask, never for a full one", () => {
    const api = new Api();

    api.artifacts(CHROMIUM, { name: CHROMIUM, run: 8 });
    api.run({ id: 8, jobs: CHROMIUM_JOBS });

    expect(api.find(TREE, "chromium").out).toBe(`8 ${url(8)}\n`);

    const full = api.find(TREE, "full");

    expect(full.status).toBe(1);
    expect(full.out).toBe("");
  });

  it("never counts a record whose run ran on another tree: a forged record", () => {
    const api = new Api();

    api.artifacts(FULL, { name: FULL, run: 9 });
    api.run({ id: 9, event: "workflow_dispatch", tree: OTHER_TREE });

    const found = api.find(TREE, "chromium");

    expect(found.status).toBe(1);
    expect(found.out).toBe("");
    expect(found.err).toContain(`whose tree is ${OTHER_TREE}: it does not count`);
  });

  it("never counts a pull request's run, which no commit ties to its tree", () => {
    const api = new Api();

    api.artifacts(FULL, { name: FULL, run: 10 });
    api.run({ id: 10, event: "pull_request" });

    const found = api.find(TREE, "full");

    expect(found.status).toBe(1);
    expect(found.err).toContain("it is a pull_request run, which no commit ties to a tree");
  });

  it("never takes a full record whose run shows no full shard, a missing one or a failed one", () => {
    const missing = FULL_JOBS.filter((job) => job.name !== "e2e full 4/6");
    const failed = FULL_JOBS.map((job) =>
      job.name === "ui full 2/4" ? { name: job.name, conclusion: "failure" } : job,
    );
    const noVerify = FULL_JOBS.filter((job) => job.name !== "verify");

    for (const jobs of [CHROMIUM_JOBS, missing, failed, noVerify]) {
      const api = new Api();

      api.artifacts(FULL, { name: FULL, run: 11 });
      api.run({ id: 11, jobs });

      const found = api.find(TREE, "full");

      expect(found.status).toBe(1);
      expect(found.err).toContain("its jobs do not show verify, ui and e2e passed");
    }
  });

  it("never counts a fork's record, whatever the run says", () => {
    const api = new Api();

    api.artifacts(FULL, { name: FULL, run: 12, from: FORK_ID }, { name: FULL, run: 13 });
    api.run({ id: 12, from: FORK });
    api.run({ id: 13, from: FORK });

    const found = api.find(TREE, "full");

    expect(found.status).toBe(1);
    expect(found.out).toBe("");
    expect(found.err).toContain(`run 13 recorded ${FULL}, but it comes from ${FORK}`);
    expect(found.err).not.toContain("run 12");
  });

  it("never counts a run that failed at its last attempt, nor one still running", () => {
    const api = new Api();

    api.artifacts(FULL, { name: FULL, run: 14 }, { name: FULL, run: 15 });
    api.run({ id: 14, conclusion: "failure" });
    api.run({ id: 15, status: "in_progress", conclusion: null });

    const found = api.find(TREE, "chromium");

    expect(found.status).toBe(1);
    expect(found.out).toBe("");
    expect(found.err).toContain("it is completed, failure at its last attempt");
    expect(found.err).toContain("it is in_progress, none at its last attempt");
  });

  it("never counts another workflow's artifact, an expired one, nor another name", () => {
    const api = new Api();

    api.artifacts(
      FULL,
      { name: FULL, run: 16 },
      { name: FULL, run: 17, expired: true },
      { name: `${FULL}-copy`, run: 18 },
    );
    api.run({ id: 16, workflow: 99 });
    api.run({ id: 17 });
    api.run({ id: 18 });

    const found = api.find(TREE, "full");

    expect(found.status).toBe(1);
    expect(found.out).toBe("");
    expect(found.err).toContain("run 16 recorded");
    expect(found.err).toContain("it is not a run of ci.yml");
  });

  it("takes the newest run that counts", () => {
    const api = new Api();

    api.artifacts(
      FULL,
      { name: FULL, run: 30 },
      { name: FULL, run: 32 },
      { name: FULL, run: 31 },
    );
    api.run({ id: 30 });
    api.run({ id: 31 });
    api.run({ id: 32, tree: OTHER_TREE });

    expect(api.find(TREE, "full").out).toBe(`31 ${url(31)}\n`);
  });

  it("refuses a wrong tree or scope, and never takes an unreadable API for no run", () => {
    const api = new Api();

    expect(api.find("abc123", "full").status).toBe(2);
    expect(api.find(TREE.toUpperCase(), "full").status).toBe(2);
    expect(api.find(TREE, "firefox").status).toBe(2);
    expect(api.find(TREE).status).toBe(2);

    api.forget(`repos/${REPOSITORY}/actions/artifacts?name=${FULL}&per_page=100`);

    const unreadable = api.find(TREE, "chromium");

    expect(unreadable.status).toBe(2);
    expect(unreadable.out).toBe("");
  });
});
