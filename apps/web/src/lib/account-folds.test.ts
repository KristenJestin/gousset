import { describe, expect, test } from "vite-plus/test";

import { accountFolds } from "./account-folds";

const eur = (minor: number) => ({ minor, currency: "EUR" });

const summary = (count: number, net: { minor: number }) => `${count} · ${net.minor}`;

const MONTHS = [
  { month: "2026-12", lines: 3, net: eur(217_591) },
  { month: "2026-11", lines: 9, net: eur(7052) },
  { month: "2026-10", lines: 11, net: eur(-12_040) },
  { month: "2026-09", lines: 8, net: eur(100) },
  { month: "2026-08", lines: 2, net: eur(-50) },
  { month: "2025-12", lines: 4, net: eur(400) },
];

// #509, decisions 5 and 10: the latest months alone, the rest of their year in one fold, each
// older year in one; a savings account's lines by year.
describe("accountFolds", () => {
  test("gives the three latest months alone, then the rest of their year, then each older year", () => {
    const folds = accountFolds(MONTHS, "month", "en", summary);

    expect(folds.map((fold) => [fold.id, fold.title, fold.summary, fold.from, fold.to])).toEqual([
      ["2026-12", "December 2026", "3 · 217591", "2026-12-01", "2026-12-31"],
      ["2026-11", "November 2026", "9 · 7052", "2026-11-01", "2026-11-30"],
      ["2026-10", "October 2026", "11 · -12040", "2026-10-01", "2026-10-31"],
      ["earlier-2026", "Earlier in 2026", "10 · 50", "2026-01-01", "2026-09-30"],
      ["2025", "2025", "4 · 400", "2025-01-01", "2025-12-31"],
    ]);
  });

  test("gives a savings account's lines a year at a time", () => {
    const folds = accountFolds(MONTHS, "year", "en", summary);

    expect(folds.map((fold) => [fold.id, fold.summary, fold.from, fold.to])).toEqual([
      ["2026", "33 · 212653", "2026-01-01", "2026-12-31"],
      ["2025", "4 · 400", "2025-01-01", "2025-12-31"],
    ]);
  });

  test("gives no fold to an account with no line", () => {
    expect(accountFolds([], "month", "en", summary)).toEqual([]);
  });
});
