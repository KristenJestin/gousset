import { account, entryPart, instalmentPlan, statementLine } from "@gousset/db/schema/ledger";
import { UserData } from "@gousset/db/user-data";
import type { QueryFailed } from "@gousset/db/user-data";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { Context, Effect, Layer } from "effect";

import { AccountStore } from "../account-store";
import { receiptsOfLinesIn } from "../attachments/attachments";
import type { Receipt } from "../attachments/attachments";
import type { AccountRecord } from "../account-store";
import { creditsLeft, expiringOf } from "../credits";
import type { CountedLine } from "../credits";
import {
  FutureMonthRefused,
  InstalmentSeriesNotFound,
  SubscriptionSeriesNotFound,
} from "../errors";
import type { Money } from "../month";
import type { PlannedDeclaration } from "../planned/declaration";
import { plannedOfSeries } from "../planned/from-subscription";
import { createPlannedPayment } from "../planned/planned";
import { today } from "../today";
import { addMonths } from "../values";
import { chargesIn, meetsAMarkedSeriesIn } from "./charges";
import { calendarDays, subscriptionsOfMonth } from "./detection";
import type { CalendarItem, Subscription } from "./detection";
import { instalmentsOfMonth, recurringOf, seriesPaidOn } from "./instalments";
import type { InstalmentCharge, InstalmentMark, InstalmentPlan, Recurring } from "./instalments";

// The subscriptions (#34; docs/data-model.md, v0.4): detected on read from the user's expenses,
// never stored. A detection depends on today (a payment that did not come) and on every edit of the
// user's (a split, a link, a merge, a moved cleaned label, a rule): a stored table would go stale.
// The user's answers are the one thing kept: on the merchant (`subscription_dismissed`), whose
// charges are then never read (`./charges`), and a series marked as an instalment plan
// (`instalment_plan`, #269), by its first payment's expense.

/** How far back the charges are read: three years before the day detection looks from. */
export const CHARGE_YEARS = 3;

/** What a purchase paid in instalments keeps on its lines (#576): their notes and receipts. */
export type PurchaseFacts = {
  /** Each line's note, by its id: those with none are left out. */
  readonly notes: ReadonlyMap<string, string>;
  /** Their receipts, the first attached first, whichever line holds each. */
  readonly receipts: ReadonlyArray<Receipt>;
};

/** The account a payment came from: its name, and its currency, a planned payment's amount's. */
export type PaidFrom = { readonly id: string; readonly name: string; readonly currency: string };

/** Where the charges are read from. The live layer goes through `UserData`. */
export class Subscriptions extends Context.Service<
  Subscriptions,
  {
    /** The user's expenses that happened from `from` to `to`, both included, as charges. */
    readonly charges: (
      owner: string,
      range: { readonly from: string; readonly to: string },
    ) => Effect.Effect<ReadonlyArray<InstalmentCharge>, QueryFailed>;
    /**
     * Marks the series that starts with `firstEntryId` as a plan of `count` instalments (#269), or
     * of a count unknown (#576); with no count, as no plan.
     */
    readonly markInstalments: (
      owner: string,
      firstEntryId: string,
      count: InstalmentMark | null,
    ) => Effect.Effect<void, QueryFailed>;
    /**
     * Whether one of `lineIds` pays an expense of the merchant and currency of a series the user
     * marked a plan, of a count or of one unknown, in `range` (#576): only then can it pay an
     * instalment of a purchase (`meetsAMarkedSeriesIn`).
     */
    readonly marksAPlanFor: (
      owner: string,
      range: { readonly from: string; readonly to: string },
      lineIds: ReadonlyArray<string>,
    ) => Effect.Effect<boolean, QueryFailed>;
    /** The notes and receipts of the user's lines `lineIds` (#576): a purchase's instalments'. */
    readonly purchaseFacts: (
      owner: string,
      lineIds: ReadonlyArray<string>,
    ) => Effect.Effect<PurchaseFacts, QueryFailed>;
    /** Takes back the answer on the series that starts with `firstEntryId`. */
    readonly clearInstalments: (
      owner: string,
      firstEntryId: string,
    ) => Effect.Effect<void, QueryFailed>;
    /** The account an expense was paid from (its newest payment line's); null for none. */
    readonly accountOf: (
      owner: string,
      entryId: string,
    ) => Effect.Effect<PaidFrom | null, QueryFailed>;
  }
