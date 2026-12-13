import { addDays } from "../balances";
import type { Look } from "../look";
import { addMonths } from "../values";
import { TOLERANCE_DAYS, detectSubscriptions, nextDay } from "./detection";
import type { Charge, Subscription } from "./detection";

// Purchases paid in instalments (#269; docs/data-model.md, v0.4): a series of monthly payments to
// one merchant that ends by itself after its last, told apart from the merchant's subscriptions,
// so that one series is no subscription while the merchant's others stay ones. Pure, as
// `./detection` is: the plans are taken out of each merchant's charges first, and the
// subscriptions detected from what is left.
//
// - A series the user marked (`instalment_plan`) is a plan of the count they gave, from its first
//   payment's expense; with its count unknown (#576), it takes each next instalment as it comes,
//   up to `MAX_INSTALMENTS`.
// - A series whose labels number it, `n/N`, one more each month with the same N, is proposed as a
//   plan of N, until the user confirms it. A date in a card's label (`03/12`) never numbers a
//   series: its second number changes from one month to the next; nor does a period, a month and
//   a year (`ECHEANCE 11/26`, `instalmentNumberOf`).
// - A subscription detected among the rest whose every label names a known credit intermediary is
//   proposed as a plan, its count unknown, until the user confirms it with its count.
// - A series the user said is no plan is never proposed as one.
//
// A plan ends after its last instalment, and is never stopped; the month counts each instalment as
// spent in its month, as any expense.

/**
 * The most instalments a plan may have: three years of monthly payments, as far back as detection
 * reads (`CHARGE_YEARS`), so that a plan's first payment, which holds the user's mark, is always read.
 */
export const MAX_INSTALMENTS = 36;

/**
 * The credit intermediaries Gousset knows, as a label's words name them: services that let a buyer
 * pay a shop in instalments. A closed list, in the code, with no setting; a label naming one of
 * them in every payment of a monthly series makes it a proposed instalment plan.
 */
export const KNOWN_CREDIT_INTERMEDIARIES = [
  "KLARNA",
  "ALMA",
  "SCALAPAY",
  "ONEY",
  "FLOA",
  "AFFIRM",
  "AFTERPAY",
  "CLEARPAY",
] as const;

const CREDIT = new Set<string>(KNOWN_CREDIT_INTERMEDIARIES);

/** The instalment a label numbers: the `n`th of `of`. */
export type InstalmentNumber = { readonly n: number; readonly of: number };

/**
 * The user's mark on a series (#269): a plan of that many instalments, or of a count they do not
 * know (#576), which takes each next instalment as it comes, up to `MAX_INSTALMENTS`, and is never
 * flagged as stopped.
 */
export type InstalmentMark = number | "unknown";

/** What a charge says of instalments: its label's number and intermediary, and the user's mark. */
export type ChargeInstalment = {
  readonly numbered: InstalmentNumber | null;
  /** Its label names a known credit intermediary (`KNOWN_CREDIT_INTERMEDIARIES`). */
  readonly viaCredit: boolean;
  /** The count the user gave, when its expense is the first of a plan they marked. */
  readonly marked: InstalmentMark | null;
  /** The user said the series its expense starts is no instalment plan. */
  readonly refused: boolean;
};

/** A charge with what it says of instalments; a charge without is none's. */
export type InstalmentCharge = Charge & { readonly instalment?: ChargeInstalment };

/** A purchase paid in monthly instalments, as it stands on the day detection looks from. */
export type InstalmentPlan = {
  readonly merchantId: string;
  readonly merchant: string;
  /** How the merchant is shown (#204), as its last charge says it. */
  readonly look: Look;
  readonly currency: string;
  /** Its payments, oldest first. */
  readonly charges: ReadonlyArray<Charge>;
  /** The newest instalment's amount. */
  readonly amountMinor: number;
  /** What its instalments paid so far (#576): the purchase's total once the last is paid. */
  readonly totalMinor: number;
  /** How many instalments pay it; null when only a credit intermediary says it is a plan. */
  readonly count: number | null;
  /** How many are paid: the newest one's number, for a plan its labels number. */
  readonly paid: number;
  /** The user marked it; else it is only proposed. */
  readonly confirmed: boolean;
  readonly firstOn: string;
  readonly lastOn: string;
  /** The next instalment's day; null once the last is paid. */
  readonly nextOn: string | null;
  /** The last instalment's day, paid or to come; null when its count is unknown. */
  readonly endsOn: string | null;
};

