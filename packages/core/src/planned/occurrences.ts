import { addDays } from "../balances";

// A planned payment's occurrences (#278; docs/data-model.md, "v0.7: Planned payments"), computed
// from its declaration on read, never stored. Pure: the public holidays are given as a function, so
// that a test gives its own and the reads give the user's country's (./holidays.ts).

/** How often a planned payment comes: every `every` weeks, months or years. */
export type Rhythm = "weekly" | "monthly" | "yearly";

/** Which day of its month it comes: the start's day, the month's last, its last business day. */
export type DayRule = "start_day" | "last_day" | "last_business_day";

/** Where a day that is no business day moves. */
export type Shift = "none" | "before" | "after";

/** What the occurrences are computed from: the declaration, as `planned_payment` keeps it. */
export type Schedule = {
  readonly rhythm: Rhythm;
  readonly every: number;
  readonly dayRule: DayRule;
  readonly shift: Shift;
  readonly startsOn: string;
  /** Its last day as declared; null when it ends by a count, or goes on. */
  readonly endsOn: string | null;
  /** How many times it comes; null when it ends on a day, or goes on. */
  readonly count: number | null;
  /** The day the user ended it: nothing whose own day is after it. */
  readonly endedOn: string | null;
};

/** Whether a day (`YYYY-MM-DD`) is a public holiday. */
export type IsHoliday = (day: string) => boolean;

/**
 * One occurrence: its rank from the first (0), its own day from the rhythm and the day rule, and
 * the day it is due, moved off a weekend or a holiday as the schedule says.
 */
export type Occurrence = {
  readonly index: number;
  readonly occursOn: string;
  readonly dueOn: string;
};

/**
 * What an occurrence is on a day read (#279): paid by a line, paid of another amount than planned
 * (changed), skipped by the user, paused, late (its window passed with no line) or still to come.
 */
export type OccurrenceState = "to_come" | "late" | "paid" | "changed" | "skipped" | "paused";

/**
 * How many days before or after its due day a line may pay an occurrence, by rhythm (#279): a bank
 * books a debit on its day or the next working day, a salary comes a few days early, a yearly bill
 * may wait for a reminder. Each is under half the shortest gap between two occurrences of the
 * rhythm (7 days, 28, 365), so that two occurrences of one payment never share a line's day.
 */
export const WINDOW_DAYS = {
  weekly: 2,
  monthly: 7,
  yearly: 15,
} as const satisfies { readonly [rhythm in Rhythm]: number };

/** At most this many occurrences per declaration: two centuries of weekly payments. */
export const MAX_OCCURRENCES = 10_000;

/**
 * How far a due day can be from its own day: a shift steps over a weekend and the holidays next to
 * it, never this far. A span is read this much wider, so that an occurrence carried into it is in.
 */
const MAX_SHIFT_DAYS = 15;

/**
 * The day to read a schedule from so that none of its occurrences is missed: the first one may be
 * due before the start (a first own day on a weekend, moved before), by up to a shift. Those whose
 * own day is before the start are never found, so reading wide costs none.
 */
export const readableFrom = (schedule: Schedule): string =>
  addDays(schedule.startsOn, -MAX_SHIFT_DAYS);

const pad = (value: number) => String(value).padStart(2, "0");

const dayString = (year: number, month: number, day: number) =>
  `${String(year).padStart(4, "0")}-${pad(month)}-${pad(day)}`;

/** How many days a month has (`month` from 1 to 12). */
const monthDays = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** The day of the week, 0 for Sunday. */
const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/** A business day: no Saturday, no Sunday, no public holiday. */
export function isBusinessDay(day: string, isHoliday: IsHoliday): boolean {
  const weekday = weekdayOf(day);

  return weekday !== 0 && weekday !== 6 && !isHoliday(day);
}

/** The nearest business day from `day` on, stepping `by` days (-1 before, 1 after). */
function businessDayFrom(day: string, by: -1 | 1, isHoliday: IsHoliday): string {
  let found = day;

  for (let step = 0; step < MAX_SHIFT_DAYS && !isBusinessDay(found, isHoliday); step += 1) {
    found = addDays(found, by);
  }

  return found;
}

/** The k-th occurrence's own day, before any shift. */
function ownDayOf(schedule: Schedule, index: number): string {
  if (schedule.rhythm === "weekly") {
    return addDays(schedule.startsOn, 7 * schedule.every * index);
  }

  const [startYear = 0, startMonth = 1, startDay = 1] = schedule.startsOn.split("-").map(Number);

  const months =
    schedule.rhythm === "monthly" ? schedule.every * index : 12 * schedule.every * index;

  const counted = startYear * 12 + (startMonth - 1) + months;
  const year = Math.floor(counted / 12);
  const month = (counted % 12) + 1;
  const last = monthDays(year, month);

  return dayString(year, month, schedule.dayRule === "start_day" ? Math.min(startDay, last) : last);
}

/** The day an occurrence is due, its own day moved as the schedule says. */
export function dueDayOf(schedule: Schedule, ownDay: string, isHoliday: IsHoliday): string {
  if (schedule.dayRule === "last_business_day") {
    return businessDayFrom(ownDay, -1, isHoliday);
  }

  switch (schedule.shift) {
    case "none": {
      return ownDay;
    }

    case "before": {
      return businessDayFrom(ownDay, -1, isHoliday);
    }

    case "after": {
      return businessDayFrom(ownDay, 1, isHoliday);
    }
  }
}

