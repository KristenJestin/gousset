import { spawnSync } from "node:child_process";
import { copyFileSync, rmSync } from "node:fs";
import { extname, join } from "node:path";

import { expect, test } from "vite-plus/test";

// Temporary (#387): prints in verify's log the diff oxfmt would make to the files kept out of the
// formatting for one run. Removed with their entries in vite.config.ts.
const ROOT = join(import.meta.dirname, "..");

const FILES = [
  "packages/mcp/src/tools/accounts.ts",
  "packages/mcp/src/tools/accounts.test.ts",
  "packages/mcp/src/tools/accounts-writes.test.ts",
  "apps/e2e/tests/accounts-help-mcp.spec.ts",
];

const diffOf = (file: string, index: number): string => {
  const copy = `tools/fmt-probe-copy-${index}${extname(file)}`;

  copyFileSync(join(ROOT, file), join(ROOT, copy));

  const formatted = spawnSync("vp", ["fmt", copy], { cwd: ROOT, encoding: "utf8" });
  const diff = spawnSync("diff", ["-u", file, copy], { cwd: ROOT, encoding: "utf8" });

  rmSync(join(ROOT, copy));

  return formatted.status === 0 ? diff.stdout : `${file}: vp fmt failed ${formatted.stderr}`;
};

// It fails when oxfmt would change a file, so that its diff ends the log.
test("prints the diff oxfmt would make", () => {
  expect(FILES.map(diffOf).join("")).toBe("");
});