>()("@gousset/core/Subscriptions") {}

/** `Subscriptions` on the database, through `UserData`. */
export const subscriptionsLayer = Layer.effect(
  Subscriptions,
  Effect.gen(function* () {
    const userData = yield* UserData;

    return {
      charges: (owner, range) =>
        userData.transaction(owner, (transaction) => chargesIn(transaction, range)),
      markInstalments: (owner, firstEntryId, mark) =>
        userData.transaction(owner, async (transaction) => {
          const countUnknown = mark === "unknown";
          const answer = { count: countUnknown ? null : mark, countUnknown };

          await transaction
            .insert(instalmentPlan)
            .values({ userId: owner, firstEntryId, ...answer })
            .onConflictDoUpdate({ target: instalmentPlan.firstEntryId, set: answer });
        }),
      marksAPlanFor: (owner, range, lineIds) =>
        userData.transaction(owner, (transaction) =>
          meetsAMarkedSeriesIn(transaction, range, lineIds),
        ),
      purchaseFacts: (owner, lineIds) =>
        userData.transaction(owner, async (transaction) => {
          const noted =
            lineIds.length === 0
              ? []
              : await transaction
                  .select({ id: statementLine.id, note: statementLine.note })
                  .from(statementLine)
                  .where(
                    and(inArray(statementLine.id, [...lineIds]), isNotNull(statementLine.note)),
                  );

          const notes = new Map<string, string>();

          for (const { id, note } of noted) {
            if (note !== null) {
              notes.set(id, note);
            }
          }

          return { notes, receipts: await receiptsOfLinesIn(transaction, lineIds) };
        }),
      clearInstalments: (owner, firstEntryId) =>
        userData.transaction(owner, async (transaction) => {
          const plan = eq(instalmentPlan.firstEntryId, firstEntryId);

          await transaction.delete(instalmentPlan).where(plan);
        }),
      accountOf: (owner, entryId) =>
        userData.transaction(owner, async (transaction) => {
          const [paid] = await transaction
            .select({ id: account.id, name: account.name, currency: account.currency })
            .from(entryPart)
            .innerJoin(statementLine, eq(statementLine.id, entryPart.lineId))
            .innerJoin(account, eq(account.id, statementLine.accountId))
            .where(and(eq(entryPart.entryId, entryId), eq(entryPart.role, "payment")))
            .orderBy(desc(statementLine.bookedOn), desc(statementLine.id))
            .limit(1);

          return paid ?? null;
        }),
    };
  }),
);

/**
 * A subscription as a month reads it, and whether the user said its series is no instalment plan
 * (#269): their answer, which they may take back (#324).
 */
export type MonthSubscription = Subscription & { readonly refusedPlan: boolean };

/**
 * A month's subscriptions as of `asOf`: the month's last day, or today in the current month; and
 * the instalment plans that run in it (#269), apart.
 */
export type MonthSubscriptionsRead = {
  readonly month: string;
  readonly asOf: string;
  /** Those that go on. */
  readonly recurring: ReadonlyArray<MonthSubscription>;
  /** Those seen stopping in the month. */
  readonly stopped: ReadonlyArray<MonthSubscription>;
  /** Those whose price rose. */
  readonly rises: ReadonlyArray<MonthSubscription>;
  readonly instalments: ReadonlyArray<InstalmentPlan>;
};

/** What is left of a benefit account's credits on the day they expire, on the calendar. */
export type ExpiringCredit = {
  readonly id: string;
  readonly day: string;
  readonly kind: "expiring";
  readonly accountId: string;
  /** The account's name. */
  readonly name: string;
  /** What is left on the credits expiring that day, as of the calendar's today. */
  readonly amount: Money;
};

