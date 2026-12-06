import { describe, expect, test } from "vite-plus/test";

import { changedFrom, ignoredFrom, periodOn, periodsOf, termsOn } from "./amounts";
import type { AmountHistory, AmountPeriod, AmountTerms } from "./amounts";
import { dayOfChange } from "./occurrences";
import type { Schedule } from "./occurrences";

// A planned payment's amounts over time (#449): the price of "Internet - Netco" rises from 24.99 to
// 29.99 on 2026-04-05, and the occurrences before keep the old one. Invented amounts.

const exact = (amountMinor: number): AmountTerms => ({ amountMinor, tolerance: { kind: "exact" } });

const START = "2023-01-05";

const noHoliday = () => false;

/** 24.99 alone: a payment no change by day ever touched. */
const ONE: AmountHistory = { current: exact(2499), earlier: [] };

/** 24.99 until 2026-04-05, 29.99 from it. */
const RAISED: AmountHistory = {
  current: exact(2999),
  earlier: [{ replacedOn: "2026-04-05", ...exact(2499) }],
};

describe("termsOn", () => {
  test("an occurrence before the day keeps the old amount, from it takes the new one", () => {
    expect(termsOn(RAISED, "2026-03-05")).toEqual(exact(2499));
    expect(termsOn(RAISED, "2026-04-05")).toEqual(exact(2999));
    expect(termsOn(RAISED, "2026-05-05")).toEqual(exact(2999));
  });

  test("with no change by day, every occurrence has the one amount", () => {
    expect(termsOn(ONE, "2023-01-05")).toEqual(exact(2499));
    expect(termsOn(ONE, "2030-01-05")).toEqual(exact(2499));
  });

  test("three amounts: each occurrence reads its own", () => {
    const yearly: AmountHistory = {
      current: exact(45_510),
      earlier: [
        { replacedOn: "2025-03-15", ...exact(41_200) },
        { replacedOn: "2026-03-15", ...exact(43_180) },
      ],
    };

    expect(termsOn(yearly, "2024-03-15")).toEqual(exact(41_200));
    expect(termsOn(yearly, "2025-03-15")).toEqual(exact(43_180));
    expect(termsOn(yearly, "2026-03-15")).toEqual(exact(45_510));
  });
});

describe("changedFrom", () => {
  test("a new amount from a day keeps the old one for the occurrences before it", () => {
    expect(changedFrom(ONE, exact(2999), "2026-04-05", START)).toEqual(RAISED);
  });

  test("without a day, the latest amount is corrected and the earlier ones stay", () => {
    expect(changedFrom(ONE, exact(2990), null, START)).toEqual({
      current: exact(2990),
      earlier: [],
    });

    expect(changedFrom(RAISED, exact(2990), null, START)).toEqual({
      current: exact(2990),
      earlier: RAISED.earlier,
    });
  });

  test("a day that is not an occurrence's is kept as given: the first occurrence on or after it takes the new amount", () => {
    const changed = changedFrom(ONE, exact(2999), "2026-04-01", START);

    expect(termsOn(changed, "2026-03-05")).toEqual(exact(2499));
    expect(termsOn(changed, "2026-04-05")).toEqual(exact(2999));
  });

  test("a day on or before the start changes every occurrence, as an edit without a day", () => {
    expect(changedFrom(ONE, exact(2999), START, START)).toEqual({
      current: exact(2999),
      earlier: [],
    });

    expect(changedFrom(RAISED, exact(3100), "2020-01-01", START)).toEqual({
      current: exact(3100),
      earlier: [],
    });
  });

  test("a day in the future keeps the amount until then", () => {
    expect(changedFrom(RAISED, exact(3499), "2027-04-05", START)).toEqual({
      current: exact(3499),
      earlier: [
        { replacedOn: "2026-04-05", ...exact(2499) },
        { replacedOn: "2027-04-05", ...exact(2999) },
      ],
    });
  });

  test("a second change on the same day replaces the first", () => {
    expect(changedFrom(RAISED, exact(2899), "2026-04-05", START)).toEqual({
      current: exact(2899),
      earlier: RAISED.earlier,
    });
  });

  test("a day before a later change: the new amount holds from it on, the later change gone", () => {
    expect(changedFrom(RAISED, exact(2799), "2026-01-05", START)).toEqual({
      current: exact(2799),
      earlier: [{ replacedOn: "2026-01-05", ...exact(2499) }],
    });
  });

  test("the same amount from a day changes nothing", () => {
    expect(changedFrom(RAISED, exact(2999), "2026-06-05", START)).toEqual(RAISED);
  });

  test("going back to the old amount from the day of the change leaves one amount", () => {
    expect(changedFrom(RAISED, exact(2499), "2026-04-05", START)).toEqual(ONE);
  });

  test("a tolerance alone changes from a day too", () => {
    const about: AmountTerms = { amountMinor: 2499, tolerance: { kind: "percent", percent: 5 } };

    expect(changedFrom(ONE, about, "2026-04-05", START)).toEqual({
      current: about,
      earlier: [{ replacedOn: "2026-04-05", ...exact(2499) }],
    });
  });
});

