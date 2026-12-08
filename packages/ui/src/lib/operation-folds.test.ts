import { describe, expect, it } from "vite-plus/test";

import { operationFolds } from "./operation-folds";

// An investment account's operations folded by month (#511; docs/prototypes/1.0/04-investments.html,
// decision 5): the latest month open, each of the two before it one row, the rest of their year
// one row, each older year one row. Every count is invented.

const month = (key: string, operations: number, dividends = 0) => ({
  month: key,
  operations,
  dividends,
});

const MONTHS = [
  month("2026-11", 4),
  month("2026-10", 4),
  month("2026-09", 5, 1),
  month("2026-08", 4),
  month("2026-02", 31),
  month("2025-12", 8),
  month("2025-01", 40),
];

describe("an investment account's operations folded by month", () => {
  it("opens the latest month, then the two before it, the rest of their year, each older year", () => {
    expect(operationFolds(MONTHS, "2026-12-07")).toEqual({
      current: "2026-12",
      folds: [
        {
          id: "2026-11",
          kind: "month",
          year: "2026",
          month: "2026-11",
          from: "2026-11-01",
          to: "2026-11-30",
          operations: 4,
          dividends: 0,
        },
        {
          id: "2026-10",
          kind: "month",
          year: "2026",
          month: "2026-10",
          from: "2026-10-01",
          to: "2026-10-31",
          operations: 4,
          dividends: 0,
        },
        {
          id: "2026-09",
          kind: "month",
          year: "2026",
          month: "2026-09",
          from: "2026-09-01",
          to: "2026-09-30",
          operations: 5,
          dividends: 1,
        },
        {
          id: "earlier-2026",
          kind: "earlier",
          year: "2026",
          month: null,
          from: "2026-01-01",
          to: "2026-08-31",
          operations: 35,
          dividends: 0,
        },
        {
          id: "2025",
          kind: "year",
          year: "2025",
          month: null,
          from: "2025-01-01",
          to: "2025-12-31",
          operations: 48,
          dividends: 0,
        },
      ],
    });
  });

  it("says nothing of the month under way when it has operations: it is the one open", () => {
    const folds = operationFolds(MONTHS, "2026-11-30");

    expect(folds.current).toBeNull();
    expect(folds.folds[0]?.id).toBe("2026-11");
  });

  it("a month shown alone in an older year makes its year's row the rest of it", () => {
    const folds = operationFolds(
      [
        month("2026-01", 2),
        month("2025-12", 3),
        month("2025-11", 1),
        month("2025-03", 6),
        month("2024-05", 1),
      ],
      "2026-01-20",
    );

    expect(folds.folds.map((each) => [each.id, each.from, each.to, each.operations])).toEqual([
      ["2026-01", "2026-01-01", "2026-01-31", 2],
      ["2025-12", "2025-12-01", "2025-12-31", 3],
      ["2025-11", "2025-11-01", "2025-11-30", 1],
      ["earlier-2025", "2025-01-01", "2025-10-31", 6],
      ["2024", "2024-01-01", "2024-12-31", 1],
    ]);
  });

  it("no operation, no fold", () => {
    expect(operationFolds([], "2026-12-07")).toEqual({ current: null, folds: [] });
  });
});