/**
 * The occurrences due from `from` to `to` (both included), in order. They are counted from the
 * first, so that an end by count holds whatever the span; an end, a count and the user's end are
 * read on each one's own day.
 */
export function occurrencesBetween(
  schedule: Schedule,
  from: string,
  to: string,
  isHoliday: IsHoliday,
): ReadonlyArray<Occurrence> {
  const found: Array<Occurrence> = [];
  const lastOwnDay = addDays(to, MAX_SHIFT_DAYS);
  const limit = Math.min(schedule.count ?? MAX_OCCURRENCES, MAX_OCCURRENCES);

  for (let index = 0; index < limit; index += 1) {
    const occursOn = ownDayOf(schedule, index);

    if (
      occursOn > lastOwnDay ||
      (schedule.endsOn !== null && occursOn > schedule.endsOn) ||
      (schedule.endedOn !== null && occursOn > schedule.endedOn)
    ) {
      break;
    }

    const dueOn = dueDayOf(schedule, occursOn, isHoliday);

    if (occursOn >= schedule.startsOn && dueOn >= from && dueOn <= to) {
      found.push({ index, occursOn, dueOn });
    }
  }

  return found;
}

/**
 * The occurrence a day names: the one whose own day or due day it is. Searched a month around it,
 * since a shift moves a due day a few days at most.
 */
export function occurrenceOn(
  schedule: Schedule,
  day: string,
  isHoliday: IsHoliday,
): Occurrence | undefined {
  return occurrencesBetween(schedule, addDays(day, -31), addDays(day, 31), isHoliday).find(
    (each) => each.occursOn === day || each.dueOn === day,
  );
}

/**
 * The day a new amount holds from (#449), as it is compared with the occurrences' own days: a day
 * some occurrence is due is read as that occurrence's own day, so that it takes the new amount even
 * when a shift carried it past its own; any other day as given.
 */
export function dayOfChange(schedule: Schedule, day: string, isHoliday: IsHoliday): string {
  return occurrenceOn(schedule, day, isHoliday)?.occursOn ?? day;
}

/**
 * What is known of a planned payment's occurrences: those the user skipped, a pause, and those a
 * line paid.
 */
export type UserMarks = {
  /** The own days of the occurrences the user skipped. */
  readonly skipped: ReadonlySet<string>;
  readonly pausedSince: string | null;
  /**
   * The own days of the occurrences a line paid, each with the line's amount less the planned one,
   * in minor units (0 when they are the same).
   */
  readonly paid?: ReadonlyMap<string, number>;
};

/**
 * An occurrence's state on the day read (today). A line that paid it wins over a skip or a pause:
 * the money moved. Else it is still to come until its window has passed (`WINDOW_DAYS`), late after.
 */
export function stateOf(
  occurrence: Occurrence,
  marks: UserMarks,
  today: string,
  rhythm: Rhythm,
): OccurrenceState {
  const difference = marks.paid?.get(occurrence.occursOn);

  if (difference !== undefined) {
    return difference === 0 ? "paid" : "changed";
  }

  if (marks.skipped.has(occurrence.occursOn)) {
    return "skipped";
  }

  if (marks.pausedSince !== null && occurrence.occursOn >= marks.pausedSince) {
    return "paused";
  }

  return addDays(occurrence.dueOn, WINDOW_DAYS[rhythm]) >= today ? "to_come" : "late";
}

/**
 * The own days of the occurrences a pause covered: from the day it began to `last` (both
 * included). Resuming gives the day before the resume, so that today's is expected again; ending
 * gives the day it ends on. Skipped, they never come back late. Read on the own day, as a pause is.
 */
export function coveredByPause(
  schedule: Schedule,
  pausedSince: string,
  last: string,
  isHoliday: IsHoliday,
): ReadonlyArray<string> {
  return occurrencesBetween(
    schedule,
    addDays(pausedSince, -MAX_SHIFT_DAYS),
    addDays(last, MAX_SHIFT_DAYS),
    isHoliday,
  )
    .filter((each) => each.occursOn >= pausedSince && each.occursOn <= last)
    .map((each) => each.occursOn);
}

/** Whether `day` is the own day of one of a schedule's occurrences, whatever the holidays. */
function isOccurrenceDay(schedule: Schedule, day: string): boolean {
  return occurrencesBetween(
    schedule,
    addDays(day, -MAX_SHIFT_DAYS),
    addDays(day, MAX_SHIFT_DAYS),
    () => false,
  ).some((each) => each.occursOn === day);
}

/**
 * The skips an edit of the schedule leaves pointing at no occurrence. A skip is kept by an own
 * day, so only what moves the own days matters (the start, the rhythm, its step or its day rule):
 * the skips that no longer fall on an occurrence of the new schedule are the ones to drop, those
 * that still do are kept, by chance or not. An end or a shift moves none, and drops none.
 */
export function staleSkips(
  before: Schedule,
  after: Schedule,
  skipped: Iterable<string>,
): ReadonlyArray<string> {
  const same =
    before.startsOn === after.startsOn &&
    before.rhythm === after.rhythm &&
    before.every === after.every &&
    before.dayRule === after.dayRule;

  if (same) {
    return [];
  }

  // The new end is not read: a skip past it is kept, in case the end is moved back.
  const open: Schedule = { ...after, endsOn: null, count: null, endedOn: null };

  return [...skipped].filter((day) => !isOccurrenceDay(open, day));
}
