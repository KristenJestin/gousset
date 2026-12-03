import { addDays } from "../balances";
import type { EntryKind } from "../category-store";
import type { Tolerance } from "./declaration";
import { WINDOW_DAYS } from "./occurrences";
import type { Rhythm } from "./occurrences";

// Which line paid which occurrence of a planned payment (#279; docs/data-model.md, "v0.7: Planned
// payments"). Pure: `./planned.ts` reads the occurrences still unpaid and the lines that may pay
// one, and writes what this decides.

/** An occurrence no line paid yet, with what its planned payment expects. */
export type ExpectedOccurrence = {
  readonly paymentId: string;
  readonly occursOn: string;
  readonly dueOn: string;
  readonly rhythm: Rhythm;
  readonly accountId: string;
  readonly kind: EntryKind;
  /** More than 0, in minor units of the account's currency. */
  readonly amountMinor: number;
  readonly tolerance: Tolerance;
  /** Who is paid or pays; null for none set. */
  readonly merchantId: string | null;
  /** A text the line's label contains, read when no merchant is set. */
  readonly labelPattern: string | null;
};

/** A line that may pay an occurrence: one expense or one income of its own, counted. */
export type MatchingLine = {
  readonly id: string;
  readonly accountId: string;
  readonly bookedOn: string;
  /** Negative: money leaving its account. */
  readonly amountMinor: number;
  /** Who the line paid or was paid by, as the lines read it; null for none known. */
  readonly merchantId: string | null;
  readonly label: string;
};

/** A line found to pay an occurrence, named by its planned payment and its own day. */
export type OccurrenceMatch = {
  readonly paymentId: string;
  readonly occursOn: string;
  readonly lineId: string;
};

/** Whether `value` is the planned amount, within the tolerance; both positive, in minor units. */
export function withinTolerance(planned: number, tolerance: Tolerance, value: number): boolean {
  const gap = Math.abs(value - planned);

  switch (tolerance.kind) {
    case "exact": {
      return gap === 0;
    }

    case "percent": {
      return gap * 100 <= planned * tolerance.percent;
    }

    case "amount": {
      return gap <= tolerance.minor;
    }
  }
}