/** What recurs among a user's charges: subscriptions, and purchases paid in instalments. */
export type Recurring = {
  readonly subscriptions: ReadonlyArray<Subscription>;
  readonly instalments: ReadonlyArray<InstalmentPlan>;
  /** The charges whose expense holds the user's answer: a plan marked, or a series said no plan. */
  readonly answered: ReadonlySet<string>;
};

/** `n/N` written alone (never in a date such as `12/03/26`), the `n`th of 2 to 36 instalments. */
const NUMBERED = /(?<![\d/.])(\d{1,3}) ?\/ ?(\d{1,3})(?![\d/.])/g;

/** A month and a year, `MM/YY` from `01/20` on: a period a bill covers, no instalment. */
const PERIOD = /^(0[1-9]|1[0-2])\/([2-9]\d)$/;

/**
 * The instalment a label numbers, `n/N` with `1 ≤ n ≤ N` and `2 ≤ N ≤ 36`; the last such in the
 * label when it has several; null for none. A month and a year written `MM/YY`, from `01/20` on
 * (`ECHEANCE 11/26`), is a period, no instalment: a false plan is worse than a missed one.
 */
export function instalmentNumberOf(label: string): InstalmentNumber | null {
  let found: InstalmentNumber | null = null;

  for (const match of label.matchAll(NUMBERED)) {
    const n = Number(match[1]);
    const of = Number(match[2]);
    const period = PERIOD.test(`${match[1] ?? ""}/${match[2] ?? ""}`);

    if (!period && n >= 1 && n <= of && of >= 2 && of <= MAX_INSTALMENTS) {
      found = { n, of };
    }
  }

  return found;
}

/** Whether one of a text's words is a known credit intermediary's name. */
export function namesCreditIntermediary(text: string): boolean {
  const words = text.toUpperCase().split(/[^A-Z0-9]+/);

  return words.some((word) => CREDIT.has(word));
}

const DAY_MS = 86_400_000;

/** The day as a count of days. */
function dayNumber(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
}

/** The same day `count` months after `day`, clamped to that month's last day. */
function monthsAfter(day: string, count: number): string {
  const month = addMonths(day.slice(0, 7), count);
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const date = day.slice(8);

  return date > last.slice(8) ? last : `${month}-${date}`;
}

/** The same price: within 2 % of the earlier amount, as a subscription's price is. */
function sameAmount(earlierMinor: number, laterMinor: number): boolean {
  return Math.abs(laterMinor - earlierMinor) * 50 <= earlierMinor;
}

/** The charge of a plan found so far, and the rule its next one keeps. */
type Step = {
  readonly charge: InstalmentCharge;
  readonly accepts: (next: InstalmentCharge, previous: InstalmentCharge) => boolean;
};

/**
 * The index of the unused charge of `sorted` paid a month after `step`'s (within the monthly
 * tolerance) that its rule accepts: the closest to the day, then in amount; null for none.
 */
function nextIndex(
  sorted: ReadonlyArray<InstalmentCharge>,
  used: ReadonlySet<number>,
  step: Step,
): number | null {
  const due = dayNumber(nextDay(step.charge.day, "monthly"));
  let best: number | null = null;
  let bestDrift = 0;
  let bestAmount = 0;

  for (const [index, candidate] of sorted.entries()) {
    const drift = Math.abs(dayNumber(candidate.day) - due);
    const amount = Math.abs(candidate.amountMinor - step.charge.amountMinor);

    if (
      used.has(index) ||
      drift > TOLERANCE_DAYS.monthly ||
      !step.accepts(candidate, step.charge)
    ) {
      continue;
    }

    if (best === null || drift < bestDrift || (drift === bestDrift && amount < bestAmount)) {
      best = index;
      bestDrift = drift;
      bestAmount = amount;
    }
  }

  return best;
}

/** A plan's next instalment carries the next number of the same count. */
function numberedAfter(next: InstalmentCharge, previous: InstalmentCharge): boolean {
  const before = previous.instalment?.numbered ?? null;
  const after = next.instalment?.numbered ?? null;

  return before !== null && after !== null && after.of === before.of && after.n === before.n + 1;
}

