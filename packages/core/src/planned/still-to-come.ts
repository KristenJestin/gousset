import type { EntryKind } from "../category-store";
import type { Money } from "../month";
import type { SubscriptionCalendar } from "../subscriptions/subscriptions";
import type { AccountToCome, MonthOccurrence, PlannedInMonth } from "./month";

// What is still to come in today's month (#508, the Overview's decision 7): one list by day of
// the planned payments, the loans' instalments and the subscriptions detected, not planned, each
// saying what it will be (spent, set aside, or both for an instalment: its capital is set aside,
// #286), and the sums that are the only "to come" figures of the review. Computed on read from
// what the month already reads.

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
  readonly paid: ReadonlyArray<{ readonly name: string; readonly day: string }>;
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

/**
 * What is still to come in `planned`'s month, in `currency`: its occurrences to come, and the
 * subscriptions `calendar` expects in it (detected, never planned: a subscription made planned is
 * read as planned alone); `left`, the month's, makes what is left after them.
 */
export function stillToComeOf(
  planned: PlannedInMonth,
  calendar: SubscriptionCalendar,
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
        ...calendar.items.flatMap((item): ReadonlyArray<ComingPayment> =>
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

  const paid = [
    ...planned.occurrences.flatMap((each) =>
      (each.state === "paid" || each.state === "changed") && inMonth(each.dueOn)
        ? [{ name: each.name, day: each.paidBy?.bookedOn ?? each.dueOn }]
        : [],
    ),
    ...calendar.items.flatMap((item) =>
      item.kind === "paid" && inMonth(item.day) ? [{ name: item.name, day: item.day }] : [],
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
    accounts: planned.toCome.accounts,
  };
}
