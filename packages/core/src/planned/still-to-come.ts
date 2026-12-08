import type { EntryKind } from "../category-store";
import type { MonthFlag, Money } from "../month";
import type { CalendarItem } from "../subscriptions/detection";
import type { AccountToCome, MonthOccurrence, PlannedInMonth } from "./month";

// What is still to come in today's month (#508, the Overview's decision 7): one list by day of
// the planned payments, the loans' instalments and the subscriptions detected, not planned, each
// saying what it will be (spent, set aside, or both for an instalment: its capital is set aside,
// #286), and the sums that are the only "to come" figures of the review. Beside each row, the
// month's flag about it (#515): what did not come, late or stopped, listed apart and in no sum;
// what was paid, of another amount or at a risen price. Computed on read from what the month
// already reads.

/** A payment still to come in the month. */
export type ComingPayment = {
  readonly id: string;
  /** A planned payment, a loan's instalment, or a subscription detected and not planned. */
  readonly source: "planned" | "loan" | "detected";
  /** The planned payment's name, the loan's, or the detected merchant's. */
  readonly name: string;
  readonly dueOn: string;
  readonly kind: EntryKind;
  /** The account it is paid from or into; null for an instalment or a detected subscription. */
  readonly account: string | null;
  /** The whole amount, positive, in its own currency. */
  readonly amount: Money;
  /** Of it, what will be spent: an expense less what it sets aside; nothing for an income. */
  readonly spent: Money;
  /** Of it, what will be set aside: a loan's instalment's capital. */
  readonly setAside: Money;
};

/** A payment that did not come: a late planned one or instalment, a stopped subscription. */
export type MissedPayment = ComingPayment & {
  readonly warning: Extract<MonthFlag, { readonly kind: "late" | "stopped" }>;
};

/** A payment made in the month, with what the review says of it, if anything. */
export type PaidPayment = {
  readonly id: string;
  readonly name: string;
  readonly day: string;
  readonly warning: Extract<MonthFlag, { readonly kind: "changed" | "price-rise" }> | null;
};

/** The month's payments still to come, their sums, what was paid, each account's end of month. */
export type StillToCome = {
  readonly month: string;
  /** By due day, then name; empty for a past month, whose end is no expectation. */
  readonly payments: ReadonlyArray<ComingPayment>;
  /** In the user's currency; another currency's payments are listed, never summed. */
  readonly toSpend: Money;
  readonly toSetAside: Money;
  readonly toReceive: Money;
  /**
   * What is left once the planned is paid: the month's left, plus what is to receive, less what is
   * to spend and to set aside; null for a past month.
   */
  readonly afterPlanned: Money | null;
  /** What was paid in the month, by day: the planned payments, the instalments, the detected. */
  readonly paid: ReadonlyArray<PaidPayment>;
  /** What the month flags as not come, by due day, then name; a month over keeps its own. */
  readonly missed: ReadonlyArray<MissedPayment>;
  /** Each account's expected end of month, as planned payments read it (today's month only). */
  readonly accounts: ReadonlyArray<AccountToCome>;
};

const zero = (currency: string): Money => ({ minor: 0, currency });

const byDay =
  <Row extends { readonly name: string }>(day: (row: Row) => string) =>
  (a: Row, b: Row) =>
    day(a).localeCompare(day(b)) || a.name.localeCompare(b.name);

function plannedPayment(each: MonthOccurrence): ComingPayment {
  const income = each.kind === "income";

  return {
    id: each.id,
    source: each.source,
    name: each.name,
    dueOn: each.dueOn,
    kind: each.kind,
    account: each.account?.name ?? null,
    amount: each.amount,
    spent: income
      ? zero(each.amount.currency)
      : { ...each.amount, minor: each.amount.minor - each.setAside.minor },
    setAside: income ? zero(each.amount.currency) : each.setAside,
  };
}

/** A stopped subscription as the payment that did not come: of what it last cost. */
function stoppedPayment(flag: Extract<MonthFlag, { readonly kind: "stopped" }>): ComingPayment {
  return {
    id: `stopped:${flag.subscriptionId}`,
    source: "detected",
    name: flag.merchant,
    dueOn: flag.expectedOn,
    kind: "expense",
    account: null,
    amount: flag.last,
    spent: flag.last,
    setAside: zero(flag.last.currency),
  };
}

