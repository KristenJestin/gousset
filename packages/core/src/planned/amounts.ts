import type { Tolerance } from "./declaration";

// A planned payment's amounts over time (#449; docs/data-model.md, "v0.7: Planned payments"): a
// price that changes from a day keeps the old one for the occurrences before it, so that their
// matches, their states and the review's flags stay what they were. Pure: `./planned.ts` and
// `./paying.ts` read and write the rows of `planned_payment_amount`.

/** What an occurrence expects: its amount and its tolerance. */
export type AmountTerms = {
  /** More than 0, in minor units of the account's currency. */
  readonly amountMinor: number;
  readonly tolerance: Tolerance;
};

/** An earlier amount: the occurrences whose own day is before `replacedOn` expect it. */
export type EarlierAmount = AmountTerms & { readonly replacedOn: string };

/**
 * A planned payment's amounts: the latest, which `planned_payment` holds, and the earlier ones, by
 * `replacedOn` ascending. An occurrence expects the first earlier one replaced after its own day,
 * else the latest.
 */
export type AmountHistory = {
  readonly current: AmountTerms;
  readonly earlier: ReadonlyArray<EarlierAmount>;
};

/** An amount with the day it took effect, as a payment's page and `show` list them. */
export type AmountPeriod = AmountTerms & { readonly from: string };

/** What the occurrence whose own day is `occursOn` expects. */
export function termsOn(history: AmountHistory, occursOn: string): AmountTerms {
  const earlier = history.earlier.find((each) => occursOn < each.replacedOn);

  return earlier === undefined
    ? history.current
    : { amountMinor: earlier.amountMinor, tolerance: earlier.tolerance };
}

const sameTolerance = (a: Tolerance, b: Tolerance) => {
  switch (a.kind) {
    case "exact": {
      return b.kind === "exact";
    }

    case "percent": {
      return b.kind === "percent" && b.percent === a.percent;
    }

    case "amount": {
      return b.kind === "amount" && b.minor === a.minor;
    }
  }
};

const sameTerms = (a: AmountTerms, b: AmountTerms) =>
  a.amountMinor === b.amountMinor && sameTolerance(a.tolerance, b.tolerance);

/**
 * The amounts once `terms` hold from `from` on: the occurrences before it keep what they expected,
 * those from it on expect `terms`, whatever later change there was. Without a day, the latest
 * amount alone is corrected (the earlier ones stay); a day on or before the start changes every
 * occurrence. Two neighbours of the same terms are one, so that a second change on the same day
 * replaces the first, and the same amount from a day changes nothing.
 */
export function changedFrom(
  history: AmountHistory,
  terms: AmountTerms,
  from: string | null,
  startsOn: string,
): AmountHistory {
  const kept =
    from === null ? history.earlier : history.earlier.filter((each) => each.replacedOn <= from);

  const cut =
    from === null || from <= startsOn || kept.some((each) => each.replacedOn === from)
      ? []
      : [{ replacedOn: from, ...termsOn(history, from) }];

  const earlier = [...kept, ...cut].filter((each) => each.replacedOn > startsOn);

  // An earlier amount the same as the one after it is that one, reaching further back.
  const merged = earlier.filter((each, index) => !sameTerms(each, earlier[index + 1] ?? terms));

  return {
    current: terms,
    earlier: merged.map((each) => ({
      replacedOn: each.replacedOn,
      amountMinor: each.amountMinor,
      tolerance: each.tolerance,
    })),
  };
}

/**
 * Whether `terms` from `from` would leave every amount as it is, so that the day would be silently
 * ignored. Not so on the day the latest amount took effect: that is a change sent again.
 */
export function ignoredFrom(
  history: AmountHistory,
  terms: AmountTerms,
  from: string,
  startsOn: string,
): boolean {
  const before = periodsOf(history, startsOn);
  const after = periodsOf(changedFrom(history, terms, from, startsOn), startsOn);

  const same =
    before.length === after.length &&
    after.every((each, index) => {
      const held = before[index];

      return held !== undefined && held.from === each.from && sameTerms(held, each);
    });

  return same && before.at(-1)?.from !== from;
}

/**
 * Each amount with the day it took effect, the first from `startsOn`: an amount replaced on or
 * before the start covers no occurrence and is left out.
 */
export function periodsOf(
  history: AmountHistory,
  startsOn: string,
): readonly [AmountPeriod, ...ReadonlyArray<AmountPeriod>] {
  const earlier = history.earlier.filter((each) => each.replacedOn > startsOn);

  const fromOf = (index: number) =>
    index === 0 ? startsOn : (earlier[index - 1]?.replacedOn ?? startsOn);

  const before = earlier.map((each, index) => ({
    from: fromOf(index),
    amountMinor: each.amountMinor,
    tolerance: each.tolerance,
  }));

  const latest = {
    from: fromOf(earlier.length),
    amountMinor: history.current.amountMinor,
    tolerance: history.current.tolerance,
  };

  const [first, ...rest] = before;

  return first === undefined ? [latest] : [first, ...rest, latest];
}

/** The amount the occurrence whose own day is `occursOn` expects, among `periods` (`periodsOf`). */
export function periodOn<Period extends { readonly from: string }>(
  periods: readonly [Period, ...ReadonlyArray<Period>],
  occursOn: string,
): Period {
  return periods.findLast((each) => each.from <= occursOn) ?? periods[0];
}
