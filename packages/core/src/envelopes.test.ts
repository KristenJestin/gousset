import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";

import { addDays } from "./balances";
import {
  addMonths,
  addYears,
  capMeasureOf,
  envelopeDefaults,
  envelopeFigures,
  timeLeft,
} from "./envelopes";
import type { EnvelopeFacts } from "./envelopes";

// Every account, amount and day here is invented.

const PEA: EnvelopeFacts = {
  envelope: "pea",
  name: null,
  kind: "investment",
  capMinor: 15_000_000,
  keyDate: "2031-02-03",
  openedOn: "2026-02-03",
  countedMinor: 14_200_000,
  knownSince: null,
  day: "2026-11-15",
};

describe("envelopeDefaults", () => {
  test("a PEA in euros: €150,000 and five years after its opening", () => {
    expect(envelopeDefaults("pea", "EUR", "2026-02-03")).toEqual({
      capMinor: 15_000_000,
      keyDate: "2031-02-03",
    });
  });

  test("life insurance: no cap, eight years after its opening", () => {
    expect(envelopeDefaults("life_insurance", "EUR", "2019-06-30")).toEqual({
      capMinor: null,
      keyDate: "2027-06-30",
    });
  });

  test("a Livret A: €22,950, no key date", () => {
    expect(envelopeDefaults("livret_a", "EUR", "2020-01-10")).toEqual({
      capMinor: 2_295_000,
      keyDate: null,
    });
  });

  test("another envelope has no rule: the user gives its values", () => {
    expect(envelopeDefaults("other", "EUR", "2020-01-10")).toEqual({
      capMinor: null,
      keyDate: null,
    });
  });

  test("no key date while the opening is unknown", () => {
    expect(envelopeDefaults("pea", "EUR", null).keyDate).toBeNull();
  });

  test("no cap in another currency: the law writes it in euros", () => {
    expect(envelopeDefaults("pea", "USD", "2026-02-03").capMinor).toBeNull();
  });
});

describe("addYears and addMonths", () => {
  test("an envelope opened on 29 February turns on the 28th of a common year", () => {
    expect(addYears("2024-02-29", 5)).toBe("2029-02-28");
    expect(addYears("2024-02-29", 8)).toBe("2032-02-29");
  });

  test("the last day of a shorter month", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-08-31", 1)).toBe("2026-09-30");
    expect(addMonths("2026-11-30", 2)).toBe("2027-01-30");
  });

  test("the same day of the month otherwise", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 30_000 }),
        fc.integer({ min: 0, max: 600 }),
        (offset, months) => {
          const day = addDays("1990-01-01", offset);
          const later = addMonths(day, months);

          expect(later > day || months === 0).toBe(true);

          if (Number(day.slice(8)) <= 28) {
            expect(later.slice(8)).toBe(day.slice(8));
          }
        },
      ),
    );
  });
});

describe("timeLeft", () => {
  test("whole years, then months, then days", () => {
    expect(timeLeft("2026-11-15", "2031-02-03")).toEqual({ years: 4, months: 2, days: 19 });
    expect(timeLeft("2026-11-15", "2026-11-16")).toEqual({ years: 0, months: 0, days: 1 });
    expect(timeLeft("2026-01-31", "2026-02-28")).toEqual({ years: 0, months: 1, days: 0 });
  });

  test("from a 29 February, the months count from that day", () => {
    expect(timeLeft("2024-02-29", "2029-02-28")).toEqual({ years: 5, months: 0, days: 0 });
    expect(timeLeft("2024-02-29", "2028-02-28")).toEqual({ years: 3, months: 11, days: 30 });
  });

  test("adding it back to the first day gives the second", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 20_000 }),
        fc.integer({ min: 1, max: 5000 }),
        (offset, span) => {
          const from = addDays("2000-01-01", offset);
          const to = addDays(from, span);
          const { years, months, days } = timeLeft(from, to);

          expect(months).toBeLessThan(12);
          expect(days).toBeGreaterThanOrEqual(0);
          expect(addDays(addMonths(from, years * 12 + months), days)).toBe(to);
        },
      ),
    );
  });
});

describe("capMeasureOf", () => {
  test("deposits on an investment account, the balance on a savings account", () => {
    expect(capMeasureOf("investment")).toBe("deposits");
    expect(capMeasureOf("savings")).toBe("balance");
  });
});

describe("envelopeFigures", () => {
  test("a PEA near its cap: the room left, the key date and how long until it", () => {
    expect(envelopeFigures(PEA)).toEqual({
      envelope: "pea",
      name: null,
      measure: "deposits",
      countedMinor: 14_200_000,
      knownSince: null,
      capMinor: 15_000_000,
      roomMinor: 800_000,
      openedOn: "2026-02-03",
      keyDate: "2031-02-03",
      keyReached: false,
      untilKey: { years: 4, months: 2, days: 19 },
      ageShare: expect.closeTo(285 / 1826, 6),
    });
  });

  test("no room below zero once the cap is passed", () => {
    expect(envelopeFigures({ ...PEA, countedMinor: 15_500_000 }).roomMinor).toBe(0);
  });

  test("a Livret A whose interest took its balance past the cap", () => {
    const figures = envelopeFigures({
      ...PEA,
      envelope: "livret_a",
      kind: "savings",
      capMinor: 2_295_000,
      keyDate: null,
      countedMinor: 2_301_200,
    });

    expect(figures).toMatchObject({
      measure: "balance",
      roomMinor: 0,
      keyDate: null,
      keyReached: false,
      untilKey: null,
      ageShare: null,
    });
  });

  test("a key date reached: nothing left to wait, the age bar full", () => {
    const figures = envelopeFigures({ ...PEA, day: "2031-02-03" });

    expect(figures).toMatchObject({ keyReached: true, untilKey: null, ageShare: 1 });
  });

  test("what was paid in unknown: no room told", () => {
    const figures = envelopeFigures({ ...PEA, countedMinor: null });

    expect(figures).toMatchObject({ countedMinor: null, capMinor: 15_000_000, roomMinor: null });
  });

  test("deposits known since a day only: the room is the cap less them, at most, and says since when", () => {
    const figures = envelopeFigures({ ...PEA, countedMinor: 52_500, knownSince: "2025-10-03" });

    expect(figures).toMatchObject({ roomMinor: 14_947_500, knownSince: "2025-10-03" });
  });

  test("no cap: no room", () => {
    const figures = envelopeFigures({ ...PEA, envelope: "life_insurance", capMinor: null });

    expect(figures.roomMinor).toBeNull();
  });

  test("the room and what counts always make the cap, short of passing it", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100_000_000 }),
        fc.integer({ min: 0, max: 100_000_000 }),
        (capMinor, countedMinor) => {
          const { roomMinor } = envelopeFigures({ ...PEA, capMinor, countedMinor });

          expect(roomMinor).toBe(Math.max(capMinor - countedMinor, 0));
          expect((roomMinor ?? 0) + Math.min(countedMinor, capMinor)).toBe(capMinor);
        },
      ),
    );
  });
});
