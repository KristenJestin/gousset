import type { AccountEnvelope, AccountKind } from "./account-values";

// The tax envelopes (#253; docs/vision.md, "Tax envelopes"; docs/data-model.md, v0.6): the rules
// the law gives today for the envelopes Gousset ships, and what an account under one shows. The
// rules only fill an account's own values when its envelope is chosen: each account keeps its own
// cap and key date, which the user changes when the law does. Pure, so that the account's form can
// fill them in the browser as the server does. The sources are in docs/data-model.md.

/** What the law gives an envelope today. */
export type EnvelopeRule = {
  /** The most that may be paid in, in euro cents; null when the law sets none. */
  readonly capEuroMinor: number | null;
  /** The years after the opening that make the key date; null when nothing changes with age. */
  readonly keyYears: number | null;
};

/**
 * The PEA: €150,000 of deposits, five years before a withdrawal no longer closes the plan. Life
 * insurance: no cap, eight years before its gains are taxed more lightly. The Livret A: €22,950 of
 * balance, no key date. A retirement savings plan (PER, #530): no cap, and its key date is the
 * retirement day the user gives, before which its money is locked. `other` has no rule: the user
 * gives its values.
 */
export const ENVELOPE_RULES = {
  pea: { capEuroMinor: 15_000_000, keyYears: 5 },
  life_insurance: { capEuroMinor: null, keyYears: 8 },
  livret_a: { capEuroMinor: 2_295_000, keyYears: null },
  other: { capEuroMinor: null, keyYears: null },
  per: { capEuroMinor: null, keyYears: null },
} as const satisfies { readonly [Envelope in AccountEnvelope]: EnvelopeRule };

/** An envelope's values on one account: its cap, in the account's minor units, and its key date. */
export type EnvelopeValues = {
  readonly capMinor: number | null;
  readonly keyDate: string | null;
};

const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** The last day of a month, 1 to 12. */
function lastDayOf(year: number, month: number): number {
  const lengths = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  return lengths[month - 1] ?? 31;
}

const twoDigits = (value: number): string => String(value).padStart(2, "0");

/**
 * The day `months` months after `day`, both `YYYY-MM-DD`: the same day of the month, or the last
 * day of a shorter month (31 January and one month is 28 or 29 February).
 */
export function addMonths(day: string, months: number): string {
  const total = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1 + months;
  const year = Math.floor(total / 12);
  const month = total - year * 12 + 1;
  const date = Math.min(Number(day.slice(8, 10)), lastDayOf(year, month));

  return `${String(year).padStart(4, "0")}-${twoDigits(month)}-${twoDigits(date)}`;
}

/** The day `years` years after `day`: an envelope opened on 29 February turns on the 28th. */
export const addYears = (day: string, years: number): string => addMonths(day, years * 12);

/**
 * The values an account takes when its envelope is chosen: the rule's cap when the account is in
 * euros (the law writes it in euros, and converting waits for exchange rates), and the key date the
 * rule's years after the opening, when the opening is known.
 */
export function envelopeDefaults(
  envelope: AccountEnvelope,
  currency: string,
  openedOn: string | null,
): EnvelopeValues {
  const rule: EnvelopeRule = ENVELOPE_RULES[envelope];

  return {
    capMinor: currency === "EUR" ? rule.capEuroMinor : null,
    keyDate: rule.keyYears === null || openedOn === null ? null : addYears(openedOn, rule.keyYears),
  };
}

/**
 * What counts against an envelope's cap: on an investment account (a PEA) the money paid in, its
 * deposits, whatever it earned since; on a savings account (a Livret A) its balance, since no
 * deposit is taken once the balance reaches the cap.
 */
export type CapMeasure = "deposits" | "balance";

export const capMeasureOf = (kind: AccountKind): CapMeasure =>
  kind === "savings" ? "balance" : "deposits";

/** How long until a day: whole years, then whole months, then days. */
export type TimeLeft = {
  readonly years: number;
  readonly months: number;
  readonly days: number;
};