/** The indexes of a plan from `start`, each a month after the one before, `limit` at most. */
function chainFrom(
  sorted: ReadonlyArray<InstalmentCharge>,
  used: ReadonlySet<number>,
  start: number,
  limit: number,
): Array<number> {
  const first = sorted[start];

  if (first === undefined) {
    return [];
  }

  // A numbered series follows its numbers, so that two purchases of one price paid side by side
  // stay two plans; an unnumbered one follows its price.
  const accepts =
    (first.instalment?.numbered ?? null) === null
      ? (next: InstalmentCharge) => sameAmount(first.amountMinor, next.amountMinor)
      : numberedAfter;

  const taken = new Set(used);
  const chain = [start];
  let charge = first;

  taken.add(start);

  while (chain.length < limit) {
    const next = nextIndex(sorted, taken, { charge, accepts });
    const found = next === null ? undefined : sorted[next];

    if (next === null || found === undefined) {
      break;
    }

    chain.push(next);
    taken.add(next);
    charge = found;
  }

  return chain;
}

/** A plan found in a group, before it is made an `InstalmentPlan`. */
type Draft = {
  readonly charges: ReadonlyArray<Charge>;
  readonly count: number | null;
  readonly paid: number;
  readonly confirmed: boolean;
};

/** The plan a draft makes, as it stands after its newest payment. */
function planOf(draft: Draft): InstalmentPlan | null {
  const { charges, count, paid, confirmed } = draft;
  const first = charges[0];
  const last = charges.at(-1);

  if (first === undefined || last === undefined) {
    return null;
  }

  // A count unknown that reached the most a plan holds takes no more (#576).
  const left = count === null ? (paid >= MAX_INSTALMENTS ? 0 : null) : Math.max(count - paid, 0);

  return {
    merchantId: last.merchantId,
    merchant: last.merchant,
    look: last.look,
    currency: last.currency,
    charges,
    amountMinor: last.amountMinor,
    totalMinor: charges.reduce((sum, charge) => sum + charge.amountMinor, 0),
    count,
    paid,
    confirmed,
    firstOn: first.day,
    lastOn: last.day,
    nextOn: left === 0 ? null : monthsAfter(last.day, 1),
    endsOn: left === null ? null : monthsAfter(last.day, left),
  };
}

/** What `plansOfGroup` finds: the plans drafted, and the charges left. */
type GroupPlans = {
  readonly drafts: ReadonlyArray<Draft>;
  readonly rest: ReadonlyArray<InstalmentCharge>;
};

