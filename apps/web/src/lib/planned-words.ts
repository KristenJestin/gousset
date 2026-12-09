import type {
  LinePlanned,
  Money,
  OccurrenceState,
  PlannedPayment,
  PlannedOccurrence,
  Schedule,
} from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import type { PlannedMarkProps } from "@gousset/ui/components/planned-mark";
import type { PlannedState } from "@gousset/ui/components/planned-list";
import type { StatusTone } from "@gousset/ui/components/status-chip";
import { formatCount } from "@gousset/ui/lib/count";
import { formatMoney } from "@gousset/ui/lib/money";

import { shortDay } from "./account-day";

// A planned payment in the page's words (#282): its rhythm, its amount, an occurrence's state. The
// list, a payment's page, an account's block and a line's detail say them the same way.

function asDate(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

/** "10th", "1er": a day of the month as an ordinal, in the page's language. */
function ordinalDay(day: number, locale: string): string {
  const n = String(day);

  switch (new Intl.PluralRules(locale, { type: "ordinal" }).select(day)) {
    case "one":
      return m.plannedOrdinalOne({ n });
    case "two":
      return m.plannedOrdinalTwo({ n });
    case "few":
      return m.plannedOrdinalFew({ n });
    default:
      return m.plannedOrdinalOther({ n });
  }
}

/** "monthly", "every 3 months". */
function cadenceOf(schedule: Pick<Schedule, "rhythm" | "every">): string {
  const { every } = schedule;

  switch (schedule.rhythm) {
    case "weekly":
      return every === 1 ? m.plannedWeekly() : m.plannedEveryWeeks({ every });
    case "monthly":
      return every === 1 ? m.plannedMonthly() : m.plannedEveryMonths({ every });
    case "yearly":
      return every === 1 ? m.plannedYearly() : m.plannedEveryYears({ every });
  }
}

/** On which day: "on the 10th", "on the last business day", "on 15 Mar.", "on Mondays". */
function dayOf(schedule: Schedule, locale: string): string {
  if (schedule.dayRule === "last_day") {
    return m.plannedOnLastDay();
  }

  if (schedule.dayRule === "last_business_day") {
    return m.plannedOnLastBusinessDay();
  }

  const start = asDate(schedule.startsOn);

  switch (schedule.rhythm) {
    case "weekly":
      return m.plannedOnWeekday({
        weekday: new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(
          start,
        ),
      });
    case "monthly":
      return m.plannedOnDay({ day: ordinalDay(start.getUTCDate(), locale) });
    case "yearly":
      return m.plannedOnDate({
        day: new Intl.DateTimeFormat(locale, {
          day: "numeric",
          month: "short",
          timeZone: "UTC",
        }).format(start),
      });
  }
}

/** "monthly, on the 10th · until 10 Jun. 2045": the rhythm, its day and its end, if any. */
export function rhythmWords(schedule: Schedule, locale: string): string {
  const said = m.plannedRhythm({ cadence: cadenceOf(schedule), day: dayOf(schedule, locale) });

  if (schedule.endsOn !== null) {
    return m.plannedUntil({ rhythm: said, day: shortDay(schedule.endsOn, locale, "") });
  }

  return schedule.count === null ? said : m.plannedTimes({ rhythm: said, count: schedule.count });
}

/** The amount of a planned payment, with a + for an income, and its tolerance's spread. */
function amountParts(
  payment: Pick<PlannedPayment, "amount" | "tolerance" | "kind">,
  locale: string,
) {
  const sign = payment.kind === "income" ? "always" : "auto";
  const { tolerance, amount } = payment;

  return {
    amount: formatMoney(amount, { locale, sign }),
    tolerance,
    spread:
      tolerance.kind === "amount"
        ? formatMoney({ minor: tolerance.minor, currency: amount.currency }, { locale })
        : "",
  };
}

/** "€612.40", "about +€2,150 ±5%": the amount, about and its tolerance, a + for an income. */
export function amountWords(
  payment: Pick<PlannedPayment, "amount" | "tolerance" | "kind">,
  locale: string,
): string {
  const { amount, tolerance, spread } = amountParts(payment, locale);

  switch (tolerance.kind) {
    case "exact":
      return amount;
    case "percent":
      return m.plannedAboutPercent({ amount, percent: tolerance.percent });
    case "amount":
      return m.plannedAboutAmount({ amount, spread });
  }
}

/**
 * "≈ +€2,150 ±5%": an approximate amount as the list shows it on one line (#485), "about" still
 * said to screen readers; none for an exact amount, which `amountWords` writes as it is.
 */
export function shortAmountWords(
  payment: Pick<PlannedPayment, "amount" | "tolerance" | "kind">,
  locale: string,
): string | undefined {
  const { amount, tolerance, spread } = amountParts(payment, locale);

  switch (tolerance.kind) {
    case "exact":
      return undefined;
    case "percent":
      return m.plannedApproxPercent({ amount, percent: tolerance.percent });
    case "amount":
      return m.plannedApproxAmount({ amount, spread });
  }
}

/** Each state's words and the tone of its chip: late asks for the user, changed is to be read. */
const STATES = {
  to_come: { label: () => m.plannedStateToCome(), tone: "neutral" },
  late: { label: () => m.plannedStateLate(), tone: "error" },
  paid: { label: () => m.plannedStatePaid(), tone: "done" },
  changed: { label: () => m.plannedStateChanged(), tone: "action" },
  skipped: { label: () => m.plannedStateSkipped(), tone: "undone" },
  paused: { label: () => m.plannedStatePaused(), tone: "neutral" },
} satisfies {
  [State in OccurrenceState]: { label: () => string; tone: StatusTone };
};

/** An occurrence's state, as a chip says it. */
export function stateWords(state: OccurrenceState): PlannedState {
  return { label: STATES[state].label(), tone: STATES[state].tone };
}

/** "+€12.10": the gap between what a line paid and what was planned. */
export function gapWords(occurrence: PlannedOccurrence, locale: string): string | undefined {
  const difference = occurrence.paidBy?.difference;

  return difference === undefined || difference.minor === 0
    ? undefined
    : formatMoney(difference, { locale, sign: "always" });
}

/** What a line's row says of the occurrence it paid (#454), for `PlannedMark`. */
export function markOfPlanned(
  planned: LinePlanned | null | undefined,
  amount: Money,
  locale: string,
  dayOfDue: (day: string) => string,
): PlannedMarkProps | undefined {
  if (planned === null || planned === undefined) {
    return undefined;
  }

  const { currency } = amount;
  const gap = Math.abs(amount.minor) - planned.payment.amountMinor;

  return {
    payment: planned.payment.name,
    day: dayOfDue(planned.dueOn),
    change:
      gap === 0
        ? undefined
        : {
            gap: formatMoney({ minor: gap, currency }, { locale, sign: "always" }),
            expected: formatMoney({ minor: planned.payment.amountMinor, currency }, { locale }),
          },
  };
}

/**
 * What the latest occurrence's state says besides, for the list: "10 Mar. · €612.40" paid,
 * "€652.10 on 16 Mar. (+€12.10)" changed, "expected 1 Mar." late.
 */
export function latestDetail(
  occurrence: PlannedOccurrence,
  locale: string,
  today: string,
): string | undefined {
  const day = (value: string) => shortDay(value, locale, today);
  const line = occurrence.paidBy;

  switch (occurrence.state) {
    case "paid":
      return line === null
        ? undefined
        : m.plannedPaidDetail({
            day: day(line.bookedOn),
            amount: formatMoney(line.amount, { locale }),
          });
    case "changed":
      return line === null
        ? undefined
        : m.plannedChangedDetail({
            amount: formatMoney(line.amount, { locale }),
            day: day(line.bookedOn),
            gap: gapWords(occurrence, locale) ?? "",
          });
    case "late":
    case "to_come":
      return m.plannedExpected({ day: day(occurrence.dueOn) });
    case "skipped":
    case "paused":
      return day(occurrence.dueOn);
  }
}

/** "Fri. 10 Apr. 2026": a day with its weekday, as the preview lists the next occurrences. */
export function weekdayDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(asDate(day));
}

/** "Sunday": a day's weekday, for what the weekend rule did. */
export function weekdayOf(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(asDate(day));
}

/** What deleting a planned payment says of its linked lines, which it frees and keeps (#531). */
export function deletionWords(lines: number, locale: string): string {
  if (lines === 0) {
    return m.plannedDeleteDescriptionNone();
  }

  const count = formatCount(lines, locale);

  return new Intl.PluralRules(locale).select(lines) === "one"
    ? m.plannedDeleteDescriptionOne({ count })
    : m.plannedDeleteDescriptionOther({ count });
}
