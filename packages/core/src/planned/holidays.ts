import type Holidays from "date-holidays";
import { Effect } from "effect";

import { addDays } from "../balances";
import type { IsHoliday } from "./occurrences";

// The public holidays a planned payment's business-day shift reads (#278): those of the country the
// user chose (`auth_user.holiday_country`), France by default, computed for any year by the
// `date-holidays` package, never typed by hand (docs/data-model.md, "v0.7: Planned payments").
//
// The package is loaded on first use, never at import: its data weighs about two megabytes, and a
// browser bundle that imports anything of `@gousset/core` would otherwise carry it.

/** The country of a user who chose none. */
export const DEFAULT_HOLIDAY_COUNTRY = "FR";

/** The holidays that close banks: `public` and `bank`, not school holidays nor observances. */
const CLOSED: ReadonlyArray<"public" | "bank"> = ["public", "bank"];

let loading: Promise<typeof Holidays> | undefined;
let countries: ReadonlyArray<string> | undefined;

/** The package's calendar, loaded once. */
const calendar = Effect.promise(() => {
  loading ??= import("date-holidays").then((module) => module.default);

  return loading;
});

/** Every country the package knows, by its ISO 3166-1 alpha-2 code, in order. */
export const holidayCountries: Effect.Effect<ReadonlyArray<string>> = Effect.map(
  calendar,
  (Calendar) => {
    countries ??= Object.keys(new Calendar().getCountries("en")).toSorted();

    return countries;
  },
);

/** Whether a code is a country whose holidays are known. */
export const isHolidayCountry = (code: string) =>
  Effect.map(holidayCountries, (known) => known.includes(code));

/** The closed days of a year, per country, computed once. */
const years = new Map<string, ReadonlySet<string>>();

function closedDays(Calendar: typeof Holidays, country: string, year: number) {
  const key = `${country}:${year}`;
  const kept = years.get(key);

  if (kept !== undefined) {
    return kept;
  }

  const days = new Set<string>();

  for (const holiday of new Calendar(country, { types: [...CLOSED] }).getHolidays(year)) {
    if (!CLOSED.some((type) => type === holiday.type)) {
      continue;
    }

    // A holiday of several days counts each: its end is the day after its last, as the package
    // writes it.
    const first = holiday.date.slice(0, 10);

    const length = Math.max(
      1,
      Math.round((holiday.end.getTime() - holiday.start.getTime()) / 86_400_000),
    );

    for (let offset = 0; offset < length; offset += 1) {
      days.add(addDays(first, offset));
    }
  }

  years.set(key, days);

  return days;
}

/** Whether a day is a public holiday of `country`; none for a country the package does not know. */
export const holidaysOf = (country: string): Effect.Effect<IsHoliday> =>
  Effect.gen(function* () {
    const Calendar = yield* calendar;

    if (!(yield* isHolidayCountry(country))) {
      return () => false;
    }

    return (day: string) => closedDays(Calendar, country, Number(day.slice(0, 4))).has(day);
  });