/** The plans of one merchant in one currency, and the charges left for its subscriptions. */
function plansOfGroup(group: ReadonlyArray<InstalmentCharge>): GroupPlans {
  const sorted = group.toSorted((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
  const used = new Set<number>();
  // Taken by a plan, or by a series the user said is none: no other plan takes them.
  const blocked = new Set<number>();
  const drafts: Array<Draft> = [];

  const take = (chain: ReadonlyArray<number>) => {
    for (const index of chain) {
      used.add(index);
      blocked.add(index);
    }

    return chain.flatMap((index) => {
      const charge = sorted[index];

      return charge === undefined ? [] : [charge];
    });
  };

  // The user's marks first: their word is the plan.
  for (const [index, charge] of sorted.entries()) {
    const mark = charge.instalment?.marked ?? null;

    if (mark !== null && !blocked.has(index)) {
      // A count unknown takes each next instalment of the series (#576), up to the most a count
      // may be: past it, its first would leave the three years detection reads, and the mark with it.
      const count = mark === "unknown" ? null : mark;
      const chain = chainFrom(sorted, blocked, index, count ?? MAX_INSTALMENTS);
      const newest = sorted[chain.at(-1) ?? -1]?.instalment?.numbered ?? null;
      const charges = take(chain);

      // Its labels may number it from an instalment past the first (an import that starts late).
      const paid = Math.max(charges.length, newest?.n ?? 0);

      drafts.push({ charges, count, paid, confirmed: true });
    }
  }

  // Then the series the labels number, two payments at least, but those the user said are none.
  for (const [index, charge] of sorted.entries()) {
    const numbered = charge.instalment?.numbered ?? null;

    if (numbered === null || blocked.has(index)) {
      continue;
    }

    const chain = chainFrom(sorted, blocked, index, numbered.of);
    const newest = sorted[chain.at(-1) ?? -1]?.instalment?.numbered ?? numbered;

    if (charge.instalment?.refused === true) {
      for (const each of chain) {
        blocked.add(each);
      }
    } else if (chain.length >= 2) {
      drafts.push({
        charges: take(chain),
        count: numbered.of,
        paid: newest.n,
        confirmed: false,
      });
    }
  }

  return { drafts, rest: sorted.filter((_, index) => !used.has(index)) };
}

/** By merchant name, then the first payment's day, then what tells two plans apart. */
function byPlan(a: InstalmentPlan, b: InstalmentPlan): number {
  return (
    a.merchant.localeCompare(b.merchant) ||
    a.firstOn.localeCompare(b.firstOn) ||
    a.merchantId.localeCompare(b.merchantId) ||
    a.currency.localeCompare(b.currency) ||
    (a.charges[0]?.id ?? "").localeCompare(b.charges[0]?.id ?? "")
  );
}

/**
 * The subscriptions and the instalment plans among `charges`, up to `asOf`: in each merchant's
 * charges of one currency, the plans the user marked, then those the labels number, are taken out;
 * the subscriptions are detected from the rest (`detectSubscriptions`), and one whose every label
 * names a known credit intermediary is proposed as a plan instead. A series the user said is no plan
 * (its first charge `refused`) is never proposed as one. The same output whatever the order of
 * `charges`.
 */
export function recurringOf(charges: ReadonlyArray<InstalmentCharge>, asOf: string): Recurring {
  const groups = new Map<string, Array<InstalmentCharge>>();
  const byId = new Map<string, InstalmentCharge>();

  for (const charge of charges) {
    const key = JSON.stringify([charge.merchantId, charge.currency]);
    const group = groups.get(key);

    byId.set(charge.id, charge);

    if (group === undefined) {
      groups.set(key, [charge]);
    } else {
      group.push(charge);
    }
  }

  const drafts: Array<Draft> = [];
  const rest: Array<InstalmentCharge> = [];

  for (const group of groups.values()) {
    const found = plansOfGroup(group);

    drafts.push(...found.drafts);
    rest.push(...found.rest);
  }

  const subscriptions: Array<Subscription> = [];

  for (const subscription of detectSubscriptions(rest, asOf)) {
    const first = byId.get(subscription.charges[0]?.id ?? "");

    const viaCredit = subscription.charges.every(
      (charge) => byId.get(charge.id)?.instalment?.viaCredit === true,
    );

    if (viaCredit && first?.instalment?.refused !== true) {
      drafts.push({
        charges: subscription.charges,
        count: null,
        paid: subscription.charges.length,
        confirmed: false,
      });
    } else {
      subscriptions.push(subscription);
    }
  }

  const instalments = drafts.flatMap((draft) => {
    const plan = planOf(draft);

    return plan === null ? [] : [plan];
  });

  const answers = charges.flatMap((charge) =>
    (charge.instalment?.marked ?? null) !== null || charge.instalment?.refused === true
      ? [charge.id]
      : [],
  );

  return { subscriptions, instalments: instalments.sort(byPlan), answered: new Set(answers) };
}

/**
 * The plans a month shows: those paid from before its end that still run in it (their last
 * instalment on or after its first day), and those of unknown count paid in it or the month before.
 */
export function instalmentsOfMonth(
  plans: ReadonlyArray<InstalmentPlan>,
  month: string,
): ReadonlyArray<InstalmentPlan> {
  const first = `${month}-01`;
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const since = `${addMonths(month, -1)}-01`;

  return plans.filter(
    (plan) =>
      plan.firstOn <= last && (plan.endsOn === null ? plan.lastOn >= since : plan.endsOn >= first),
  );
}

/** A series of payments: a subscription's or a plan's. */
type Series = { readonly merchantId: string; readonly charges: ReadonlyArray<Charge> };

/** A series found by one of its payments: its first charge, and its plan when it is one. */
export type SeriesFound = { readonly first: Charge; readonly plan: InstalmentPlan | null };

/**
 * The series of `merchantId` with a payment on `day`, a plan or a subscription, by its first
 * charge; null for none. What the user marks as a plan, says is none, or takes back.
 */
export function seriesPaidOn(
  recurring: Recurring,
  merchantId: string,
  day: string,
): SeriesFound | null {
  const holds = (series: Series) =>
    series.merchantId === merchantId && series.charges.some((charge) => charge.day === day);

  const plan = recurring.instalments.find(holds);
  const subscription = recurring.subscriptions.find(holds);
  const first = (plan ?? subscription)?.charges[0];

  return first === undefined ? null : { first, plan: plan ?? null };
}
