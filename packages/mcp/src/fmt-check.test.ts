import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";

// TEMPORARY (#301): the subjects tool was written where no formatter runs. It is out of `vp fmt`
// meanwhile (vite.config.ts), and this prints in the log what the formatter changes in it, for the
// next commit to write it as it does. Removed before the pull request is ready, with that line.
const FILE = "packages/mcp/src/tools/subjects.ts";

test("prints what the formatter changes in the subjects tool (temporary, #301)", () => {
  const root = join(import.meta.dirname, "..", "..", "..");
  const copy = join(mkdtempSync(join(tmpdir(), "formatted-by-hand-")), "subjects.ts");

  copyFileSync(join(root, FILE), copy);

  const formatted = spawnSync("pnpm", ["exec", "vp", "fmt", copy], {
    cwd: root,
    encoding: "utf8",
  });

  const diff = spawnSync("git", ["diff", "--no-index", "--", join(root, FILE), copy], {
    encoding: "utf8",
  });

  process.stdout.write(`vp fmt: ${formatted.stdout}${formatted.stderr}\n=== ${FILE}\n${diff.stdout}\n`);
  expect(formatted.status).toBe(0);
});
