import { describe, expect, test } from "vite-plus/test";

import { monthHandover } from "./month-handover";
import type { MonthHandover } from "./month-handover";

// Reviewing the first line of a month (#456): its separator passes to the next line of that month.
// Invented lines, newest first: two of March, three of February, one of December 2025.

const LINES = [
  { id: "mar-9", month: "March" },
  { id: "mar-2", month: "March" },
  { id: "feb-27", month: "February" },
  { id: "feb-12", month: "February" },
  { id: "feb-3", month: "February" },
  { id: "dec-31", month: "December 2025" },
];

const without = (...ids: ReadonlyArray<string>) => LINES.filter((line) => !ids.includes(line.id));

const PASSING: MonthHandover = { from: "feb-27", to: "feb-12", done: false };

/** The line accepted, drawn on screen, from the rows `before` to the rows `after`. */
const accept = (
  id: string,
  before = LINES,
  after = before.filter((line) => line.id !== id),
  current?: MonthHandover,
) => monthHandover(current, before, after, id, true);

describe("monthHandover", () => {
  test("passes a month's separator to its next line when the first one leaves", () => {
    expect(accept("feb-27")).toEqual(PASSING);
  });

  test("passes it at the top of the list too", () => {
    expect(accept("mar-9")).toEqual({ from: "mar-9", to: "mar-2", done: false });
  });

  test("passes nothing for a line that opens no month, or the only line of one", () => {
    expect(accept("feb-12")).toBeUndefined();
    expect(accept("dec-31")).toBeUndefined();
  });

  test("passes nothing when the line is not on screen", () => {
    expect(monthHandover(undefined, LINES, without("feb-27"), "feb-27", false)).toBeUndefined();
  });

  test("passes nothing when other lines change above, as a new search does", () => {
    expect(accept("feb-27", LINES, without("feb-27", "mar-2"))).toBeUndefined();
  });

  test("goes on while the list is read again during the fold", () => {
    const before = without("feb-27");

    expect(monthHandover(PASSING, before, [...before], "feb-27", false)).toBe(PASSING);
  });

  test("is forgotten once done, or when its line no longer opens the month", () => {
    const before = without("feb-27");
    const done = { ...PASSING, done: true };

    expect(monthHandover(done, before, [...before], "feb-27", false)).toBeUndefined();
    expect(
      monthHandover(PASSING, before, without("feb-27", "feb-12"), "feb-27", false),
    ).toBeUndefined();
  });

  test("leaves the separator where it is when the line taking it is accepted in turn", () => {
    expect(accept("feb-12", without("feb-27"), without("feb-27", "feb-12"), PASSING)).toEqual({
      from: "feb-27",
      to: "feb-3",
      done: false,
    });
  });
});