const DAY_MS = 86_400_000;

const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** The whole steps of `step` from `from` that stay on or before `to`. */
function wholeSteps(
  from: string,
  to: string,
  step: (day: string, count: number) => string,
): number {
  let count = 0;

  while (step(from, count + 1) <= to) {
    count += 1;
  }

  return count;
}

/**
 * The time from `from` to `to`, a later day: the whole months from `from` that stay on or before
 * `to`, written as years and months, then the days left.
 */
export function timeLeft(from: string, to: string): TimeLeft {
  const months = wholeSteps(from, to, addMonths);

  return {
    years: Math.floor(months / 12),
    months: months % 12,
    days: daysBetween(addMonths(from, months), to),
  };
}

/** What an account under an envelope shows (docs/data-model.md, v0.6, "Envelopes"). */
export type EnvelopeFigures = {
  readonly envelope: AccountEnvelope;
  /** The envelope's own name, for `other`; null for the envelopes Gousset ships. */
  readonly name: string | null;
  readonly measure: CapMeasure;
  /**
   * What counts against the cap, in minor units: the deposits or the balance; null when unknown
   * (an investment account kept by its balance that no transfer is paired to).
   */
  readonly countedMinor: number | null;
  /**
   * On an investment account kept by its balance (#397), the day its first transfer was booked when
   * its deposits may not all be known: it was opened before it, or its opening day is unknown. The
   * deposits are then counted since that day only, and the room left is at most `roomMinor`. Null
   * when every deposit is known.
   */
  readonly knownSince: string | null;
  readonly capMinor: number | null;
  /**
   * What may still be paid in under the cap, never below zero (at most this, with `knownSince`);
   * null with no cap, or unknown.
   */
  readonly roomMinor: number | null;
  readonly openedOn: string | null;
  readonly keyDate: string | null;
  /** Whether the key date is today or past. */
  readonly keyReached: boolean;
  /** How long until the key date; null with none, or once it is reached. */
  readonly untilKey: TimeLeft | null;
  /** How far from the opening to the key date `day` is, 0 to 1; null without both days. */
  readonly ageShare: number | null;
};

export type EnvelopeFacts = {
  readonly envelope: AccountEnvelope;
  readonly name: string | null;
  readonly kind: AccountKind;
  readonly capMinor: number | null;
  readonly keyDate: string | null;
  readonly openedOn: string | null;
  /** The deposits or the balance, as `capMeasureOf(kind)` says; null when unknown. */
  readonly countedMinor: number | null;
  /** The day the deposits are known since, when they may not all be; null when they all are. */
  readonly knownSince: string | null;
  /** Today. */
  readonly day: string;
};

function ageShareOf(openedOn: string | null, keyDate: string | null, day: string): number | null {
  if (openedOn === null || keyDate === null) {
    return null;
  }

  const span = daysBetween(openedOn, keyDate);

  if (span <= 0) {
    return 1;
  }

  return Math.min(Math.max(daysBetween(openedOn, day) / span, 0), 1);
}

/** An envelope's figures on `day`, from its account's values and what counts against its cap. */
export function envelopeFigures(facts: EnvelopeFacts): EnvelopeFigures {
  const { capMinor, keyDate, day, countedMinor } = facts;
  const keyReached = keyDate !== null && keyDate <= day;

  return {
    envelope: facts.envelope,
    name: facts.name,
    measure: capMeasureOf(facts.kind),
    countedMinor,
    knownSince: facts.knownSince,
    capMinor,
    roomMinor:
      capMinor === null || countedMinor === null ? null : Math.max(capMinor - countedMinor, 0),
    openedOn: facts.openedOn,
    keyDate,
    keyReached,
    untilKey: keyDate === null || keyReached ? null : timeLeft(day, keyDate),
    ageShare: ageShareOf(facts.openedOn, keyDate, day),
  };
}
