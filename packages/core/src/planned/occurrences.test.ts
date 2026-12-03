import { Effect } from "effect";
import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";

import { addDays } from "../balances";
import { holidaysOf } from "./holidays";
import {
  MAX_OCCURRENCES,
  coveredByPause,
  isBusinessDay,
  occurrencesBetween,
  staleSkips,
  stateOf,
} from "./occurrences";
import type { Occurrence, Schedule } from "./occurrences";

// The occurrences of a planned payment (#278; docs/data-model.md, "v0.7: Planned payments"),
// computed from its declaration alone. France's public holidays come from `date-holidays`; the
// property tests give their own. Every payment is one of #277's invented four, or made up here.

const FRANCE = await Effect.runPromise(holidaysOf("FR"));
const BRITAIN = await Effect.runPromise(holidaysOf("GB"));
const NONE = () => false;

/** A made-up country whose 31 December is a holiday. */
const newYearsEve = (day: string) => day.endsWith("-12-31");

const MONTHLY: Schedule = {
  rhythm: "monthly",
  every: 1,
  dayRule: "start_day",
  shift: "none",
  startsOn: "2026-01-01",
  endsOn: null,
  count: null,
  endedOn: null,
};

const YEAR = { from: "2026-01-01", to: "2026-12-31" } as const;

const dueDays = (occurrences: ReadonlyArray<Occurrence>) => occurrences.map((each) => each.dueOn);

