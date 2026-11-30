import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "vite-plus/test";

// TEMPORARY (#286): these files were written where no formatter runs. They are out of `vp fmt`
// meanwhile (`FORMATTED_BY_HAND` in vite.config.ts), and this prints in the log what the formatter
// changes in each, for the next commit to write them as it does. Removed before the pull request
// is ready, with that list.
const FORMATTED_BY_HAND = [
  "apps/e2e/src/user-data.ts",
  "apps/e2e/tests/loan-schedule-mcp.spec.ts",
  "apps/e2e/tests/user-data-isolation.spec.ts",
  "packages/core/src/account-store-database.ts",
  "packages/core/src/account-store.ts",
  "packages/core/src/accounts.ts",
  "packages/core/src/balances.test.ts",
  "packages/core/src/balances.ts",
  "packages/core/src/errors.ts",
  "packages/core/src/expenses/expenses.ts",
  "packages/core/src/export/archive.test.ts",
  "packages/core/src/export/tables.ts",
  "packages/core/src/imports/run.ts",
  "packages/core/src/index.ts",
  "packages/core/src/line-store-database.ts",
  "packages/core/src/line-store.ts",
  "packages/core/src/lines.ts",
  "packages/core/src/loans/loans.ts",
  "packages/core/src/loans/matching.test.ts",
  "packages/core/src/loans/matching.ts",
  "packages/core/src/loans/schedule.test.ts",
  "packages/core/src/loans/schedule.ts",
  "packages/core/src/merchants/default-classification.ts",
  "packages/core/src/month-rows.ts",
  "packages/core/src/month.test.ts",
  "packages/core/src/month.ts",
  "packages/core/src/subjects/costs.ts",
  "packages/core/src/subjects/equity.test.ts",
  "packages/core/src/subjects/subjects.ts",
  "packages/core/src/transfers/pair-lines.ts",
  "packages/core/src/transfers/transfers.ts",
  "packages/db/src/migrations/20261130180000_loan_instalment/snapshot.json",
  "packages/db/src/migrations/20261130180010_entry_part_amount_not_negative/snapshot.json",
  "packages/db/src/schema/ledger.ts",
  "packages/mcp/src/guards.test.ts",
  "packages/mcp/src/tools/accounts-writes.test.ts",
  "packages/mcp/src/tools/accounts.test.ts",
  "packages/mcp/src/tools/accounts.ts",
  "packages/mcp/src/tools/lines.test.ts",
  "packages/mcp/src/tools/lines.ts",
  "packages/mcp/src/tools/month.test.ts",
  "packages/mcp/src/tools/month.ts",
  "packages/mcp/src/tools/subjects.test.ts",
  "packages/mcp/src/tools/subjects.ts",
  "packages/ui/e2e/stories.e2e.ts",
  "packages/ui/src/components/loan-schedule-mockups.stories.tsx",
];

test("prints what the formatter changes in the files written by hand (temporary, #286)", () => {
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
