import { describe, expect, test } from "vite-plus/test";

import { importedToOf, monthsOf } from "./history";
import type { AccountReach } from "./history";

// The import screen's folds and its accounts' column (#510): what the database gives, worded.

/** Noon on that day in the run's time zone: its month never depends on where the test runs. */
const at = (day: string) => new Date(`${day}T12:00:00`).toISOString();

describe("monthsOf", () => {
  test("counts each month's files and new lines, newest first, undone files without lines", () => {
    expect(
      monthsOf([
        { createdAt: at("2026-12-07"), status: "done", linesAdded: 3 },
        { createdAt: at("2026-11-30"), status: "done", linesAdded: 5 },
        { createdAt: at("2026-12-01"), status: "undone", linesAdded: 9 },
        { createdAt: at("2026-11-02"), status: "done", linesAdded: 7 },
        { createdAt: at("2025-01-15"), status: "done", linesAdded: 1 },
      ]),
    ).toEqual([
      { month: "2026-12", files: 2, linesAdded: 3 },
      { month: "2026-11", files: 2, linesAdded: 12 },
      { month: "2025-01", files: 1, linesAdded: 1 },
    ]);
  });

  test("has no month without a file", () => {
    expect(monthsOf([])).toEqual([]);
  });
});

const account = (name: string, more: Partial<AccountReach> = {}): AccountReach => ({
  id: name,
  name,
  kind: "current",
  mode: "lines",
  openedOn: null,
  closedOn: null,
  importedTo: null,
  statementTo: null,
  keptByHand: false,
  ...more,
});

describe("importedToOf", () => {
  const today = "2026-12-07";

  test("puts the accounts behind first, the oldest day first, then the others by day", () => {
    const { accounts } = importedToOf(today, [
      account("Current account", { importedTo: "2026-12-07" }),
      account("Deferred card", { kind: "card", importedTo: "2026-12-06" }),
      account("Livret A", { kind: "savings", importedTo: "2026-11-30" }),
      account("Northbank PEA", { kind: "investment", importedTo: "2026-11-30" }),
      account("New account"),
    ]);

    expect(accounts.map((each) => [each.name, each.importedTo, each.behind])).toEqual([
      ["New account", null, true],
      ["Livret A", "2026-11-30", true],
      ["Northbank PEA", "2026-11-30", true],
      ["Deferred card", "2026-12-06", true],
      ["Current account", "2026-12-07", false],
    ]);
  });

  test("reads a statement's balance when no import reaches further", () => {
    const { accounts } = importedToOf(today, [
      account("Savings", { importedTo: "2026-11-30", statementTo: "2026-12-07" }),
    ]);

    expect(accounts[0]).toMatchObject({ importedTo: "2026-12-07", behind: false });
  });

  test("asks nothing of a loan kept by its schedule, nor of an account kept by hand", () => {
    const { accounts } = importedToOf(today, [
      account("Mortgage", { kind: "loan", keptByHand: true }),
      account("MealCard", { kind: "benefit", keptByHand: true }),
      account("House", { kind: "loan", mode: "balance" }),
      account("Current account", { importedTo: "2026-12-07" }),
    ]);

    expect(accounts.map((each) => [each.name, each.asks, each.behind])).toEqual([
      ["Current account", "statements", false],
      ["House", "schedule", false],
      ["MealCard", "hand", false],
      ["Mortgage", "schedule", false],
    ]);
  });

  test("sets apart an account closed this month and imported to its closing day", () => {
    const { accounts, closed } = importedToOf(today, [
      account("Old savings", { closedOn: "2026-12-05", importedTo: "2026-12-05" }),
      account("Older savings", { closedOn: "2026-11-20", importedTo: "2026-11-20" }),
      account("Closed behind", { closedOn: "2026-12-05", importedTo: "2026-11-30" }),
    ]);

    expect(accounts.map((each) => [each.name, each.behind])).toEqual([["Closed behind", true]]);
    expect(closed).toEqual([{ name: "Old savings", closedOn: "2026-12-05" }]);
  });
});
