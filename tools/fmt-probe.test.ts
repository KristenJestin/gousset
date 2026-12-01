import { spawnSync } from "node:child_process";
import { copyFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "vite-plus/test";

// Temporary (#328): prints in verify's log the diff oxfmt would make to a file kept out of the
// formatting for one run. Removed with that file's entry in vite.config.ts.
const ROOT = join(import.meta.dirname, "..");
const FILE = "apps/e2e/tests/mcp-help.spec.ts";
const COPY = "apps/e2e/tests/fmt-probe-copy.ts";

test("prints the diff oxfmt would make", async ({ annotate }) => {
  copyFileSync(join(ROOT, FILE), join(ROOT, COPY));

  const formatted = spawnSync("vp", ["fmt", COPY], { cwd: ROOT, encoding: "utf8" });
  const diff = spawnSync("diff", ["-u", FILE, COPY], { cwd: ROOT, encoding: "utf8" });

  rmSync(join(ROOT, COPY));

  await annotate(`vp fmt: ${formatted.status} ${formatted.stdout} ${formatted.stderr}`);
  await annotate(diff.stdout === "" ? "No difference." : diff.stdout);
});