/** The days of a month and the next one: the subscriptions paid, due or stopped, and expiries. */
export type SubscriptionCalendar = {
  readonly month: string;
  readonly from: string;
  readonly to: string;
  /** The day detection looked from: today, or the range's last day when it is past. */
  readonly asOf: string;
  /** Every day's items, by day. */
  readonly items: ReadonlyArray<CalendarItem | ExpiringCredit>;
};

/** The last day of `month` (`YYYY-MM`). */
function lastDayOf(month: string): string {
  const [year = 0, number = 1] = month.split("-").map(Number);
  const day = new Date(Date.UTC(year, number, 0)).getUTCDate();

  return `${month}-${String(day).padStart(2, "0")}`;
}

/** The day `years` years before `day`; the 29th of February goes to the 1st of March. */
function yearsBefore(day: string, years: number): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);

  return new Date(Date.UTC(year - years, month - 1, date)).toISOString().slice(0, 10);
}

const earlier = (a: string, b: string) => (a < b ? a : b);

/** Today, after refusing a month to come (`FutureMonthRefused`). */
export const checkedToday = (month: string) =>
  Effect.gen(function* () {
    const day = yield* today;
    const current = day.slice(0, 7);

    if (month > current) {
      return yield* new FutureMonthRefused({ month, current });
    }

    return day;
  });

/** The days whose charges a detection as of `asOf` reads: the three years up to it. */
export const chargeRange = (asOf: string) => ({ from: yearsBefore(asOf, CHARGE_YEARS), to: asOf });

/** The subscriptions and instalment plans as of `asOf`, from the three years of charges up to it. */
export const detectedAsOf = (owner: string, asOf: string) =>
  Effect.gen(function* () {
    const store = yield* Subscriptions;
    const charges = yield* store.charges(owner, chargeRange(asOf));

    return recurringOf(charges, asOf);
  });

/**
 * A month's subscriptions (#34): the payments that recur, those that stopped and the prices that
 * rose, detected as of the month's last day, or today in the current month. A month to come is
 * refused (`FutureMonthRefused`).
 */
export const monthSubscriptions = (owner: string, month: string) =>
  Effect.gen(function* () {
    const day = yield* checkedToday(month);
    const asOf = earlier(lastDayOf(month), day);
    const detected = yield* detectedAsOf(owner, asOf);
    const { recurring, stopped, rises } = subscriptionsOfMonth(detected.subscriptions, month, asOf);

    // A subscription the user answered on is one they said is no plan: a plan marked is a plan.
    const withAnswer = (each: Subscription): MonthSubscription => ({
      ...each,
      refusedPlan: detected.answered.has(each.charges[0]?.id ?? ""),
    });

    const read: MonthSubscriptionsRead = {
      month,
      asOf,
      recurring: recurring.map(withAnswer),
      stopped: stopped.map(withAnswer),
      rises: rises.map(withAnswer),
      instalments: instalmentsOfMonth(detected.instalments, month),
    };

    return read;
  });

/** An open benefit account kept by its lines: the accounts whose credits expire. */
export const followsCredits = (account: Pick<AccountRecord, "kind" | "mode" | "closedOn">) =>
  account.kind === "benefit" && account.mode === "lines" && account.closedOn === null;

/**
 * What is left on an account's credits on each day they expire from `from` to `to`, replayed from
 * its counted `lines` (booked up to the day it looks from, oldest first). For the calendar and the
 * month's flags alike.
 */
export function expiringCreditsOf(
  account: Pick<AccountRecord, "id" | "name" | "currency" | "openingBalanceMinor" | "creditOrder">,
  lines: ReadonlyArray<CountedLine>,
  range: { readonly from: string; readonly to: string },
): ReadonlyArray<ExpiringCredit> {
  return expiringOf(
    creditsLeft(account.openingBalanceMinor, lines, account.creditOrder).credits,
  ).flatMap(({ day, minor }): ReadonlyArray<ExpiringCredit> =>
    day >= range.from && day <= range.to
      ? [
          {
            id: `expiring:${account.id}:${day}`,
            day,
            kind: "expiring",
            accountId: account.id,
            name: account.name,
            amount: { minor, currency: account.currency },
          },
        ]
      : [],
  );
}

