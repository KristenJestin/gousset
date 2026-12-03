import { Result } from "effect";
import { describe, expect, test } from "vite-plus/test";

import { checkAccountChange, checkDeclaration, checkStart } from "./declaration";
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
  labelPattern: null,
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
  test("keeps a label pattern trimmed, and an empty one as none", () => {
    const pattern = checkDeclaration({ ...SALARY, labelPattern: "  Example Corp " });
    const empty = checkDeclaration({ ...SALARY, labelPattern: "  " });

    expect(Result.isSuccess(pattern) && pattern.success.labelPattern).toBe("Example Corp");
    expect(Result.isSuccess(empty) && empty.success.labelPattern).toBe(null);
  });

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
    [{ labelPattern: "x".repeat(121) }, "label_pattern"],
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

describe("the account of a payment moved", () => {
  const held = { currency: "EUR", tolerance: { kind: "exact" } } as const;
  const approx = { currency: "EUR", tolerance: { kind: "amount", minor: 200 } } as const;

  test("to an account of the same currency, the amount stays", () => {
    expect(checkAccountChange(held, "EUR", {})).toBeNull();
  });

  test("to another currency, it takes a new amount: 9.99 EUR is never 999 yen", () => {
    expect(checkAccountChange(held, "JPY", {})).toBe("currency");
    expect(checkAccountChange(held, "JPY", { amountMinor: 1500 })).toBeNull();
  });

  test("and a new tolerance when it is an amount, since that one is in the old currency", () => {
    expect(checkAccountChange(approx, "KWD", { amountMinor: 9990 })).toBe("currency");
    expect(
      checkAccountChange(approx, "KWD", {
        amountMinor: 9990,
        tolerance: { kind: "amount", minor: 500 },
      }),
    ).toBeNull();
    expect(
      checkAccountChange(approx, "KWD", {
        amountMinor: 9990,
        tolerance: { kind: "percent", percent: 5 },
      }),
    ).toBeNull();
  });
});

describe("the first day of a payment paused or ended", () => {
  test("is no later than the day it was paused or ended", () => {
    expect(checkStart("2026-03-01", { pausedSince: null, endedOn: null })).toBeNull();
    expect(
      checkStart("2026-03-01", { pausedSince: "2026-03-01", endedOn: "2026-06-01" }),
    ).toBeNull();
    expect(checkStart("2026-03-02", { pausedSince: "2026-03-01", endedOn: null })).toBe("start");
    expect(checkStart("2026-06-02", { pausedSince: null, endedOn: "2026-06-01" })).toBe("start");
  });
});

describe("a declaration whose days are out of order", () => {
  test.each([
    [{ startsOn: "2026-06-02", endsOn: "2026-06-01" }, "end"],
    [{ startsOn: "2026-06-01", endsOn: "2026-06-01" }, "kept"],
  ] satisfies ReadonlyArray<[Partial<PlannedDeclaration>, string]>)("%j: %s", (change, reason) => {
    expect(reasonOf({ ...SALARY, ...change })).toBe(reason);
  });
});