describe("the four invented payments of #277, over 2026", () => {
  test("Salary - Example Corp: the last business day of each month", () => {
    const salary: Schedule = { ...MONTHLY, dayRule: "last_business_day" };

    expect(dueDays(occurrencesBetween(salary, YEAR.from, YEAR.to, FRANCE))).toEqual([
      "2026-01-30", // the 31st is a Saturday
      "2026-02-27", // the 28th is a Saturday
      "2026-03-31",
      "2026-04-30",
      "2026-05-29", // the 31st is a Sunday
      "2026-06-30",
      "2026-07-31",
      "2026-08-31",
      "2026-09-30",
      "2026-10-30", // the 31st is a Saturday
      "2026-11-30",
      "2026-12-31",
    ]);
  });

  test("Phone - Mobileco: the 1st of each month, as declared, a holiday or not", () => {
    const phone = occurrencesBetween(MONTHLY, YEAR.from, YEAR.to, FRANCE);

    expect(dueDays(phone)).toEqual([
      "2026-01-01",
      "2026-02-01",
      "2026-03-01",
      "2026-04-01",
      "2026-05-01",
      "2026-06-01",
      "2026-07-01",
      "2026-08-01",
      "2026-09-01",
      "2026-10-01",
      "2026-11-01",
      "2026-12-01",
    ]);
    expect(phone.map((each) => each.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  test("Home loan: the 10th of each month, until 2045-06-10", () => {
    const loan: Schedule = { ...MONTHLY, startsOn: "2025-07-10", endsOn: "2045-06-10" };
    const in2026 = occurrencesBetween(loan, YEAR.from, YEAR.to, FRANCE);

    expect(dueDays(in2026)).toEqual([
      "2026-01-10",
      "2026-02-10",
      "2026-03-10",
      "2026-04-10",
      "2026-05-10",
      "2026-06-10",
      "2026-07-10",
      "2026-08-10",
      "2026-09-10",
      "2026-10-10",
      "2026-11-10",
      "2026-12-10",
    ]);
    // Its first in 2026 is its seventh, counted from July 2025.
    expect(in2026[0]?.index).toBe(6);

    const last = occurrencesBetween(loan, "2045-01-01", "2046-12-31", FRANCE);

    expect(last.at(-1)?.dueOn).toBe("2045-06-10");
    expect(last).toHaveLength(6);
  });

  test("Car insurance: yearly on 03-15", () => {
    const insurance: Schedule = { ...MONTHLY, rhythm: "yearly", startsOn: "2024-03-15" };

    expect(dueDays(occurrencesBetween(insurance, YEAR.from, YEAR.to, FRANCE))).toEqual([
      "2026-03-15",
    ]);
  });
});

describe("a day that is no business day", () => {
  test("the last business day of a month ending on a weekend moves before it", () => {
    const salary: Schedule = { ...MONTHLY, dayRule: "last_business_day" };
    const [january] = occurrencesBetween(salary, "2026-01-01", "2026-01-31", FRANCE);

    // Saturday 31 January 2026: its own day is the month's last, its due day the Friday before.
    expect(january).toEqual({ index: 0, occursOn: "2026-01-31", dueOn: "2026-01-30" });
  });

  test("a public holiday is no business day either: 2026-12-31 in a made-up country", () => {
    const salary: Schedule = { ...MONTHLY, dayRule: "last_business_day" };
    expect(dueDays(occurrencesBetween(salary, "2026-12-01", "2026-12-31", newYearsEve))).toEqual([
      "2026-12-30",
    ]);
  });

  test("shifted after: Sunday 2026-03-15 is due Monday 2026-03-16", () => {
    const insurance: Schedule = {
      ...MONTHLY,
      rhythm: "yearly",
      startsOn: "2024-03-15",
      shift: "after",
    };

    expect(occurrencesBetween(insurance, YEAR.from, YEAR.to, FRANCE)).toEqual([
      { index: 2, occursOn: "2026-03-15", dueOn: "2026-03-16" },
    ]);
  });

  test("shifted before, past a holiday and a weekend: 2026-05-01 is due 2026-04-30", () => {
    const phone: Schedule = { ...MONTHLY, shift: "before" };
    const may = occurrencesBetween(phone, "2026-04-15", "2026-05-15", FRANCE);

    // Friday 1 May is Labour Day in France.
    expect(may).toEqual([{ index: 4, occursOn: "2026-05-01", dueOn: "2026-04-30" }]);
  });

  test("a shift can carry an occurrence into the span read from outside it", () => {
    const phone: Schedule = { ...MONTHLY, shift: "before" };

    // Its own day is 1 May, out of April; it is due 30 April, in it.
    expect(dueDays(occurrencesBetween(phone, "2026-04-02", "2026-04-30", FRANCE))).toEqual([
      "2026-04-30",
    ]);
  });

  test("business days: weekends and the country's public holidays", () => {
    expect(isBusinessDay("2026-07-14", FRANCE)).toBe(false);
    expect(isBusinessDay("2026-07-15", FRANCE)).toBe(true);
    expect(isBusinessDay("2026-07-18", FRANCE)).toBe(false);
    expect(isBusinessDay("2026-07-14", BRITAIN)).toBe(true);
  });
});

describe("a yearly payment on 02-29", () => {
  const leap: Schedule = { ...MONTHLY, rhythm: "yearly", startsOn: "2024-02-29" };

  test("comes on 02-28 in a year that has none, on 02-29 in one that has", () => {
    expect(dueDays(occurrencesBetween(leap, "2024-01-01", "2029-12-31", NONE))).toEqual([
      "2024-02-29",
      "2025-02-28",
      "2026-02-28",
      "2027-02-28",
      "2028-02-29",
      "2029-02-28",
    ]);
  });

  test("keeps its own day, shifted after a Saturday 02-28", () => {
    // 2026-02-28 is a Saturday.
    const shifted = occurrencesBetween({ ...leap, shift: "after" }, YEAR.from, YEAR.to, NONE);

    expect(shifted).toEqual([{ index: 2, occursOn: "2026-02-28", dueOn: "2026-03-02" }]);
  });
});

describe("the end", () => {
  test("by a number of occurrences: three, and no more", () => {
    const three: Schedule = { ...MONTHLY, count: 3 };

    expect(dueDays(occurrencesBetween(three, "2025-01-01", "2027-12-31", NONE))).toEqual([
      "2026-01-01",
      "2026-02-01",
      "2026-03-01",
    ]);
  });

  test("ended by the user: nothing whose own day is after the day it ended", () => {
    const ended: Schedule = { ...MONTHLY, endedOn: "2026-03-20" };

    expect(dueDays(occurrencesBetween(ended, YEAR.from, YEAR.to, NONE))).toEqual([
      "2026-01-01",
      "2026-02-01",
      "2026-03-01",
    ]);
  });

  test("an open one reads no more than its span, and at most its cap", () => {
    const weekly: Schedule = { ...MONTHLY, rhythm: "weekly", startsOn: "1900-01-01" };
    const read = occurrencesBetween(weekly, "1900-01-01", "2400-12-31", NONE);

    expect(read).toHaveLength(MAX_OCCURRENCES);
  });
});

describe("rhythms", () => {
  test("every two weeks, on the start's weekday", () => {
    const fortnight: Schedule = { ...MONTHLY, rhythm: "weekly", every: 2, startsOn: "2026-01-05" };

    expect(dueDays(occurrencesBetween(fortnight, "2026-01-01", "2026-02-28", NONE))).toEqual([
      "2026-01-05",
      "2026-01-19",
      "2026-02-02",
      "2026-02-16",
    ]);
  });

  test("every three months on the 31st: held to each month's last day", () => {
    const quarterly: Schedule = { ...MONTHLY, every: 3, startsOn: "2026-01-31" };

    expect(dueDays(occurrencesBetween(quarterly, YEAR.from, YEAR.to, NONE))).toEqual([
      "2026-01-31",
      "2026-04-30",
      "2026-07-31",
      "2026-10-31",
    ]);
  });

  test("the last day of each month, from a start mid-month", () => {
    const last: Schedule = { ...MONTHLY, dayRule: "last_day", startsOn: "2026-02-10" };

    expect(dueDays(occurrencesBetween(last, "2026-01-01", "2026-04-30", NONE))).toEqual([
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
    ]);
  });
});

describe("states", () => {
  const [first, second, third] = occurrencesBetween(MONTHLY, "2026-01-01", "2026-03-31", NONE);

  test("to come until its window passed, late after, skipped or paused as the user said", () => {
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error("Three occurrences were expected.");
    }

    const plan = { skipped: new Set(["2026-02-01"]), pausedSince: "2026-03-01" };

    expect(stateOf(first, plan, "2026-02-15", "monthly")).toBe("late");
    expect(stateOf(first, plan, "2026-01-08", "monthly")).toBe("to_come");
    expect(stateOf(second, plan, "2026-01-15", "monthly")).toBe("skipped");
    expect(stateOf(third, plan, "2026-01-15", "monthly")).toBe("paused");

    expect(stateOf(third, { skipped: new Set(), pausedSince: null }, "2026-03-01", "monthly")).toBe(
      "to_come",
    );
  });
});

// Properties, on schedules and spans made up by fast-check, with holidays of their own.

const dayOf = fc
  .integer({ min: Date.UTC(2000, 0, 1) / 86_400_000, max: Date.UTC(2060, 11, 31) / 86_400_000 })
  .map((days) => new Date(days * 86_400_000).toISOString().slice(0, 10));

const scheduleOf = fc
  .record({
    rhythm: fc.constantFrom("weekly", "monthly", "yearly"),
    every: fc.integer({ min: 1, max: 12 }),
    dayRule: fc.constantFrom("start_day", "last_day", "last_business_day"),
    shift: fc.constantFrom("none", "before", "after"),
    startsOn: dayOf,
    length: fc.option(fc.integer({ min: 0, max: 4000 }), { nil: null }),
    count: fc.option(fc.integer({ min: 1, max: 1200 }), { nil: null }),
  })
  .map(({ length, ...made }): Schedule => {
    const dayRule = made.rhythm === "weekly" ? "start_day" : made.dayRule;

    return {
      ...made,
      dayRule,
      shift: dayRule === "last_business_day" ? "none" : made.shift,
      endsOn: made.count === null && length !== null ? addDays(made.startsOn, length) : null,
      endedOn: null,
    };
  });

/** Holidays of a made-up country: a set of days of each year, by month and day. */
const holidaysMade = fc
  .uniqueArray(fc.tuple(fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 })), {
    maxLength: 15,
  })
  .map((days) => {
    const kept = new Set(
      days.map(
        ([month, day]) => `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      ),
    );

    return (day: string) => kept.has(day.slice(5));
  });

const spanOf = fc
  .tuple(dayOf, fc.integer({ min: 0, max: 2000 }))
  .map(([from, length]) => ({ from, to: addDays(from, length) }));

describe("properties", () => {
  test("own days rise, from the start, within the declared end and count", () => {
    fc.assert(
      fc.property(scheduleOf, holidaysMade, spanOf, (schedule, holidays, span) => {
        const read = occurrencesBetween(schedule, span.from, span.to, holidays);

        for (const [position, each] of read.entries()) {
          expect(each.occursOn >= schedule.startsOn).toBe(true);
          expect(schedule.endsOn === null || each.occursOn <= schedule.endsOn).toBe(true);
          expect(schedule.count === null || each.index < schedule.count).toBe(true);
          expect(each.dueOn >= span.from && each.dueOn <= span.to).toBe(true);

          const next = read[position + 1];

          if (next !== undefined) {
            expect(next.index).toBe(each.index + 1);
            expect(next.occursOn > each.occursOn).toBe(true);
          }
        }
      }),
    );
  });

  test("a due day is a business day when the schedule moves to one, a few days off its own", () => {
    fc.assert(
      fc.property(scheduleOf, holidaysMade, spanOf, (schedule, holidays, span) => {
        for (const each of occurrencesBetween(schedule, span.from, span.to, holidays)) {
          const moves = schedule.shift !== "none" || schedule.dayRule === "last_business_day";

          if (moves) {
            expect(isBusinessDay(each.dueOn, holidays)).toBe(true);
          } else {
            expect(each.dueOn).toBe(each.occursOn);
          }

          const off = Math.abs(Date.parse(each.dueOn) - Date.parse(each.occursOn)) / 86_400_000;

          expect(off).toBeLessThan(31);
        }
      }),
    );
  });

  test("a span read in two parts gives what it gives whole", () => {
    fc.assert(
      fc.property(
        scheduleOf,
        holidaysMade,
        spanOf,
        fc.integer({ min: 0, max: 2000 }),
        (schedule, holidays, span, cut) => {
          const middle = addDays(span.from, cut);
          const whole = occurrencesBetween(schedule, span.from, span.to, holidays);

          if (middle >= span.to) {
            return;
          }

          const parts = [
            ...occurrencesBetween(schedule, span.from, middle, holidays),
            ...occurrencesBetween(schedule, addDays(middle, 1), span.to, holidays),
          ];

          expect(parts).toEqual(whole);
        },
      ),
    );
  });

  test("a monthly one on its start's day comes on that day, held to shorter months", () => {
    fc.assert(
      fc.property(scheduleOf, spanOf, (made, span) => {
        const schedule: Schedule = {
          ...made,
          rhythm: "monthly",
          dayRule: "start_day",
          shift: "none",
        };

        const startDay = Number(schedule.startsOn.slice(8));

        for (const each of occurrencesBetween(schedule, span.from, span.to, NONE)) {
          const [year, month] = each.occursOn.split("-").map(Number);
          const monthDays = new Date(Date.UTC(year ?? 0, month ?? 0, 0)).getUTCDate();

          expect(Number(each.occursOn.slice(8))).toBe(Math.min(startDay, monthDays));
        }
      }),
    );
  });
});

describe("what a pause covered", () => {
  test("a pause of 2026-03-01 ended on 2026-06-01 covers March to June: none comes back late", () => {
    expect(coveredByPause(MONTHLY, "2026-03-01", "2026-06-01", NONE)).toEqual([
      "2026-03-01",
      "2026-04-01",
      "2026-05-01",
      "2026-06-01",
    ]);
  });

  test("a resume today stops the day before: today's occurrence is expected again", () => {
    expect(coveredByPause(MONTHLY, "2026-03-01", "2026-05-31", NONE)).toEqual([
      "2026-03-01",
      "2026-04-01",
      "2026-05-01",
    ]);
  });

  test("an occurrence before the pause, or after the last day, is not covered", () => {
    expect(coveredByPause(MONTHLY, "2026-03-02", "2026-03-31", NONE)).toEqual([]);
    expect(coveredByPause(MONTHLY, "2026-03-02", "2026-04-30", NONE)).toEqual(["2026-04-01"]);
  });

  test("a pause that starts after the last day covers nothing", () => {
    expect(coveredByPause(MONTHLY, "2026-06-01", "2026-03-01", NONE)).toEqual([]);
  });

  test("an occurrence moved by a shift is read on its own day", () => {
    const shifted: Schedule = { ...MONTHLY, shift: "after", startsOn: "2026-02-28" };

    // 2026-02-28 is a Saturday: due Monday 2026-03-02, its own day 2026-02-28.
    expect(coveredByPause(shifted, "2026-02-28", "2026-03-01", NONE)).toEqual(["2026-02-28"]);
  });
});

describe("the skips a schedule's edit leaves behind", () => {
  const skipped = ["2026-03-01", "2026-04-01", "2026-04-15"];

  test("a schedule that keeps its own days keeps every skip", () => {
    const sameDays: Schedule = { ...MONTHLY, startsOn: "2025-12-01", shift: "after" };

    expect(staleSkips(MONTHLY, sameDays, ["2026-03-01", "2026-04-01"])).toEqual([]);
  });

  test("a new day of the month drops the skips that are no occurrence of it", () => {
    const fifteenth: Schedule = { ...MONTHLY, startsOn: "2026-01-15" };

    expect(staleSkips(MONTHLY, fifteenth, skipped)).toEqual(["2026-03-01", "2026-04-01"]);
  });

  test("a new rhythm or step drops them too, a skip that still matches an occurrence is kept", () => {
    const everyTwoMonths: Schedule = { ...MONTHLY, every: 2 };

    expect(staleSkips(MONTHLY, everyTwoMonths, ["2026-03-01", "2026-04-01"])).toEqual([
      "2026-04-01",
    ]);

    const weekly: Schedule = { ...MONTHLY, rhythm: "weekly", startsOn: "2026-01-05" };

    // 2026-03-02 is a Monday, eight weeks from the 5 January: it is one by chance, the Sunday is not.
    expect(staleSkips(MONTHLY, weekly, ["2026-03-01", "2026-03-02"])).toEqual(["2026-03-01"]);
  });

  test("an end alone changes no own day: nothing is dropped", () => {
    const shorter: Schedule = { ...MONTHLY, endsOn: "2026-02-01", count: null };

    expect(staleSkips(MONTHLY, shorter, ["2026-03-01"])).toEqual([]);
  });
});
