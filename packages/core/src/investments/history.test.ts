import { describe, expect, test } from "vite-plus/test";

import { decimalOf } from "./decimal";
import { accountHistory, overallHistory } from "./history";
import type { HistoryFacts } from "./history";

// An investment account's value over time and its net contributions beneath it (#399), as its
// chart draws them and the MCP door's `history` reads them. Every amount is invented.

const BALANCE: HistoryFacts = {
  currency: "EUR",
  mode: "balance",
  day: "2026-11-30",
  opening: { day: "2026-09-01", minor: 0 },
  contributions: [
    { day: "2026-09-01", minor: 50_000 },
    { day: "2026-10-15", minor: 25_000 },
  ],
  noted: [
    { day: "2026-09-30", minor: 51_200 },
    { day: "2026-10-31", minor: 77_400 },
    { day: "2026-11-20", minor: 81_230 },
  ],
  cash: [],
  held: [],
};

/** A unit count, exact: `2` units is `decimalOf(2n * 10n ** 10n)`. */
const units = (whole: number) => decimalOf(BigInt(whole) * 10n ** 10n);

describe("an account kept by its balance", () => {
  test("draws its value through its noted balances, its contributions cumulated beneath", () => {
    expect(accountHistory(BALANCE).points).toEqual([
      { day: "2026-09-30", valueMinor: 51_200, contributedMinor: 50_000, read: true },
      // A contribution between two noted balances: the value drawn between them, not read.
      { day: "2026-10-15", valueMinor: 63_877, contributedMinor: 75_000, read: false },
      { day: "2026-10-31", valueMinor: 77_400, contributedMinor: 75_000, read: true },
      { day: "2026-11-20", valueMinor: 81_230, contributedMinor: 75_000, read: true },
    ]);
  });

  test("ends on its last noted balance, as its figures do", () => {
    const later = {
      ...BALANCE,
      contributions: [...BALANCE.contributions, { day: "2026-11-25", minor: 10_000 }],
    };

    expect(accountHistory(later).points.at(-1)?.day).toBe("2026-11-20");
  });

  test("counts its opening balance among what came in", () => {
    const opened = { ...BALANCE, opening: { day: "2026-09-01", minor: 10_000 } };

    expect(accountHistory(opened).points[0]?.contributedMinor).toBe(60_000);
  });

  test("keeps the last balance noted on a day", () => {
    const twice = {
      ...BALANCE,
      noted: [
        { day: "2026-09-30", minor: 51_000 },
        { day: "2026-09-30", minor: 51_200 },
      ],
    };

    expect(accountHistory(twice).points).toEqual([
      { day: "2026-09-30", valueMinor: 51_200, contributedMinor: 50_000, read: true },
    ]);
  });

  test("has no point before a balance is noted", () => {
    expect(accountHistory({ ...BALANCE, noted: [] }).points).toEqual([]);
  });
});

const LINES: HistoryFacts = {
  currency: "EUR",
  mode: "lines",
  day: "2026-11-03",
  opening: { day: "2026-11-01", minor: 0 },
  contributions: [{ day: "2026-11-01", minor: 100_000 }],
  noted: [],
  // The deposit, then the purchase's cash.
  cash: [
    { day: "2026-11-01", minor: 100_000 },
    { day: "2026-11-02", minor: -60_000 },
  ],
  held: [
    {
      currency: "EUR",
      operations: [
        {
          kind: "purchase",
          bookedOn: "2026-11-02",
          lineId: "line-1",
          amountMinor: -60_000,
          quantity: units(5),
        },
      ],
      fetched: [
        { day: "2026-11-02", price: "120", currency: "EUR" },
        { day: "2026-11-03", price: "125.5", currency: "EUR" },
      ],
      entered: [],
    },
  ],
};

