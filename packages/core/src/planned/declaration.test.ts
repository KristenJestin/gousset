import { Result } from "effect";
import { describe, expect, test } from "vite-plus/test";

import { checkDeclaration } from "./declaration";
import type { PlannedDeclaration } from "./declaration";

// What a planned payment's declaration must hold (#278), before the database is asked. "Salary -
// Example Corp" is one of #277's invented four.

const SALARY: PlannedDeclaration = {
  name: "  Salary - Example Corp ",
  accountId: "0190a7f0-0000-7000-8000-000000000001",
  kind: "income",
  amountMinor: 215_000,
  tolerance: { kind: "percent", percent: 5 },
  categoryId: null,
  merchantId: null,
  rhythm: "monthly",
  every: 1,
  dayRule: "last_business_day",
  shift: "none",
  startsOn: "2026-01-01",
  endsOn: null,
  count: null,
};

const reasonOf = (declared: PlannedDeclaration) => {
  const checked = checkDeclaration(declared);

  return Result.isFailure(checked) ? checked.failure.reason : "kept";
};

describe("a declaration", () => {
  test("is kept with its name trimmed", () => {
    const checked = checkDeclaration(SALARY);

    expect(Result.isSuccess(checked) && checked.success.name).toBe("Salary - Example Corp");
  });

  test.each([
    [{ name: " " }, "name"],
    [{ name: "x".repeat(121) }, "name"],
    [{ amountMinor: 0 }, "amount"],
    [{ tolerance: { kind: "percent", percent: 0 } }, "tolerance"],
    [{ tolerance: { kind: "amount", minor: 0 } }, "tolerance"],
    [{ every: 13 }, "every"],
    [{ rhythm: "weekly" }, "day_rule"],
    [{ shift: "after" }, "shift"],
    [{ endsOn: "2025-12-31" }, "end"],
    [{ endsOn: "2026-12-31", count: 12 }, "end"],
    [{ count: 1201 }, "end"],
  ] satisfies ReadonlyArray<[Partial<PlannedDeclaration>, string]>)(
    "is refused for %j: %s",
    (change, reason) => {
      expect(reasonOf({ ...SALARY, ...change })).toBe(reason);
    },
  );
});
