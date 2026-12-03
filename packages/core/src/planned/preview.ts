import { addDays } from "../balances";
import { isBusinessDay, occurrencesBetween, readableFrom } from "./occurrences";
import type { IsHoliday, Occurrence, Schedule } from "./occurrences";

// The preview of a planned payment's occurrences in its create and edit sheet (#282; docs/wireframes,
// screen 13), redrawn as each field changes: pure, from the schedule being typed, nothing kept.

/** How many occurrences the preview lists. */
export const PREVIEW_COUNT = 3;

/** An occurrence as the preview says it: whether its own day is a business day, which the rule moves. */
export type PreviewOccurrence = Occurrence & { readonly businessDay: boolean };

/** The next occurrences, then the last one and how many in all when it ends. */
export type PlannedPreview = {
  readonly next: ReadonlyArray<PreviewOccurrence>;
  readonly last: PreviewOccurrence | null;
  readonly total: number | null;
};

/** The longest gap between two occurrences of a rhythm, in days, with room for a shift. */
const PERIOD_DAYS = { weekly: 7, monthly: 31, yearly: 366 } as const;

/** Past any day a declaration can reach: an end is read on it, a count stops the reading first. */
const FAR = "9999-01-01";

const said = (occurrence: Occurrence, isHoliday: IsHoliday): PreviewOccurrence => ({
  ...occurrence,
  businessDay: isBusinessDay(occurrence.occursOn, isHoliday),
});

/**
 * The next `PREVIEW_COUNT` occurrences due from `today`, or from the start when it is later (a first one moved before the start counts), and,
 * when the schedule ends (a day or a count), its last occurrence and how many it has in all.
 */
export function previewOf(schedule: Schedule, today: string, isHoliday: IsHoliday): PlannedPreview {
  // From the start less a shift: the first occurrence may be due before the start's own day.
  const first = readableFrom(schedule);
  const from = first > today ? first : today;
  const ahead = (PREVIEW_COUNT + 1) * schedule.every * PERIOD_DAYS[schedule.rhythm];

  const next = occurrencesBetween(schedule, from, addDays(from, ahead), isHoliday)
    .slice(0, PREVIEW_COUNT)
    .map((each) => said(each, isHoliday));

  if (schedule.endsOn === null && schedule.count === null) {
    return { next, last: null, total: null };
  }

  const all = occurrencesBetween(schedule, readableFrom(schedule), FAR, isHoliday);
  const last = all.at(-1);

  return {
    next,
    last: last === undefined ? null : said(last, isHoliday),
    total: all.length,
  };
}
