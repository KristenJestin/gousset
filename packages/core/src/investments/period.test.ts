import { describe, expect, test } from "vite-plus/test";

import { periodBetween } from "./period";

// How long an annualised return was measured over (#511): "+13.6% a year, over 1 year and 11
// months", never "a year, since" for 23 months (docs/design/inventory.md, "Annualised return").
// Whole months, to the nearest; every day is invented.

describe("the period a return is measured over", () => {
  test("23 months read as 1 year and 11 months, not as one year", () => {
    expect(periodBetween("2025-01-12", "2026-12-07")).toEqual({ years: 1, months: 11 });
  });

  test("whole years have no months", () => {
    expect(periodBetween("2024-11-15", "2026-11-15")).toEqual({ years: 2, months: 0 });
  });

  test("a part of a month rounds to the nearest", () => {
    expect(periodBetween("2025-01-01", "2026-01-10")).toEqual({ years: 1, months: 0 });
    expect(periodBetween("2025-01-01", "2026-01-20")).toEqual({ years: 1, months: 1 });
  });

  test("under a year, months alone; the same day, none", () => {
    expect(periodBetween("2026-03-01", "2026-11-01")).toEqual({ years: 0, months: 8 });
    expect(periodBetween("2026-11-01", "2026-11-01")).toEqual({ years: 0, months: 0 });
  });
});