describe("an account kept by its lines", () => {
  test("is worth its cash and its positions at their price of each day", () => {
    expect(accountHistory(LINES).points).toEqual([
      { day: "2026-11-01", valueMinor: 100_000, contributedMinor: 100_000, read: true },
      { day: "2026-11-02", valueMinor: 100_000, contributedMinor: 100_000, read: true },
      { day: "2026-11-03", valueMinor: 102_750, contributedMinor: 100_000, read: true },
    ]);
  });

  test("takes a price entered by hand over the one fetched that day", () => {
    const entered = {
      ...LINES,
      held: LINES.held.map((each) => ({
        ...each,
        entered: [{ day: "2026-11-03", price: "130" }],
      })),
    };

    expect(accountHistory(entered).points.at(-1)?.valueMinor).toBe(105_000);
  });

  test("skips a day a position has no price: its line goes from the day before to the day after", () => {
    const late = {
      ...LINES,
      day: "2026-11-04",
      held: LINES.held.map((each) => ({
        ...each,
        fetched: [
          { day: "2026-11-04", price: "130", currency: "EUR" },
          { day: "2026-11-01", price: "0.5", currency: "USD" },
        ],
      })),
    };

    expect(accountHistory(late).points).toEqual([
      { day: "2026-11-01", valueMinor: 100_000, contributedMinor: 100_000, read: true },
      { day: "2026-11-04", valueMinor: 105_000, contributedMinor: 100_000, read: true },
    ]);
  });

  test("ends on the last day its value is read, a position without a price after it", () => {
    const unpriced = {
      ...LINES,
      held: LINES.held.map((each) => ({ ...each, fetched: [] })),
    };

    expect(accountHistory(unpriced).points).toEqual([
      { day: "2026-11-01", valueMinor: 100_000, contributedMinor: 100_000, read: true },
    ]);
  });

  test("tells no value while more was sold than held", () => {
    const incomplete = {
      ...LINES,
      held: LINES.held.map((each) => ({
        ...each,
        operations: [
          {
            kind: "sale" as const,
            bookedOn: "2026-11-02",
            lineId: "line-1",
            amountMinor: 60_000,
            quantity: units(5),
          },
        ],
      })),
    };

    expect(accountHistory(incomplete).points.map((each) => each.day)).toEqual(["2026-11-01"]);
  });
});

describe("over all accounts of a currency", () => {
  test("adds their values from the day every one has one, each carried past its last", () => {
    const pea = accountHistory(BALANCE);
    const securities = accountHistory({ ...LINES, day: "2026-11-03" });

    expect(overallHistory("EUR", [pea, securities]).points).toEqual([
      // The PEA's value drawn between its balances of 2026-10-31 and 2026-11-20.
      { day: "2026-11-01", valueMinor: 177_592, contributedMinor: 175_000, read: false },
      { day: "2026-11-02", valueMinor: 177_783, contributedMinor: 175_000, read: false },
      { day: "2026-11-03", valueMinor: 180_725, contributedMinor: 175_000, read: false },
      // The securities account's value of the 3rd carried to the PEA's noted balance.
      { day: "2026-11-20", valueMinor: 183_980, contributedMinor: 175_000, read: false },
    ]);
  });

  test("is one account's own when it is the only one with points", () => {
    const pea = accountHistory(BALANCE);
    const none = accountHistory({ ...BALANCE, noted: [] });

    expect(overallHistory("EUR", [pea, none]).points).toEqual(pea.points);
  });
});

describe("an account kept by its lines, from its own first day", () => {
  test("draws no day before it was opened, though its security was priced long before", () => {
    // Prices are shared: another account held the same ISIN since 2024.
    const priced = {
      ...LINES,
      held: LINES.held.map((each) => ({
        ...each,
        fetched: [
          { day: "2024-03-01", price: "90", currency: "EUR" },
          { day: "2025-06-02", price: "110", currency: "EUR" },
          ...each.fetched,
        ],
      })),
    };

    expect(accountHistory(priced).points.map((each) => each.day)).toEqual([
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
    ]);
  });

  test("starts on its first line when that comes before the day it says it was opened", () => {
    const early = { ...LINES, opening: { day: "2026-11-02", minor: 0 } };

    expect(accountHistory(early).points[0]?.day).toBe("2026-11-01");
  });
});