/** What expires on the user's benefit accounts kept by their lines, from `from` to `to`. */
const expiringCredits = (
  owner: string,
  range: { readonly from: string; readonly to: string },
  asOf: string,
) =>
  Effect.gen(function* () {
    const accounts = yield* AccountStore;
    const facts = yield* accounts.facts(owner, asOf);
    const benefit = facts.filter(({ account }) => followsCredits(account));

    const expiring = yield* Effect.forEach(benefit, ({ account }) =>
      Effect.map(accounts.countedLines(owner, account.id, asOf), (lines) =>
        expiringCreditsOf(account, lines, range),
      ),
    );

    return expiring.flat();
  });

/**
 * The calendar of a month and the next one (#34), for the monthly review: each subscription's
 * payments made, those expected and those that did not come, and what is left on a benefit
 * account's credits on the day they expire. Detected as of today, or of the range's last day when it
 * is past. A month to come is refused (`FutureMonthRefused`).
 */
export const subscriptionCalendar = (owner: string, month: string) =>
  Effect.gen(function* () {
    const day = yield* checkedToday(month);
    const from = `${month}-01`;
    const to = lastDayOf(addMonths(month, 1));
    const asOf = earlier(to, day);
    const detected = yield* detectedAsOf(owner, asOf);
    const expiring = yield* expiringCredits(owner, { from, to }, asOf);

    const items = [...calendarDays(detected.subscriptions, from, to, asOf), ...expiring].toSorted(
      (a, b) =>
        a.day.localeCompare(b.day) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    );

    const calendar: SubscriptionCalendar = { month, from, to, asOf, items };

    return calendar;
  });

/**
 * The user's answer on a series, as it was given or taken back: a plan of `count` instalments
 * (`plan`), no plan (`none`), or neither any more (`taken_back`).
 */
export type InstalmentsMarked = {
  readonly merchant: string;
  readonly firstOn: string;
  readonly answer: "plan" | "none" | "taken_back";
  /** A plan's count; "unknown" for one whose count the user does not know (#576). */
  readonly count: InstalmentMark | null;
};

/** The newest payment of each series of `merchantId`, or of each the user answered on. */
function newestDays(
  recurring: Recurring,
  merchantId: string,
  answeredOnly: boolean,
): ReadonlyArray<string> {
  const series = [...recurring.instalments, ...recurring.subscriptions];

  return series.flatMap((each) => {
    const answered = recurring.answered.has(each.charges[0]?.id ?? "");

    return each.merchantId === merchantId && (answered || !answeredOnly)
      ? [each.charges.at(-1)?.day ?? ""]
      : [];
  });
}

/**
 * Says the series of the user's merchant paid on `day` (any of its payments), a subscription or a
 * plan, is a purchase paid in `count` monthly instalments (#269): it is no subscription from then
 * on, and ends after its last instalment; the merchant's other series stay as they are. With
 * `count` "unknown" (#576), it is a plan whose count the user does not know: it takes each next
 * instalment as it comes, and is never flagged as stopped. With no `count`, it is no plan, and never
 * proposed as one again. Answered again, the answer changes.
 * Detected as of today; refused when no series of the merchant has a payment that day
 * (`InstalmentSeriesNotFound`).
 */
export const markInstalmentPlan = (
  owner: string,
  merchantId: string,
  day: string,
  count: InstalmentMark | null,
) =>
  Effect.gen(function* () {
    const recurring = yield* detectedAsOf(owner, yield* today);
    const found = seriesPaidOn(recurring, merchantId, day);

    if (found === null) {
      return yield* new InstalmentSeriesNotFound({
        merchantId,
        day,
        marked: false,
        days: newestDays(recurring, merchantId, false),
      });
    }

    const store = yield* Subscriptions;

    yield* store.markInstalments(owner, found.first.id, count);

    const marked: InstalmentsMarked = {
      merchant: found.first.merchant,
      firstOn: found.first.day,
      answer: count === null ? "none" : "plan",
      count,
    };

    return marked;
  });

