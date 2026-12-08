import { occurrencesBetween } from "./occurrences";
import type { IsHoliday, Occurrence, OccurrenceState, Schedule } from "./occurrences";
import type { PaidLine } from "./planned";
import { PREVIEW_COUNT } from "./preview";
import type { PlannedStatus } from "./values";

import type { Money } from "../month";

// What a planned payment's page and the month's subscriptions say of its occurrences (#282, #280),
// and the state it is in: read from occurrences given, so that they are tested without a database.

/** An occurrence with its state and the line that paid it, as the figures read it. */
export type FigureOccurrence = Occurrence & {
  readonly state: OccurrenceState;
  readonly paidBy: PaidLine | null;
};

/** What a planned payment's page holds besides the payment. */
export type PageFigures<Each extends FigureOccurrence> = {
  readonly next: Each | null;
  /** What the lines that paid this year's occurrences come to, and how many of those due were paid. */
  readonly year: {
    readonly paid: Money;
    readonly paidCount: number;
    readonly dueCount: number;
  };
  /** The next occurrences after today, at most `PREVIEW_COUNT`, the latest first. */
  readonly upcoming: ReadonlyArray<Each>;
  /** Every occurrence due by today, the latest first. */
  readonly past: ReadonlyArray<Each>;
};

/**
 * The page's figures from every occurrence read, in order, up to a little past today. This year's
 * are those due this year that the user did not skip: one paid before its due day counts as paid
 * and as due, one paused is not due, and one not yet due and not paid is still to come.
 */
export function pageFigures<Each extends FigureOccurrence>(
  occurrences: ReadonlyArray<Each>,
  day: string,
  currency: string,
): PageFigures<Each> {
  const past = occurrences.filter((each) => each.dueOn <= day).toReversed();

  const upcoming = occurrences
    .filter((each) => each.dueOn > day)
    .slice(0, PREVIEW_COUNT)
    .toReversed();

  const thisYear = occurrences.filter(
    (each) => each.dueOn.slice(0, 4) === day.slice(0, 4) && each.state !== "skipped",
  );

  const paidThisYear = thisYear.flatMap((each) => (each.paidBy === null ? [] : [each.paidBy]));

  const due = thisYear.filter(
    (each) => each.state !== "paused" && (each.dueOn <= day || each.paidBy !== null),
  );

  return {
    next: occurrences.find((each) => each.state === "to_come") ?? null,
    year: {
      paid: {
        minor: paidThisYear.reduce((sum, line) => sum + line.amount.minor, 0),
        currency,
      },
      paidCount: paidThisYear.length,
      dueCount: due.length,
    },
    upcoming,
    past,
  };
}

/** What a month's subscriptions say of a planned expense: its paid occurrences and its next. */
export function monthFigures(occurrences: ReadonlyArray<FigureOccurrence>, asOf: string) {
  return {
    paid: occurrences.filter(
      (each) => each.dueOn <= asOf && (each.state === "paid" || each.state === "changed"),
    ).length,
    nextOn: occurrences.find((each) => each.state === "to_come")?.dueOn ?? null,
  };
}

/** Past any day a declaration can reach: an end is read on it, a count stops the reading first. */
const FAR = "9999-01-01";

/**
 * The state a payment is in on `day`: ended when the user ended it, or when it has an end (a day or
 * a count) and no occurrence is due from today on; else paused while paused, else active.
 */
export function statusOf(
  schedule: Schedule,
  pausedSince: string | null,
  day: string,
  isHoliday: IsHoliday,
): PlannedStatus {
  if (schedule.endedOn !== null) {
    return "ended";
  }

  const ends = schedule.endsOn !== null || schedule.count !== null;

  if (ends && occurrencesBetween(schedule, day, FAR, isHoliday).length === 0) {
    return "ended";
  }

  return pausedSince === null ? "active" : "paused";
}

/**
 * Whether a payment had ended before `first`, a month's first day, so that the month's list leaves
 * it out (#493): its declaration's own end (a day or a count), read as `statusOf` reads it on that
 * day, or the user's end on an earlier day.
 */
export function endedBefore(schedule: Schedule, first: string, isHoliday: IsHoliday): boolean {
  if (schedule.endedOn !== null && schedule.endedOn < first) {
    return true;
  }

  return statusOf({ ...schedule, endedOn: null }, null, first, isHoliday) === "ended";
}

/**
 * Whether the list of the month ending on `last` says a payment is paused (#493): `statusOf`'s
 * answer today, as the Planned page gives it, but not in a month gone by before the pause began.
 */
export function pausedIn(
  schedule: Schedule,
  pausedSince: string | null,
  last: string,
  day: string,
  isHoliday: IsHoliday,
): boolean {
  if (pausedSince === null || statusOf(schedule, pausedSince, day, isHoliday) !== "paused") {
    return false;
  }

  return day <= last || pausedSince <= last;
}
