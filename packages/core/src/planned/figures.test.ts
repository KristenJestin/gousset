import { describe, expect, test } from "vite-plus/test";

import { addDays } from "../balances";
import { monthFigures, pageFigures, statusOf } from "./figures";
import type { FigureOccurrence } from "./figures";
import { occurrencesBetween, readableFrom } from "./occurrences";
import type { Schedule } from "./occurrences";

// What a planned payment's page and the month's subscriptions say of its occurrences, and the
// state a payment is in (#282), read from occurrences given: nothing here reaches a database.

const NONE = () => false;

const SALARY: Schedule = {
  rhythm: "monthly",
  every: 1,
  dayRule: "start_day",
  shift: "none",
  startsOn: "2026-01-25",
  endsOn: null,
  count: null,
  endedOn: null,
};

const EUR = "EUR";

const line = (minor: number) => ({
  id: `line-${minor}`,
  label: "Example Corp",
  bookedOn: "2026-03-23",
  amount: { minor, currency: EUR },
  difference: { minor: 0, currency: EUR },
  byUser: false,
});

const occurrence = (
  dueOn: string,
  state: FigureOccurrence["state"],
  paid: number | null = null,
): FigureOccurrence => ({
  index: 0,
  occursOn: dueOn,
  dueOn,
  state,
  paidBy: paid === null ? null : line(paid),
});

describe("pageFigures, what this year paid", () => {
  test("an occurrence paid before its due day counts: due Mar 25, paid Mar 23, read on Mar 24", () => {
    const figures = pageFigures(
      [
        occurrence("2026-02-25", "paid", 100_000),
        occurrence("2026-03-25", "paid", 100_000),
        occurrence("2026-04-25", "to_come"),
      ],
      "2026-03-24",
      EUR,
    );

    expect(figures.year).toEqual({
      paid: { minor: 200_000, currency: EUR },
      paidCount: 2,
      dueCount: 2,
    });
    expect(figures.past.map((each) => each.dueOn)).toEqual(["2026-02-25"]);
    expect(figures.upcoming.map((each) => each.dueOn)).toEqual(["2026-04-25", "2026-03-25"]);
    expect(figures.next?.dueOn).toBe("2026-04-25");
  });

  test("the day after a due day, with no line yet, the next is that occurrence", () => {
    const figures = pageFigures(
      [occurrence("2026-03-01", "to_come"), occurrence("2026-04-01", "to_come")],
      "2026-03-04",
      EUR,
    );

    expect(figures.next?.dueOn).toBe("2026-03-01");
  });

  test("a paused occurrence is not due, a skipped one neither", () => {
    const figures = pageFigures(
      [
        occurrence("2026-01-25", "paid", 100_000),
        occurrence("2026-02-25", "skipped"),
        occurrence("2026-03-25", "paused"),
        occurrence("2026-04-25", "late"),
      ],
      "2026-05-01",
      EUR,
    );

    expect(figures.year.dueCount).toBe(2);
    expect(figures.year.paidCount).toBe(1);
  });

  test("another year's occurrences are not this year's", () => {
    const figures = pageFigures(
      [occurrence("2025-12-25", "paid", 100_000), occurrence("2026-01-25", "late")],
      "2026-02-01",
      EUR,
    );

    expect(figures.year).toEqual({
      paid: { minor: 0, currency: EUR },
      paidCount: 0,
      dueCount: 1,
    });
  });
});

describe("monthFigures, what the month's subscriptions say", () => {
  test("paid counts those due by the day read, the next is the first to come", () => {
    const figures = monthFigures(
      [
        occurrence("2026-02-25", "paid", 100_000),
        occurrence("2026-03-25", "to_come"),
        occurrence("2026-04-25", "to_come"),
      ],
      "2026-03-10",
    );

    expect(figures).toEqual({ paid: 1, nextOn: "2026-03-25" });
  });

  test("the day after a due day, with no line yet, the next is that occurrence", () => {
    const figures = monthFigures(
      [occurrence("2026-03-01", "to_come"), occurrence("2026-04-01", "to_come")],
      "2026-03-04",
    );

    expect(figures).toEqual({ paid: 0, nextOn: "2026-03-01" });
  });
});

describe("a first day moved before the start", () => {
  test("monthly from Sunday 2026-05-10, moved before, is first due on Friday the 8th", () => {
    const sunday: Schedule = {
      ...SALARY,
      startsOn: "2026-05-10",
      shift: "before",
      endsOn: "2045-05-10",
    };

    const read = occurrencesBetween(sunday, readableFrom(sunday), "2026-07-31", NONE);

    expect(read.map((each) => each.dueOn)).toEqual(["2026-05-08", "2026-06-10", "2026-07-10"]);
    expect(readableFrom(sunday)).toBe(addDays("2026-05-10", -15));
  });
});

describe("statusOf", () => {
  test("a payment that goes on is active, or paused when it was", () => {
    expect(statusOf(SALARY, null, "2026-03-24", NONE)).toBe("active");
    expect(statusOf(SALARY, "2026-03-01", "2026-03-24", NONE)).toBe("paused");
  });

  test("the user's end makes it ended", () => {
    expect(statusOf({ ...SALARY, endedOn: "2026-03-01" }, null, "2026-03-24", NONE)).toBe("ended");
  });

  test("an end that has passed makes it ended, with nothing more to come", () => {
    const ending = { ...SALARY, endsOn: "2026-03-25" };

    expect(statusOf(ending, null, "2026-03-25", NONE)).toBe("active");
    expect(statusOf(ending, null, "2026-03-26", NONE)).toBe("ended");
  });

  test("a count that ran out makes it ended once its last is due", () => {
    const twice = { ...SALARY, count: 2 };

    expect(statusOf(twice, null, "2026-02-25", NONE)).toBe("active");
    expect(statusOf(twice, null, "2026-02-26", NONE)).toBe("ended");
  });

  test("an end that has passed wins over a pause", () => {
    expect(statusOf({ ...SALARY, endsOn: "2026-02-01" }, "2026-01-30", "2026-03-24", NONE)).toBe(
      "ended",
    );
  });
});