/**
 * Takes back the user's answer on the series of their merchant paid on `day` (#269), a plan marked
 * or one said to be none: it is read again as any other. Refused when no series the user answered
 * on has a payment that day (`InstalmentSeriesNotFound`).
 */
export const clearInstalmentPlan = (owner: string, merchantId: string, day: string) =>
  Effect.gen(function* () {
    const recurring = yield* detectedAsOf(owner, yield* today);
    const found = seriesPaidOn(recurring, merchantId, day);

    if (found === null || !recurring.answered.has(found.first.id)) {
      return yield* new InstalmentSeriesNotFound({
        merchantId,
        day,
        marked: true,
        days: newestDays(recurring, merchantId, true),
      });
    }

    const store = yield* Subscriptions;

    yield* store.clearInstalments(owner, found.first.id);

    const cleared: InstalmentsMarked = {
      merchant: found.first.merchant,
      firstOn: found.first.day,
      answer: "taken_back",
      count: null,
    };

    return cleared;
  });

/**
 * A detected subscription to make planned (#280), before the user checks it: what it prefills
 * (`plannedOfSeries`), its account's name, and the next day it is expected.
 */
export type SubscriptionToPlan = {
  readonly merchant: string;
  readonly account: PaidFrom;
  readonly nextOn: string;
  readonly declaration: PlannedDeclaration;
};

/**
 * What the user's subscription to `merchantId` paid on `day` prefills as a planned payment (#280),
 * detected as of today, on the account its newest payment came from. With no day, the merchant's
 * one subscription. Refused when the merchant has no subscription paid that day, or, with no day,
 * none or several (`SubscriptionSeriesNotFound`, with the newest day of each).
 */
export const subscriptionToPlan = (owner: string, merchantId: string, day: string | null) =>
  Effect.gen(function* () {
    const recurring = yield* detectedAsOf(owner, yield* today);
    const ones = recurring.subscriptions.filter((each) => each.merchantId === merchantId);

    const found =
      day === null
        ? ones.length === 1
          ? ones[0]
          : undefined
        : ones.find((each) => each.charges.some((charge) => charge.day === day));

    const newest = found?.charges.at(-1);
    const store = yield* Subscriptions;
    const paidFrom = newest === undefined ? null : yield* store.accountOf(owner, newest.id);

    if (found === undefined || paidFrom === null) {
      return yield* new SubscriptionSeriesNotFound({
        merchantId,
        day,
        days: ones.flatMap((each) => each.charges.at(-1)?.day ?? []),
      });
    }

    const toPlan: SubscriptionToPlan = {
      merchant: found.merchant,
      account: paidFrom,
      nextOn: found.nextOn,
      declaration: plannedOfSeries(found, paidFrom.id),
    };

    return toPlan;
  });

/** A subscription made planned: the planned payment's id and what it was declared with. */
export type SubscriptionPlanned = SubscriptionToPlan & { readonly id: string };

/**
 * Makes the user's subscription to `merchantId` paid on `day` (with no day, its one) a planned
 * payment (#280): what it prefills, with `change`'s fields over it (the user's checks: a name, an
 * amount), kept as any planned payment is (`createPlannedPayment`), which matches the series' past
 * lines to its occurrences. From then on those lines pay it, and detection leaves them out
 * (`chargesOf`): the series shows once, as planned.
 */
export const makeSubscriptionPlanned = (
  owner: string,
  merchantId: string,
  day: string | null,
  change: Partial<PlannedDeclaration>,
) =>
  Effect.gen(function* () {
    const toPlan = yield* subscriptionToPlan(owner, merchantId, day);
    const declaration = { ...toPlan.declaration, ...change };
    const id = yield* createPlannedPayment(owner, declaration);
    const planned: SubscriptionPlanned = { ...toPlan, declaration, id };

    return planned;
  });
