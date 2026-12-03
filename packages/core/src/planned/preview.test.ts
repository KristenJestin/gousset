import { Effect } from "effect";
import { describe, expect, test } from "vite-plus/test";

import { holidaysOf } from "./holidays";
import type { Schedule } from "./occurrences";
import { PREVIEW_COUNT, previewOf } from "./preview";

// The preview of a planned payment's next occurrences in its create sheet (#282; docs/wireframes,
// screen 13): the next three from today, or from its start when later, each day moved by the
// weekend rule said, then its last one and the count when it ends. #277's invented "Home loan".

const FRANCE = await Effect.runPromise(holidaysOf("FR"));
const NONE = () => false;

const HOME_LOAN: Schedule = {
  rhythm: "monthly",
  every: 1,
  dayRule: "start_day",
  shift: "none",
  startsOn: "2026-04-10",
  endsOn: "2045-06-10",
  count: null,
  endedOn: null,
};

describe("previewOf", () => {
  test("Home loan, monthly on the 10th until 2045-06-10: the next three tenths, its last and 231 in all", () => {
    const preview = previewOf(HOME_LOAN, "2026-03-20", FRANCE);

    expect(PREVIEW_COUNT).toBe(3);
    expect(preview.next.map((each) => each.dueOn)).toEqual([
      "2026-04-10",
      "2026-05-10",
      "2026-06-10",
    ]);

    // 10 May 2026 is a Sunday: no shift, so it stays.
    expect(preview.next[1]).toMatchObject({ occursOn: "2026-05-10", businessDay: false });
    expect(preview.next[0]).toMatchObject({ businessDay: true });
    expect(preview.last).toMatchObject({ occursOn: "2045-06-10" });
    expect(preview.total).toBe(231);
  });

  test("read from today once the start has passed", () => {
    const preview = previewOf(HOME_LOAN, "2026-12-03", NONE);

    expect(preview.next.map((each) => each.dueOn)).toEqual([
      "2026-12-10",
      "2027-01-10",
      "2027-02-10",
    ]);
  });

  test("a day moved after a weekend is due on the Monday", () => {
    const preview = previewOf({ ...HOME_LOAN, shift: "after" }, "2026-04-11", NONE);

    expect(preview.next[0]).toMatchObject({
      occursOn: "2026-05-10",
      dueOn: "2026-05-11",
      businessDay: false,
    });
  });

  test("one that goes on has no last and no count", () => {
    const preview = previewOf({ ...HOME_LOAN, endsOn: null }, "2026-03-20", NONE);

    expect(preview.last).toBeNull();
    expect(preview.total).toBeNull();
    expect(preview.next).toHaveLength(3);
  });

  test("an end by count: its last is the count's, fewer than three when it ends first", () => {
    const preview = previewOf(
      { ...HOME_LOAN, endsOn: null, count: 2, rhythm: "yearly" },
      "2026-01-01",
      NONE,
    );

    expect(preview.next.map((each) => each.occursOn)).toEqual(["2026-04-10", "2027-04-10"]);
    expect(preview.last).toMatchObject({ occursOn: "2027-04-10" });
    expect(preview.total).toBe(2);
  });

  test("every 12 years, weekly every 12 weeks: three still found", () => {
    expect(
      previewOf({ ...HOME_LOAN, endsOn: null, rhythm: "yearly", every: 12 }, "2026-01-01", NONE)
        .next,
    ).toHaveLength(3);
    expect(
      previewOf({ ...HOME_LOAN, endsOn: null, rhythm: "weekly", every: 12 }, "2026-01-01", NONE)
        .next,
    ).toHaveLength(3);
  });

  test("a first day on a weekend moved before the start is kept, in the next days and in the total", () => {
    // 10 May 2026 is a Sunday: moved before, the first payment is due on Friday the 8th.
    const sunday: Schedule = {
      ...HOME_LOAN,
      startsOn: "2026-05-10",
      endsOn: "2045-05-10",
      shift: "before",
    };

    const preview = previewOf(sunday, "2026-04-01", NONE);

    expect(preview.next.map((each) => each.dueOn)).toEqual([
      "2026-05-08",
      "2026-06-10",
      "2026-07-10",
    ]);
    expect(preview.total).toBe(229);
  });

  test("the first one is left out once its due day has passed, though the start has not", () => {
    const sunday: Schedule = { ...HOME_LOAN, startsOn: "2026-05-10", shift: "before" };

    expect(previewOf(sunday, "2026-05-09", NONE).next[0]).toMatchObject({ dueOn: "2026-06-10" });
  });

  test("a last business day on a weekend month end, before the start, is kept", () => {
    // 31 May 2026 is a Sunday: the last business day is Friday the 29th, before a start on the 31st.
    const salary: Schedule = {
      ...HOME_LOAN,
      dayRule: "last_business_day",
      startsOn: "2026-05-31",
      endsOn: null,
    };

    expect(previewOf(salary, "2026-05-01", NONE).next[0]).toMatchObject({ dueOn: "2026-05-29" });
  });
});
