import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "vite-plus/test";

// TEMPORARY (#258): these files were written where no formatter runs. They are out of `vp fmt`
// meanwhile (`FORMATTED_BY_HAND` in vite.config.ts), and this prints in the log what the formatter
// changes in each, for the next commit to write them as it does. Removed before the pull request
// is ready, with that list.
const FORMATTED_BY_HAND = [
  "apps/e2e/tests/mcp-import-library.spec.ts",
  "apps/web/src/functions/import-profile-inputs.test.ts",
  "apps/web/src/functions/import-profiles.ts",
  "packages/core/src/imports/library-copies.test.ts",
  "packages/core/src/imports/profiles.ts",
  "packages/import/src/operations.test.ts",
  "packages/import/src/paypal.test.ts",
  "packages/mcp/src/tools/imports.ts",
  "packages/ui/e2e/csv-preview.e2e.ts",
];

test("prints what the formatter changes in the files written by hand (temporary, #258)", () => {
  const root = join(import.meta.dirname, "..", "..", "..");
  const scratch = mkdtempSync(join(tmpdir(), "formatted-by-hand-"));

  const copies = FORMATTED_BY_HAND.map((file, index) => {
    const copy = join(scratch, `${String(index)}-${basename(file)}`);

    copyFileSync(join(root, file), copy);

    return copy;
  });

  const formatted = spawnSync("pnpm", ["exec", "vp", "fmt", ...copies], {
    cwd: root,
    encoding: "utf8",
  });

  process.stdout.write(`vp fmt: ${formatted.stdout}${formatted.stderr}\n`);

  for (const [index, file] of FORMATTED_BY_HAND.entries()) {
    const diff = spawnSync(
      "git",
      ["diff", "--no-index", "--", join(root, file), copies[index] ?? ""],
      { encoding: "utf8" },
    );

    process.stdout.write(`=== ${file}\n${diff.stdout}`);
  }
});