/** A text compared without case or accents. */
const folded = (text: string) =>
  text
    .normalize("NFD")
    .replaceAll(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** What a line brings to its planned payment's kind: positive, or none when it goes the other way. */
export function valueFor(kind: EntryKind, amountMinor: number): number | null {
  const value = kind === "expense" ? -amountMinor : amountMinor;

  return value > 0 ? value : null;
}

/**
 * Whether the user may link the line to a payment, whatever its amount or day: on the payment's
 * account and going its kind's way. A link that no longer fits is dropped by an edit.
 */
export function mayBeLinked(
  line: { readonly accountId: string; readonly amountMinor: number },
  payment: { readonly accountId: string; readonly kind: EntryKind },
): boolean {
  return line.accountId === payment.accountId && valueFor(payment.kind, line.amountMinor) !== null;
}

/** The days between two days, whatever their order. */
function daysApart(first: string, second: string): number {
  return (
    Math.abs(Date.parse(`${first}T00:00:00Z`) - Date.parse(`${second}T00:00:00Z`)) / 86_400_000
  );
}

/**
 * Whether the line may pay the occurrence: on its account, going its kind's way, of its amount
 * within the tolerance, booked within its window, and its merchant's line (or, with no merchant
 * set, a label that holds its pattern, when it has one).
 */
export function mayPay(line: MatchingLine, occurrence: ExpectedOccurrence): boolean {
  const value = valueFor(occurrence.kind, line.amountMinor);
  const window = WINDOW_DAYS[occurrence.rhythm];

  if (
    value === null ||
    line.accountId !== occurrence.accountId ||
    !withinTolerance(occurrence.amountMinor, occurrence.tolerance, value) ||
    line.bookedOn < addDays(occurrence.dueOn, -window) ||
    line.bookedOn > addDays(occurrence.dueOn, window)
  ) {
    return false;
  }

  if (occurrence.merchantId !== null) {
    return line.merchantId === occurrence.merchantId;
  }

  return (
    occurrence.labelPattern === null || folded(line.label).includes(folded(occurrence.labelPattern))
  );
}

type Candidate = {
  readonly occurrence: ExpectedOccurrence;
  readonly occurrenceKey: string;
  readonly line: MatchingLine;
  /** Days from the due day, then the gap from the planned amount: the smaller the nearer. */
  readonly days: number;
  readonly gap: number;
};

const keyOf = (occurrence: { readonly paymentId: string; readonly occursOn: string }) =>
  `${occurrence.paymentId}:${occurrence.occursOn}`;

/** Whether `a` is nearer than `b`: fewer days, then a smaller gap. -1, 0 or 1. */
const nearer = (a: Candidate, b: Candidate) =>
  a.days === b.days ? Math.sign(a.gap - b.gap) : Math.sign(a.days - b.days);

/** The candidate nearest of each group, by `groupOf`, when it is nearest alone. */
function nearestAlone(
  candidates: ReadonlyArray<Candidate>,
  groupOf: (candidate: Candidate) => string,
): ReadonlyMap<string, Candidate> {
  const best = new Map<string, { readonly candidate: Candidate; readonly tied: boolean }>();

  for (const candidate of candidates) {
    const group = groupOf(candidate);
    const known = best.get(group);
    const order = known === undefined ? -1 : nearer(candidate, known.candidate);

    if (known === undefined || order < 0) {
      best.set(group, { candidate, tied: false });
    } else if (order === 0) {
      best.set(group, { candidate: known.candidate, tied: true });
    }
  }

  return new Map(
    [...best].flatMap(([group, found]) => (found.tied ? [] : [[group, found.candidate] as const])),
  );
}

/**
 * The lines that paid the occurrences. A line pays one occurrence at most, an occurrence is paid by
 * one line at most; an occurrence and a line are matched when each is the other's nearest (by day,
 * then by amount), alone: two lines as near to one occurrence, or one line as near to two, are
 * matched by no guess, and left for the user to link. A pair the user unlinked (`refused`, keyed
 * `<payment id>:<line id>`) is never matched again. Each match found frees the others to look again.
 * In the occurrences' order.
 */
export function matchOccurrences(
  occurrences: ReadonlyArray<ExpectedOccurrence>,
  lines: ReadonlyArray<MatchingLine>,
  refused: ReadonlySet<string>,
): ReadonlyArray<OccurrenceMatch> {
  let candidates: ReadonlyArray<Candidate> = occurrences.flatMap((occurrence) =>
    lines.flatMap((line): ReadonlyArray<Candidate> => {
      const value = valueFor(occurrence.kind, line.amountMinor);

      return value === null ||
        refused.has(`${occurrence.paymentId}:${line.id}`) ||
        !mayPay(line, occurrence)
        ? []
        : [
            {
              occurrence,
              occurrenceKey: keyOf(occurrence),
              line,
              days: daysApart(line.bookedOn, occurrence.dueOn),
              gap: Math.abs(value - occurrence.amountMinor),
            },
          ];
    }),
  );

  const found = new Map<string, string>();

  for (;;) {
    const byOccurrence = nearestAlone(candidates, (candidate) => candidate.occurrenceKey);
    const byLine = nearestAlone(candidates, (candidate) => candidate.line.id);

    const mutual = [...byOccurrence.values()].filter(
      (candidate) => byLine.get(candidate.line.id) === candidate,
    );

    if (mutual.length === 0) {
      break;
    }

    for (const candidate of mutual) {
      found.set(candidate.occurrenceKey, candidate.line.id);
    }

    const taken = new Set(found.values());

    candidates = candidates.filter(
      (candidate) => !found.has(candidate.occurrenceKey) && !taken.has(candidate.line.id),
    );
  }

  return occurrences.flatMap((occurrence): ReadonlyArray<OccurrenceMatch> => {
    const lineId = found.get(keyOf(occurrence));

    return lineId === undefined
      ? []
      : [{ paymentId: occurrence.paymentId, occursOn: occurrence.occursOn, lineId }];
  });
}

/**
 * The category a matched line's entry takes: the planned payment's, as a rule's, but only over a
 * classification by default. The user's own and a rule's (placed before, #272) stay. Null: none.
 */
export function categoryOfMatch(
  classifiedBy: "default" | "rule" | "user",
  categoryId: string | null,
): string | null {
  return classifiedBy === "default" ? categoryId : null;
}
