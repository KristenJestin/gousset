import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";

import { addDays } from "../balances";
import { decimalOf } from "./decimal";
import type { DayAmount } from "./gain";
import { accountHistory, contributionSteps, overallHistory } from "./history";
import type { HistoryFacts } from "./history";
import { isOpen, positionOf } from "./positions";
import type { PositionOperation } from "./positions";
import { positionValue } from "./value";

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

/** An account's history, with what it had put in before its first point. */
const seriesOf = (facts: HistoryFacts) => ({ ...facts, history: accountHistory(facts) });

describe("over all accounts of a currency", () => {
  test("adds their values from the earliest first day, each carried past its last", () => {
    const pea = seriesOf(BALANCE);
    const securities = seriesOf({ ...LINES, day: "2026-11-03" });

    expect(overallHistory("EUR", [pea, securities]).points).toEqual([
      // The securities account had nothing in yet: the PEA's alone.
      { day: "2026-09-30", valueMinor: 51_200, contributedMinor: 50_000, read: true },
      { day: "2026-10-15", valueMinor: 63_877, contributedMinor: 75_000, read: false },
      { day: "2026-10-31", valueMinor: 77_400, contributedMinor: 75_000, read: true },
      // The PEA's value drawn between its balances of 2026-10-31 and 2026-11-20.
      { day: "2026-11-01", valueMinor: 177_592, contributedMinor: 175_000, read: false },
      { day: "2026-11-02", valueMinor: 177_783, contributedMinor: 175_000, read: false },
      { day: "2026-11-03", valueMinor: 180_725, contributedMinor: 175_000, read: false },
      // The securities account's value of the 3rd carried to the PEA's noted balance.
      { day: "2026-11-20", valueMinor: 183_980, contributedMinor: 175_000, read: false },
    ]);
  });

  test("counts a newer account at its net contributions before its first point, no gain", () => {
    // Paid into on 2026-10-01, its first balance noted on 2026-11-20 only.
    const late = {
      ...BALANCE,
      opening: { day: "2026-10-01", minor: 0 },
      contributions: [{ day: "2026-10-01", minor: 20_000 }],
      noted: [{ day: "2026-11-20", minor: 21_000 }],
    };

    expect(overallHistory("EUR", [seriesOf(BALANCE), seriesOf(late)]).points).toEqual([
      { day: "2026-09-30", valueMinor: 51_200, contributedMinor: 50_000, read: true },
      // The PEA's drawn between 2026-09-30 and 2026-10-15, the new one worth what it was paid.
      { day: "2026-10-01", valueMinor: 72_045, contributedMinor: 70_000, read: false },
      { day: "2026-10-15", valueMinor: 83_877, contributedMinor: 95_000, read: false },
      { day: "2026-10-31", valueMinor: 97_400, contributedMinor: 95_000, read: false },
      { day: "2026-11-20", valueMinor: 102_230, contributedMinor: 95_000, read: true },
    ]);
  });

  test("is one account's own when it is the only one with points", () => {
    const pea = seriesOf(BALANCE);
    const none = seriesOf({ ...BALANCE, noted: [], contributions: [] });

    expect(overallHistory("EUR", [pea, none]).points).toEqual(pea.history.points);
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

/**
 * The value of an account kept by its lines on each of its days, read the slow way: every
 * operation filtered and every price searched again for each day, as `positionValue` reads one.
 */
function slowValues(facts: HistoryFacts): ReadonlyArray<DayAmount> {
  const own = [
    facts.opening.day,
    ...facts.cash.map((each) => each.day),
    ...facts.held.flatMap((held) => held.operations.map((each) => each.bookedOn)),
  ].toSorted();

  const days = new Set([
    ...own,
    facts.day,
    ...facts.held.flatMap((held) => [
      ...held.fetched.map((each) => each.day),
      ...held.entered.map((each) => each.day),
    ]),
  ]);

  return [...days]
    .filter((day) => day >= (own[0] ?? facts.day) && day <= facts.day)
    .toSorted()
    .flatMap((day) => {
      let worth = facts.opening.minor;

      for (const each of facts.cash) {
        worth += each.day <= day ? each.minor : 0;
      }

      for (const held of facts.held) {
        const position = positionOf(held.operations.filter((each) => each.bookedOn <= day));

        if (position.incomplete) {
          return [];
        }

        if (!isOpen(position)) {
          continue;
        }

        const value = positionValue({
          quantity: position.quantity,
          currency: held.currency,
          fetched: held.fetched,
          entered: held.entered,
          day,
          fetching: true,
          symbol: "unknown",
        });

        if ("none" in value || value.value.currency !== facts.currency) {
          return [];
        }

        worth += value.value.minor;
      }

      return [{ day, minor: worth }];
    });
}

/** A day of November and December 2026. */
const anyDay = fc.integer({ min: 0, max: 60 }).map((offset) => addDays("2026-11-01", offset));

/** A price with up to four decimals, as Postgres writes a `numeric`. */
const anyPrice = fc
  .integer({ min: 1, max: 5_000_000 })
  .map((tenThousandths) => (tenThousandths / 10_000).toString());

const anyOperation = fc.record({
  kind: fc.constantFrom("purchase" as const, "sale" as const, "dividend" as const),
  bookedOn: anyDay,
  amountMinor: fc.integer({ min: -500_000, max: 500_000 }),
  units: fc.integer({ min: 1, max: 20 }),
});

const anyHeld = fc.record({
  currency: fc.constantFrom("EUR", "EUR", "USD"),
  operations: fc.array(anyOperation, { maxLength: 6 }),
  fetched: fc.uniqueArray(
    fc.record({ day: anyDay, price: anyPrice, currency: fc.constantFrom("EUR", "EUR", "USD") }),
    { maxLength: 30, selector: (each) => each.day },
  ),
  entered: fc.uniqueArray(fc.record({ day: anyDay, price: anyPrice }), {
    maxLength: 5,
    selector: (each) => each.day,
  }),
});

const anyLines = fc.record({
  day: anyDay,
  opening: fc.record({ day: anyDay, minor: fc.integer({ min: 0, max: 1_000_000 }) }),
  cash: fc.array(fc.record({ day: anyDay, minor: fc.integer({ min: -500_000, max: 500_000 }) }), {
    maxLength: 10,
  }),
  held: fc.array(anyHeld, { maxLength: 3 }),
});

describe("an account kept by its lines, read in one pass", () => {
  test("reads the same value each day as reading each day apart", () => {
    fc.assert(
      fc.property(anyLines, (drawn) => {
        const facts: HistoryFacts = {
          ...LINES,
          day: drawn.day,
          opening: drawn.opening,
          contributions: [],
          cash: drawn.cash,
          held: drawn.held.map((held, index) => ({
            ...held,
            operations: held.operations.map((each, line): PositionOperation => ({
              kind: each.kind,
              bookedOn: each.bookedOn,
              lineId: `line-${index}-${line}`,
              amountMinor: each.amountMinor,
              quantity: each.kind === "dividend" ? null : units(each.units),
            })),
          })),
        };

        const read = accountHistory(facts).points.flatMap((each) =>
          each.read ? [{ day: each.day, minor: each.valueMinor }] : [],
        );

        expect(read).toEqual(slowValues(facts));
      }),
      { numRuns: 300 },
    );
  });
});

describe("what was put in over time, with or without a value (#511)", () => {
  test("steps on each day money came in or went back, from the first to today", () => {
    const opened = { ...BALANCE, opening: { day: "2026-08-20", minor: 10_000 } };

    expect(contributionSteps(opened)).toEqual([
      { day: "2026-08-20", contributedMinor: 10_000 },
      { day: "2026-09-01", contributedMinor: 60_000 },
      { day: "2026-10-15", contributedMinor: 85_000 },
      { day: "2026-11-30", contributedMinor: 85_000 },
    ]);
  });

  test("an opening dated after today counts today, as what was put in does", () => {
    const opened = { ...BALANCE, opening: { day: "2026-12-15", minor: 10_000 } };

    expect(contributionSteps(opened)).toEqual([
      { day: "2026-09-01", contributedMinor: 50_000 },
      { day: "2026-10-15", contributedMinor: 75_000 },
      { day: "2026-11-30", contributedMinor: 85_000 },
    ]);
  });

  test("an account nothing was put in has no step", () => {
    expect(contributionSteps({ ...BALANCE, contributions: [] })).toEqual([]);
  });
});
