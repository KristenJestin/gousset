import { spawnSync } from "node:child_process";
import { copyFileSync, rmSync } from "node:fs";
import { extname, join } from "node:path";

import { test } from "vite-plus/test";

// Temporary (#209): prints in verify's log the diff oxfmt would make to the files kept out of the
// formatting for one run. Removed with their entries in vite.config.ts.
const ROOT = join(import.meta.dirname, "..");

const FILES = [
  "apps/web/src/components/account-form.tsx",
  "apps/web/src/routes/_authed/settings/banks.tsx",
  "packages/core/src/accounts.test.ts",
  "packages/core/src/balances.ts",
  "packages/mcp/src/tools/accounts-writes.test.ts",
  "packages/ui/src/lib/bank-choices.test.ts",
];

const diffOf = (file: string, index: number): string => {
  const copy = `tools/fmt-probe-copy-${index}${extname(file)}`;

  copyFileSync(join(ROOT, file), join(ROOT, copy));

  const formatted = spawnSync("vp", ["fmt", copy], { cwd: ROOT, encoding: "utf8" });
  const diff = spawnSync("diff", ["-u", file, copy], { cwd: ROOT, encoding: "utf8" });

  rmSync(join(ROOT, copy));

  const ran = `${file}: vp fmt ${formatted.status} ${formatted.stdout} ${formatted.stderr}`;

  return `${ran}\n${diff.stdout === "" ? "no difference." : diff.stdout}`;
};

test("prints the diff oxfmt would make", async ({ annotate }) => {
  await annotate(FILES.map(diffOf).join("\n"));
});