describe("ignoredFrom", () => {
  test("the amount already expected from that day: the day would change nothing", () => {
    expect(ignoredFrom(ONE, exact(2499), "2026-04-05", START)).toBe(true);
    expect(ignoredFrom(RAISED, exact(2999), "2026-06-05", START)).toBe(true);
  });

  test("a new amount or tolerance changes something", () => {
    const about: AmountTerms = { amountMinor: 2499, tolerance: { kind: "percent", percent: 5 } };

    expect(ignoredFrom(ONE, exact(2999), "2026-04-05", START)).toBe(false);
    expect(ignoredFrom(ONE, about, "2026-04-05", START)).toBe(false);
  });

  test("the latest amount from an earlier day moves its day: it changes something", () => {
    expect(ignoredFrom(RAISED, exact(2999), "2026-01-05", START)).toBe(false);
  });

  test("a change sent again, on the day the latest amount took effect, is no mistake", () => {
    expect(ignoredFrom(RAISED, exact(2999), "2026-04-05", START)).toBe(false);
  });
});

describe("dayOfChange", () => {
  /** Due on the 5th, moved after a weekend: April 2026's, a Sunday, is due on the 6th. */
  const shifted: Schedule = {
    rhythm: "monthly",
    every: 1,
    dayRule: "start_day",
    shift: "after",
    startsOn: START,
    endsOn: null,
    count: null,
    endedOn: null,
  };

  test("a due day is read as its occurrence's own day, which then takes the new amount", () => {
    const from = dayOfChange(shifted, "2026-04-06", noHoliday);

    expect(from).toBe("2026-04-05");
    expect(termsOn(changedFrom(ONE, exact(2999), from, START), "2026-04-05")).toEqual(exact(2999));
  });

  test("a due day moved before its own day is read as that own day too", () => {
    expect(dayOfChange({ ...shifted, shift: "before" }, "2026-04-03", noHoliday)).toBe(
      "2026-04-05",
    );
  });

  test("an own day, and a day that is no occurrence's, are kept as given", () => {
    expect(dayOfChange(shifted, "2026-04-05", noHoliday)).toBe("2026-04-05");
    expect(dayOfChange(shifted, "2026-04-12", noHoliday)).toBe("2026-04-12");
  });
});

describe("periodsOf", () => {
  test("each amount with the day it took effect, the first from the start", () => {
    expect(periodsOf(RAISED, START)).toEqual([
      { from: START, ...exact(2499) },
      { from: "2026-04-05", ...exact(2999) },
    ]);
  });

  test("one amount: from the start", () => {
    expect(periodsOf(ONE, START)).toEqual([{ from: START, ...exact(2499) }]);
  });

  test("an amount replaced on or before a later start covers no occurrence and is left out", () => {
    expect(periodsOf(RAISED, "2026-05-05")).toEqual([{ from: "2026-05-05", ...exact(2999) }]);
  });
});

describe("periodOn", () => {
  const periods: readonly [AmountPeriod, ...ReadonlyArray<AmountPeriod>] = [
    { from: START, ...exact(2499) },
    { from: "2026-04-05", ...exact(2999) },
  ];

  test("the amount that took effect last on or before the day", () => {
    expect(periodOn(periods, "2026-04-04").amountMinor).toBe(2499);
    expect(periodOn(periods, "2026-04-05").amountMinor).toBe(2999);
  });

  test("a day before the first: the first", () => {
    expect(periodOn(periods, "2022-12-31").amountMinor).toBe(2499);
  });
});