/** The month's `flags` that are about a payment that did not come, each as its row. */
function missedOf(
  planned: PlannedInMonth,
  flags: ReadonlyArray<MonthFlag>,
): ReadonlyArray<MissedPayment> {
  const occurrences = new Map(planned.occurrences.map((each) => [each.id, each]));

  return flags
    .flatMap((flag): ReadonlyArray<MissedPayment> => {
      if (flag.kind === "stopped") {
        return [{ ...stoppedPayment(flag), warning: flag }];
      }

      const late = flag.kind === "late" ? occurrences.get(flag.occurrenceId) : undefined;

      return flag.kind === "late" && late !== undefined
        ? [{ ...plannedPayment(late), warning: flag }]
        : [];
    })
    .toSorted(byDay((each) => each.dueOn));
}

/**
 * What is still to come in `planned`'s month, in `currency`: its occurrences to come, and the
 * subscriptions `recurring` expects in it (the month's detected payments; detected, never planned:
 * a subscription made planned is read as planned alone); `left`, the month's, makes what is left
 * after them. `flags`, the month's, are put beside the rows they are about.
 */
export function stillToComeOf(
  planned: PlannedInMonth,
  recurring: ReadonlyArray<CalendarItem>,
  flags: ReadonlyArray<MonthFlag>,
  left: Money,
  currency: string,
): StillToCome {
  const { month } = planned;
  const inMonth = (day: string) => day.startsWith(`${month}-`);
  const current = planned.today.startsWith(`${month}-`);

  const coming = current
    ? [
        ...planned.occurrences
          .filter((each) => each.state === "to_come" && inMonth(each.dueOn))
          .map(plannedPayment),
        ...recurring.flatMap((item): ReadonlyArray<ComingPayment> =>
          item.kind === "due" && inMonth(item.day)
            ? [
                {
                  id: item.id,
                  source: "detected",
                  name: item.name,
                  dueOn: item.day,
                  kind: "expense",
                  account: null,
                  amount: item.amount,
                  spent: item.amount,
                  setAside: zero(item.amount.currency),
                },
              ]
            : [],
        ),
      ].toSorted(byDay((each) => each.dueOn))
    : [];

  // What a benefit account receives or pays is restricted money, neither received nor spent
  // (decision 4, and the maintainer's of 2026-12-08): listed, in no sum.
  const onBenefit = new Set(
    planned.occurrences.flatMap((each) => (each.account?.kind === "benefit" ? [each.id] : [])),
  );

  const sum = (part: (each: ComingPayment) => number) =>
    coming.reduce(
      (total, each) =>
        each.amount.currency === currency && !onBenefit.has(each.id) ? total + part(each) : total,
      0,
    );

  const toSpend = sum((each) => each.spent.minor);
  const toSetAside = sum((each) => each.setAside.minor);
  const toReceive = sum((each) => (each.kind === "income" ? each.amount.minor : 0));

  const changed = new Map(
    flags.flatMap((flag) => (flag.kind === "changed" ? [[flag.occurrenceId, flag] as const] : [])),
  );

  const risen = new Map(
    flags.flatMap((flag) =>
      flag.kind === "price-rise" ? [[flag.subscriptionId, flag] as const] : [],
    ),
  );

  const paid = [
    ...planned.occurrences.flatMap((each): ReadonlyArray<PaidPayment> =>
      (each.state === "paid" || each.state === "changed") && inMonth(each.dueOn)
        ? [
            {
              id: each.id,
              name: each.name,
              day: each.paidBy?.bookedOn ?? each.dueOn,
              warning: changed.get(each.id) ?? null,
            },
          ]
        : [],
    ),
    ...recurring.flatMap((item): ReadonlyArray<PaidPayment> =>
      item.kind === "paid" && inMonth(item.day)
        ? [
            {
              id: item.id,
              name: item.name,
              day: item.day,
              // The rise is its last charge's, the one marked so.
              warning: item.priceRise === null ? null : (risen.get(item.subscriptionId) ?? null),
            },
          ]
        : [],
    ),
  ].toSorted(byDay((each) => each.day));

  return {
    month,
    payments: coming,
    toSpend: { minor: toSpend, currency },
    toSetAside: { minor: toSetAside, currency },
    toReceive: { minor: toReceive, currency },
    afterPlanned: current
      ? { minor: left.minor + toReceive - toSpend - toSetAside, currency }
      : null,
    paid,
    missed: missedOf(planned, flags),
    accounts: planned.toCome.accounts,
  };
}
