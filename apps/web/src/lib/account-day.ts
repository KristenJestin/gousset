// A day (`YYYY-MM-DD`) worded for the accounts pages, in the page's language.

function asDate(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

// A bank day has no time zone (docs/data-model.md, "Dates"): parsed as UTC midnight above, it is
// formatted in UTC too, or a reader west of the bank would see the day before.

/** The forms of a list's rows, built once per language: building one is slow, rows are many. */
const rowForms = new Map<string, Intl.DateTimeFormat>();

function rowForm(locale: string, form: "day" | "month", withYear: boolean): Intl.DateTimeFormat {
  const key = `${locale}:${form}:${String(withYear)}`;
  const known = rowForms.get(key);

  if (known !== undefined) {
    return known;
  }

  const made = new Intl.DateTimeFormat(locale, {
    day: form === "day" ? "numeric" : undefined,
    month: form === "day" ? "short" : "long",
    year: withYear ? "numeric" : undefined,
    timeZone: "UTC",
  });

  rowForms.set(key, made);

  return made;
}

/** The year a day (`YYYY-MM-DD`) or a month (`YYYY-MM`) falls in: `2026`. */
function yearOf(dayOrMonth: string): string {
  return dayOrMonth.slice(0, 4);
}

/**
 * "Oct 31": a statement's day, a line's day. A day of another year than `now`'s carries its year,
 * "Oct 31, 2024": on a list over several years, "Jan 24" and "Jan 25" may be ten years apart
 * (#288). `now` is today or the current month on the server's clock (the route context's
 * `currentMonth`): the server and the browser write the same text.
 */
export function shortDay(day: string, locale: string, now: string): string {
  return rowForm(locale, "day", yearOf(day) !== yearOf(now)).format(asDate(day));
}

/**
 * A day's month as the separators of a list of lines say it (#456): "March" in `now`'s year,
 * "December 2025" in another. Two months of a list are never worded alike.
 */
export function separatorMonth(day: string, locale: string, now: string): string {
  return rowForm(locale, "month", yearOf(day) !== yearOf(now)).format(asDate(day));
}

/** `shortDay` for many days at once, as the operations' rows need. */
export function shortDays(locale: string, now: string): (day: string) => string {
  return (day) => shortDay(day, locale, now);
}

/**
 * Thin and narrow no-break spaces: Node's ICU puts them around a range's dash where Chromium's
 * puts plain spaces, and the server's text must be the browser's, or React draws the page again.
 */
const ENGINE_SPACES = /[  ]/g;

/** "1–31 Oct 2026": a statement's period, from its first day to its last. */
export function dayRange(from: string, to: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
    .formatRange(asDate(from), asDate(to))
    .replaceAll(ENGINE_SPACES, " ");
}

/** "31 October 2026": an account's settings, a close confirmation. */
export function longDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(asDate(day));
}

/** "Jun 2022": a month (`YYYY-MM`), a subject's last expense's (#300). */
export function shortMonth(month: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(asDate(`${month}-01`));
}

/** "October": the month `in`/`out` cover on an account's page. */
export function monthLabel(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(asDate(day));
}
