import {
  account,
  category,
  loanInstalment,
  merchant,
  statementLine,
} from "@gousset/db/schema/ledger";
import {
  plannedPayment,
  plannedPaymentAmount,
  plannedPaymentMatch,
  plannedPaymentSkip,
} from "@gousset/db/schema/planned";
import { UserData } from "@gousset/db/user-data";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect, Result } from "effect";

import { addDays } from "../balances";
import type { EntryKind } from "../category-store";
import { PlannedPaymentNotFound, PlannedPaymentRefused } from "../errors";
import { isId } from "../imports/rows";
import { institutionNameOf } from "../institutions/columns";
import type { AccountKind } from "../account-values";
import type { LineAccount } from "../lines";
import { lookOf } from "../look";
import type { Look } from "../look";
import { logoShaOf } from "../merchants/look-columns";
import type { Money } from "../month";
import { today } from "../today";
import { addMonths } from "../values";
import { changedFrom, ignoredFrom, periodOn, periodsOf } from "./amounts";
import type { AmountPeriod, AmountTerms } from "./amounts";
import { checkAccountChange, checkDeclaration, checkStart } from "./declaration";
import type { PlannedDeclaration, Tolerance } from "./declaration";
import { DEFAULT_HOLIDAY_COUNTRY, holidaysOf, isHolidayCountry } from "./holidays";
import { endedBefore, monthFigures, pageFigures, pausedIn, statusOf } from "./figures";
import {
  WINDOW_DAYS,
  coveredByPause,
  dayOfChange,
  occurrenceOn,
  occurrencesBetween,
  readableFrom,
  staleSkips,
  stateOf,
} from "./occurrences";
import type { IsHoliday, Occurrence, OccurrenceState, Schedule } from "./occurrences";
import {
  dropStaleMatches,
  earlierAmountsOf,
  linkLineIn,
  matchPlannedIn,
  retakeCategory,
  toleranceOf,
  unlinkLineIn,
} from "./paying";
import type { MatchingDay } from "./paying";
import { PREVIEW_COUNT, previewOf } from "./preview";
import type { PlannedStatus } from "./values";

// Planned payments as they are kept and read (#278; docs/data-model.md, "v0.7: Planned payments"):
// the user's declarations, their occurrences computed on read in the user's holidays' country, a
// pause, an end and the occurrences skipped, and the line that paid each occurrence (#279). Every
// row is the user's, through `UserData`.

/** A planned payment's account: its name, its bank and its currency, the amount's. */
/** Its kind says whether what it receives is restricted (a benefit account's, #508). */
export type PlannedAccount = LineAccount & {
  readonly currency: string;
  readonly kind: AccountKind;
};

/** An amount of a planned payment and the day it took effect (#449). */
export type PlannedAmount = {
  /** Its start for the first; the day of the change for the others. */
  readonly from: string;
  readonly amount: Money;
  readonly tolerance: Tolerance;
};

/** A planned payment as it is read. */
export type PlannedPayment = {
  readonly id: string;
  readonly name: string;
  readonly kind: EntryKind;
  /** The latest amount: the one a new occurrence expects, and the one an edit changes. */
  readonly amount: Money;
  readonly tolerance: Tolerance;
  /**
   * Every amount, the first from its start, each with the day it took effect (#449): an occurrence
   * expects the one of its own day. One alone when its amount never changed from a day.
   */
  readonly amounts: readonly [PlannedAmount, ...ReadonlyArray<PlannedAmount>];
  readonly account: PlannedAccount;
  readonly category: {
    readonly id: string;
    readonly name: string;
    readonly parentName: string | null;
  } | null;
  /** Who pays or is paid, with its colour and logo (#484). */
  readonly merchant: { readonly id: string; readonly name: string; readonly look: Look } | null;
  /** A text a line's label contains to pay it, read when no merchant is set (#279). */
  readonly labelPattern: string | null;
  readonly schedule: Schedule;
  readonly pausedSince: string | null;
  readonly endedOn: string | null;
};

/** The line that paid an occurrence (#279). */
export type PaidLine = {
  readonly id: string;
  readonly label: string;
  readonly bookedOn: string;
  /** What the line brought to the payment's kind, positive. */
  readonly amount: Money;
  /** The line's amount less the planned one: nothing when they are the same. */
  readonly difference: Money;
  /** Linked by the user, rather than matched. */
  readonly byUser: boolean;
};

/** An occurrence, its state on the day read, and the line that paid it, if any. */
export type PlannedOccurrence = Occurrence & {
  /** What it expects: its payment's amount of its own day (#449). */
  readonly amount: Money;
  readonly state: OccurrenceState;
  readonly paidBy: PaidLine | null;
};

/**
 * The user's planned payments, each with its next occurrence still to come, if any, and the latest
 * one due by today, whatever its state (#282: the list's "Latest").
 */
export type PlannedList = {
  readonly today: string;
  readonly country: string;
  readonly payments: ReadonlyArray<{
    readonly payment: PlannedPayment;
    /** Ended by the user, or with an end passed and nothing more to come; else paused, or active. */
    readonly status: PlannedStatus;
    readonly next: PlannedOccurrence | null;
    readonly latest: PlannedOccurrence | null;
  }>;
};

/** One planned payment and its occurrences due in a span. */
export type PlannedShown = {
  readonly today: string;
  readonly country: string;
  readonly payment: PlannedPayment;
  readonly from: string;
  readonly to: string;
  readonly occurrences: ReadonlyArray<PlannedOccurrence>;
};

/**
 * What an edit changes: any field of the declaration, the others kept. The amount and the tolerance
 * change every occurrence's, or from a day alone (`editPlannedPayment`'s `amountFrom`, #449).
 */
export type PlannedChange = Partial<PlannedDeclaration>;

/** How far ahead the next occurrence of a list is looked for: past a yearly one's. */
const NEXT_WITHIN_DAYS = 13 * 31 * 12;

/** How far back the latest occurrence due of a list is looked for: past a yearly one's window. */
const LATEST_WITHIN_DAYS = 366 + 31;

const parent = alias(category, "parent");

export const rowsOf = (transaction: UserTransaction) =>
  transaction
    .select({
      id: plannedPayment.id,
      name: plannedPayment.name,
      kind: plannedPayment.kind,
      amountMinor: plannedPayment.amountMinor,
      tolerancePercent: plannedPayment.tolerancePercent,
      toleranceMinor: plannedPayment.toleranceMinor,
      earlier: earlierAmountsOf(plannedPayment.id),
      accountId: account.id,
      accountName: account.name,
      accountKind: account.kind,
      institution: institutionNameOf(account.institutionId),
      currency: account.currency,
      categoryId: category.id,
      categoryName: category.name,
      parentName: parent.name,
      merchantId: merchant.id,
      merchantName: merchant.name,
      merchantColor: merchant.color,
      merchantLogoSha: logoShaOf(merchant.id),
      labelPattern: plannedPayment.labelPattern,
      rhythm: plannedPayment.rhythm,
      every: plannedPayment.every,
      dayRule: plannedPayment.dayRule,
      shift: plannedPayment.businessDayShift,
      startsOn: plannedPayment.startsOn,
      endsOn: plannedPayment.endsOn,
      count: plannedPayment.occurrenceCount,
      pausedSince: plannedPayment.pausedSince,
      endedOn: plannedPayment.endedOn,
    })
    .from(plannedPayment)
    .innerJoin(account, eq(account.id, plannedPayment.accountId))
    .leftJoin(category, eq(category.id, plannedPayment.categoryId))
    .leftJoin(parent, eq(parent.id, category.parentId))
    .leftJoin(merchant, eq(merchant.id, plannedPayment.merchantId));

export type Row = Awaited<ReturnType<typeof rowsOf>>[number];

export function paymentOf(row: Row): PlannedPayment {
  const current = { amountMinor: row.amountMinor, tolerance: toleranceOf(row) };
  const [first, ...later] = periodsOf({ current, earlier: row.earlier }, row.startsOn);

  const amountOf = (each: AmountPeriod): PlannedAmount => ({
    from: each.from,
    amount: { minor: each.amountMinor, currency: row.currency },
    tolerance: each.tolerance,
  });

  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    amount: { minor: row.amountMinor, currency: row.currency },
    tolerance: current.tolerance,
    amounts: [amountOf(first), ...later.map(amountOf)],
    account: {
      id: row.accountId,
      name: row.accountName,
      institution: row.institution,
      currency: row.currency,
      kind: row.accountKind,
    },
    category:
      row.categoryId === null || row.categoryName === null
        ? null
        : { id: row.categoryId, name: row.categoryName, parentName: row.parentName },
    merchant:
      row.merchantId === null || row.merchantName === null
        ? null
        : {
            id: row.merchantId,
            name: row.merchantName,
            look: lookOf(row.merchantColor, row.merchantLogoSha),
          },
    labelPattern: row.labelPattern,
    schedule: {
      rhythm: row.rhythm,
      every: row.every,
      dayRule: row.dayRule,
      shift: row.shift,
      startsOn: row.startsOn,
      endsOn: row.endsOn,
      count: row.count,
      endedOn: row.endedOn,
    },
    pausedSince: row.pausedSince,
    endedOn: row.endedOn,
  };
}

/** The declaration a payment read holds, to change and check again. */
const declarationOf = (payment: PlannedPayment): PlannedDeclaration => ({
  name: payment.name,
  accountId: payment.account.id,
  kind: payment.kind,
  amountMinor: payment.amount.minor,
  tolerance: payment.tolerance,
  categoryId: payment.category?.id ?? null,
  merchantId: payment.merchant?.id ?? null,
  labelPattern: payment.labelPattern,
  rhythm: payment.schedule.rhythm,
  every: payment.schedule.every,
  dayRule: payment.schedule.dayRule,
  shift: payment.schedule.shift,
  startsOn: payment.schedule.startsOn,
  endsOn: payment.schedule.endsOn,
  count: payment.schedule.count,
});

/** The columns a declaration writes. */
const columnsOf = (declared: PlannedDeclaration) => ({
  name: declared.name,
  accountId: declared.accountId,
  kind: declared.kind,
  amountMinor: declared.amountMinor,
  tolerancePercent: declared.tolerance.kind === "percent" ? declared.tolerance.percent : null,
  toleranceMinor: declared.tolerance.kind === "amount" ? declared.tolerance.minor : null,
  categoryId: declared.categoryId,
  merchantId: declared.merchantId,
  labelPattern: declared.labelPattern,
  rhythm: declared.rhythm,
  every: declared.every,
  dayRule: declared.dayRule,
  businessDayShift: declared.shift,
  startsOn: declared.startsOn,
  endsOn: declared.endsOn,
  occurrenceCount: declared.count,
});

/** The own days of a planned payment's skipped occurrences. */
async function skippedOf(transaction: UserTransaction, id: string): Promise<ReadonlySet<string>> {
  const rows = await transaction
    .select({ occursOn: plannedPaymentSkip.occursOn })
    .from(plannedPaymentSkip)
    .where(eq(plannedPaymentSkip.plannedPaymentId, id));

  return new Set(rows.map((row) => row.occursOn));
}

async function foundIn(transaction: UserTransaction, id: string): Promise<PlannedPayment | null> {
  if (!isId(id)) {
    return null;
  }

  const [row] = await rowsOf(transaction).where(eq(plannedPayment.id, id));

  return row === undefined ? null : paymentOf(row);
}

/**
 * Why the account or the category named cannot hold it: none of the user's, or a category of the
 * other kind. The database refuses both too; said first, so that the refusal names its reason.
 */
async function referencesRefused(
  transaction: UserTransaction,
  declared: PlannedDeclaration,
  id: string | null,
): Promise<PlannedPaymentRefused["reason"] | null> {
  const [held] = isId(declared.accountId)
    ? await transaction
        .select({ id: account.id })
        .from(account)
        .where(eq(account.id, declared.accountId))
    : [];

  if (held === undefined) {
    return "account";
  }

  if (declared.categoryId !== null) {
    const [kept] = isId(declared.categoryId)
      ? await transaction
          .select({ kind: category.kind })
          .from(category)
          .where(eq(category.id, declared.categoryId))
      : [];

    if (kept?.kind !== declared.kind) {
      return "category";
    }
  }

  const [named] = await transaction
    .select({ id: plannedPayment.id })
    .from(plannedPayment)
    .where(eq(plannedPayment.name, declared.name));

  return named !== undefined && named.id !== id ? "name_taken" : null;
}

/** The user's holidays' country, France for a code Gousset does not know. */
export const countryOf = (owner: string) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const country = yield* userData.holidayCountryOf(owner);

    return country !== null && (yield* isHolidayCountry(country))
      ? country
      : DEFAULT_HOLIDAY_COUNTRY;
  });

/** The user's country and its public holidays. */
export const holidaysOfUser = (owner: string) =>
  Effect.gen(function* () {
    const country = yield* countryOf(owner);

    return { country, isHoliday: yield* holidaysOf(country) };
  });

/** Today and the user's public holidays, which the matching of planned payments reads (#279). */
export const matchingDayOf = (owner: string) =>
  Effect.gen(function* () {
    const day = yield* today;
    const { isHoliday } = yield* holidaysOfUser(owner);

    return { day, isHoliday } satisfies MatchingDay;
  });

/** The country whose public holidays move the user's planned payments' days. */
export const holidayCountry = (owner: string) => countryOf(owner);

/** Keeps the user's holidays' country: an ISO 3166-1 alpha-2 code Gousset knows. */
export const setHolidayCountry = (owner: string, country: string) =>
  Effect.gen(function* () {
    if (!(yield* isHolidayCountry(country))) {
      return yield* new PlannedPaymentRefused({ reason: "country" });
    }

    const userData = yield* UserData;

    yield* userData.setHolidayCountry(owner, country);

    return country;
  });

/** A match as it is read: its payment, its occurrence's own day and its line. */
export type MatchRow = {
  readonly paymentId: string;
  readonly occursOn: string;
  readonly lineId: string;
  readonly byUser: boolean;
  readonly label: string;
  readonly bookedOn: string;
  readonly amountMinor: number;
};

/** The matches of the payments `where` selects (all of the user's for none), with their lines. */
export function matchesIn(
  transaction: UserTransaction,
  where?: SQL,
): Promise<ReadonlyArray<MatchRow>> {
  return transaction
    .select({
      paymentId: plannedPaymentMatch.plannedPaymentId,
      occursOn: plannedPaymentMatch.occursOn,
      lineId: plannedPaymentMatch.lineId,
      byUser: plannedPaymentMatch.byUser,
      label: statementLine.label,
      bookedOn: statementLine.bookedOn,
      amountMinor: statementLine.amountMinor,
    })
    .from(plannedPaymentMatch)
    .innerJoin(statementLine, eq(statementLine.id, plannedPaymentMatch.lineId))
    .where(where);
}

/** The amount the occurrence of `payment` whose own day is `occursOn` expects (#449). */
export const amountOn = (payment: PlannedPayment, occursOn: string): PlannedAmount =>
  periodOn(payment.amounts, occursOn);

/** The line that paid an occurrence of `payment`, as an occurrence names it. */
function paidLineOf(payment: PlannedPayment, row: MatchRow): PaidLine {
  const { currency } = payment.amount;
  const value = Math.abs(row.amountMinor);

  return {
    id: row.lineId,
    label: row.label,
    bookedOn: row.bookedOn,
    amount: { minor: value, currency },
    difference: { minor: value - amountOn(payment, row.occursOn).amount.minor, currency },
    byUser: row.byUser,
  };
}

/** The occurrences of a payment due in a span, each with its state on `day` and its line. */
export function occurrencesOf(
  payment: PlannedPayment,
  skipped: ReadonlySet<string>,
  matches: ReadonlyArray<MatchRow>,
  span: { readonly from: string; readonly to: string },
  isHoliday: IsHoliday,
  day: string,
): ReadonlyArray<PlannedOccurrence> {
  const paidBy = new Map(
    matches.flatMap((match) =>
      match.paymentId === payment.id ? [[match.occursOn, paidLineOf(payment, match)] as const] : [],
    ),
  );

  const marks = {
    skipped,
    pausedSince: payment.pausedSince,
    paid: new Map([...paidBy].map(([occursOn, line]) => [occursOn, line.difference.minor])),
  };

  return occurrencesBetween(payment.schedule, span.from, span.to, isHoliday).map((occurrence) => ({
    ...occurrence,
    amount: amountOn(payment, occurrence.occursOn).amount,
    state: stateOf(occurrence, marks, day, payment.schedule.rhythm),
    paidBy: paidBy.get(occurrence.occursOn) ?? null,
  }));
}

/** Every planned payment of the user's, by name, each with its next occurrence still to come. */
export const plannedPayments = (owner: string) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const day = yield* today;
    const { country, isHoliday } = yield* holidaysOfUser(owner);

    const { rows, skips, matches } = yield* userData.transaction(owner, async (transaction) => ({
      rows: await rowsOf(transaction).orderBy(asc(plannedPayment.name), asc(plannedPayment.id)),
      skips: await transaction
        .select({ id: plannedPaymentSkip.plannedPaymentId, occursOn: plannedPaymentSkip.occursOn })
        .from(plannedPaymentSkip),
      matches: await matchesIn(
        transaction,
        gte(plannedPaymentMatch.occursOn, addDays(day, -LATEST_WITHIN_DAYS - 31)),
      ),
    }));

    const span = { from: addDays(day, -LATEST_WITHIN_DAYS), to: addDays(day, NEXT_WITHIN_DAYS) };

    const payments = rows.map((row) => {
      const payment = paymentOf(row);

      const skipped = new Set(
        skips.filter((skip) => skip.id === row.id).map((each) => each.occursOn),
      );

      const occurrences = occurrencesOf(payment, skipped, matches, span, isHoliday, day);

      const next = occurrences.find((occurrence) => occurrence.state === "to_come") ?? null;

      const latest = occurrences.findLast((occurrence) => occurrence.dueOn <= day) ?? null;

      return {
        payment,
        status: statusOf(payment.schedule, payment.pausedSince, day, isHoliday),
        next,
        latest,
      };
    });

    return { today: day, country, payments } satisfies PlannedList;
  });

/** The planned payment of that name, the same case first, else the one of any case. */
export const plannedPaymentNamed = (owner: string, name: string) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const wanted = name.trim();

    const rows = yield* userData.transaction(owner, (transaction) =>
      transaction
        .select({ id: plannedPayment.id, name: plannedPayment.name })
        .from(plannedPayment)
        .orderBy(asc(plannedPayment.name)),
    );

    const exact = rows.find((row) => row.name === wanted);
    const folded = rows.filter((row) => row.name.toLowerCase() === wanted.toLowerCase());
    const found = exact ?? (folded.length === 1 ? folded[0] : undefined);

    return { found: found?.id ?? null, names: rows.map((row) => row.name) };
  });

/**
 * One planned payment and its occurrences due from `from` to `to`, each with its state today; by
 * default, from the first day of the current month to a year ahead.
 */
export const showPlannedPayment = (
  owner: string,
  id: string,
  span?: { from: string; to: string },
) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const day = yield* today;
    const { country, isHoliday } = yield* holidaysOfUser(owner);

    const read = yield* userData.transaction(owner, async (transaction) => {
      const payment = await foundIn(transaction, id);

      return payment === null
        ? null
        : {
            payment,
            skipped: await skippedOf(transaction, id),
            matches: await matchesIn(transaction, eq(plannedPaymentMatch.plannedPaymentId, id)),
          };
    });

    if (read === null) {
      return yield* new PlannedPaymentNotFound({ plannedPaymentId: id });
    }

    const from = span?.from ?? `${day.slice(0, 7)}-01`;
    const to = span?.to ?? addDays(day, 365);

    return {
      today: day,
      country,
      payment: read.payment,
      from,
      to,
      occurrences: occurrencesOf(
        read.payment,
        read.skipped,
        read.matches,
        { from, to },
        isHoliday,
        day,
      ),
    } satisfies PlannedShown;
  });

const refuse = (reason: PlannedPaymentRefused["reason"]) =>
  Result.fail(new PlannedPaymentRefused({ reason }));

/** Writes `work` on a planned payment found, or refuses it as not found. */
const onPayment = <A>(
  owner: string,
  id: string,
  work: (
    transaction: UserTransaction,
    payment: PlannedPayment,
  ) => Promise<Result.Result<A, PlannedPaymentRefused>>,
) =>
  Effect.gen(function* () {
    const userData = yield* UserData;

    const done = yield* userData.transaction(owner, async (transaction) => {
      const payment = await foundIn(transaction, id);

      return payment === null ? null : work(transaction, payment);
    });

    if (done === null) {
      return yield* new PlannedPaymentNotFound({ plannedPaymentId: id });
    }

    return yield* Effect.fromResult(done);
  });

/**
 * Keeps a new planned payment, checked first, and matches its past occurrences to the lines already
 * there (#279); its id.
 */
export const createPlannedPayment = (owner: string, declared: PlannedDeclaration) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const checked = yield* Effect.fromResult(checkDeclaration(declared));
    const day = yield* today;
    const { isHoliday } = yield* holidaysOfUser(owner);

    const made = yield* userData.transaction(owner, async (transaction) => {
      const refusal = await referencesRefused(transaction, checked, null);

      if (refusal !== null) {
        return Result.fail(new PlannedPaymentRefused({ reason: refusal }));
      }

      const [row] = await transaction
        .insert(plannedPayment)
        .values({ userId: owner, ...columnsOf(checked) })
        .returning({ id: plannedPayment.id });

      if (row === undefined) {
        throw new Error("The insert returned no row.");
      }

      await matchPlannedIn(transaction, owner, { day, isHoliday }, row.id);

      return Result.succeed(row.id);
    });

    return yield* Effect.fromResult(made);
  });

/** The amounts of `paymentId` the latest replaced, by the day each was, ascending. */
async function earlierIn(transaction: UserTransaction, paymentId: string) {
  const [held] = await transaction
    .select({ earlier: earlierAmountsOf(plannedPayment.id) })
    .from(plannedPayment)
    .where(eq(plannedPayment.id, paymentId));

  return held?.earlier ?? [];
}

/**
 * Writes the earlier amounts of `paymentId` once its latest is `change.current`, from `change.from`
 * (`changedFrom`), when they change; none for `change` null, a move to another currency.
 */
async function keepAmounts(
  transaction: UserTransaction,
  owner: string,
  paymentId: string,
  change: {
    /** The latest amount before the edit, and after it. */
    readonly previous: AmountTerms;
    readonly current: AmountTerms;
    readonly from: string | null;
    readonly startsOn: string;
  } | null,
) {
  const before = await earlierIn(transaction, paymentId);

  const earlier =
    change === null
      ? []
      : changedFrom(
          { current: change.previous, earlier: before },
          change.current,
          change.from,
          change.startsOn,
        ).earlier;

  if (JSON.stringify(earlier) === JSON.stringify(before)) {
    return;
  }

  await transaction
    .delete(plannedPaymentAmount)
    .where(eq(plannedPaymentAmount.plannedPaymentId, paymentId));

  if (earlier.length > 0) {
    await transaction.insert(plannedPaymentAmount).values(
      earlier.map((each) => ({
        userId: owner,
        plannedPaymentId: paymentId,
        replacedOn: each.replacedOn,
        amountMinor: each.amountMinor,
        tolerancePercent: each.tolerance.kind === "percent" ? each.tolerance.percent : null,
        toleranceMinor: each.tolerance.kind === "amount" ? each.tolerance.minor : null,
      })),
    );
  }
}

/**
 * Changes a planned payment: the fields given, the others kept, the whole checked again. Moved to an
 * account of another currency, it needs a new amount (the held one is in the old currency's minor
 * units); its first day cannot come after the day it was paused or ended; and the skips the new
 * days leave pointing at no occurrence are dropped (`staleSkips`). Its occurrences are then matched
 * again (#279): the matches the edit leaves stale are dropped (`dropStaleMatches`), the lines the
 * user linked kept while their occurrence still is one, and the past lines matched anew.
 *
 * The amount and the tolerance (#449): without `amountFrom`, a correction of the latest amount,
 * every occurrence that expects it changed and the earlier amounts kept; with it, they hold from
 * that day on (`changedFrom`), the occurrences before it keep theirs, and so their matches; a day an
 * occurrence is due names that occurrence (`dayOfChange`). A move
 * to another currency drops the earlier amounts, which were in the old one's minor units: a day with
 * it is refused (`amount_from`). A day that would be ignored is refused too (`amount_from_unchanged`):
 * with neither the amount nor the tolerance, or with those already expected from it (`ignoredFrom`).
 */
export const editPlannedPayment = (
  owner: string,
  id: string,
  change: PlannedChange,
  amountFrom?: string,
) =>
  Effect.gen(function* () {
    const day = yield* today;
    const { isHoliday } = yield* holidaysOfUser(owner);

    return yield* onPayment(owner, id, async (transaction, payment) => {
      const checked = checkDeclaration({ ...declarationOf(payment), ...change });

      if (Result.isFailure(checked)) {
        return Result.fail(checked.failure);
      }

      const refusal = await referencesRefused(transaction, checked.success, id);

      if (refusal !== null) {
        return Result.fail(new PlannedPaymentRefused({ reason: refusal }));
      }

      const late = checkStart(checked.success.startsOn, payment);

      if (late !== null) {
        return refuse(late);
      }

      let currency = payment.account.currency;

      if (checked.success.accountId !== payment.account.id) {
        const [moved] = await transaction
          .select({ currency: account.currency })
          .from(account)
          .where(eq(account.id, checked.success.accountId));

        const unchanged =
          moved === undefined
            ? null
            : checkAccountChange(
                { currency: payment.account.currency, tolerance: payment.tolerance },
                moved.currency,
                change,
              );

        if (unchanged !== null) {
          return refuse(unchanged);
        }

        currency = moved?.currency ?? currency;
      }

      if (amountFrom !== undefined && currency !== payment.account.currency) {
        return refuse("amount_from");
      }

      const declared = checked.success;

      const schedule: Schedule = {
        ...payment.schedule,
        rhythm: declared.rhythm,
        every: declared.every,
        dayRule: declared.dayRule,
        shift: declared.shift,
        startsOn: declared.startsOn,
        endsOn: declared.endsOn,
        count: declared.count,
      };

      const previous = { amountMinor: payment.amount.minor, tolerance: payment.tolerance };
      const current = { amountMinor: declared.amountMinor, tolerance: declared.tolerance };
      const from = amountFrom === undefined ? null : dayOfChange(schedule, amountFrom, isHoliday);

      if (
        from !== null &&
        ((change.amountMinor === undefined && change.tolerance === undefined) ||
          ignoredFrom(
            { current: previous, earlier: await earlierIn(transaction, id) },
            current,
            from,
            declared.startsOn,
          ))
      ) {
        return refuse("amount_from_unchanged");
      }

      await transaction
        .update(plannedPayment)
        .set(columnsOf(declared))
        .where(eq(plannedPayment.id, id));

      await keepAmounts(
        transaction,
        owner,
        id,
        currency === payment.account.currency
          ? { previous, current, from, startsOn: declared.startsOn }
          : null,
      );

      const stale = staleSkips(payment.schedule, schedule, await skippedOf(transaction, id));

      if (stale.length > 0) {
        await transaction
          .delete(plannedPaymentSkip)
          .where(
            and(
              eq(plannedPaymentSkip.plannedPaymentId, id),
              inArray(plannedPaymentSkip.occursOn, [...stale]),
            ),
          );
      }

      // The lines it already pays follow its new category, or go back to their defaults without one.
      if ((payment.category?.id ?? null) !== declared.categoryId) {
        await retakeCategory(transaction, id, payment.category?.id ?? null);
      }

      await dropStaleMatches(transaction, id, isHoliday);
      await matchPlannedIn(transaction, owner, { day, isHoliday }, id);

      return Result.succeed(id);
    });
  });

/** Pauses a planned payment from `day` (today by default): nothing is expected from then on. */
export const pausePlannedPayment = (owner: string, id: string, day?: string) =>
  Effect.gen(function* () {
    const since = day ?? (yield* today);

    return yield* onPayment(owner, id, async (transaction, payment) => {
      if (payment.endedOn !== null) {
        return refuse("ended");
      }

      if (payment.pausedSince !== null) {
        return refuse("paused");
      }

      if (since < payment.schedule.startsOn) {
        return refuse("day");
      }

      await transaction
        .update(plannedPayment)
        .set({ pausedSince: since })
        .where(eq(plannedPayment.id, id));

      return Result.succeed(since);
    });
  });

/**
 * Resumes a paused planned payment today: the occurrences the pause covered, from its first day to
 * yesterday, are skipped, so that they never come back late. Their own days, in order.
 */
export const resumePlannedPayment = (owner: string, id: string) =>
  Effect.gen(function* () {
    const day = yield* today;
    const { isHoliday } = yield* holidaysOfUser(owner);

    return yield* onPayment(owner, id, async (transaction, payment) => {
      if (payment.endedOn !== null) {
        return refuse("ended");
      }

      if (payment.pausedSince === null) {
        return refuse("not_paused");
      }

      const covered = coveredByPause(
        payment.schedule,
        payment.pausedSince,
        addDays(day, -1),
        isHoliday,
      );

      if (covered.length > 0) {
        await transaction
          .insert(plannedPaymentSkip)
          .values(covered.map((occursOn) => ({ userId: owner, plannedPaymentId: id, occursOn })))
          .onConflictDoNothing();
      }

      await transaction
        .update(plannedPayment)
        .set({ pausedSince: null })
        .where(eq(plannedPayment.id, id));

      return Result.succeed(covered);
    });
  });

/**
 * Ends a planned payment on `day` (today by default): no occurrence whose own day is after it, its
 * past ones kept. A pause ends with it, and what it covered, up to `day`, is skipped as a resume
 * does: it never comes back late. Their own days, in order.
 */
export const endPlannedPayment = (owner: string, id: string, day?: string) =>
  Effect.gen(function* () {
    const on = day ?? (yield* today);
    const { isHoliday } = yield* holidaysOfUser(owner);

    return yield* onPayment(owner, id, async (transaction, payment) => {
      if (payment.endedOn !== null) {
        return refuse("ended");
      }

      if (on < payment.schedule.startsOn) {
        return refuse("day");
      }

      const covered =
        payment.pausedSince === null
          ? []
          : coveredByPause(payment.schedule, payment.pausedSince, on, isHoliday);

      if (covered.length > 0) {
        await transaction
          .insert(plannedPaymentSkip)
          .values(covered.map((occursOn) => ({ userId: owner, plannedPaymentId: id, occursOn })))
          .onConflictDoNothing();
      }

      await transaction
        .update(plannedPayment)
        .set({ endedOn: on, pausedSince: null })
        .where(eq(plannedPayment.id, id));

      return Result.succeed({ on, skipped: covered });
    });
  });

/** What a planned payment's deletion frees: the lines that paid its occurrences, as they stay. */
export type PlannedDeletion = {
  readonly name: string;
  readonly lines: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly bookedOn: string;
    readonly amount: Money;
  }>;
};

/** The lines a planned payment holds, by their day, as its deletion frees them (#531). */
async function deletionOf(
  transaction: UserTransaction,
  payment: PlannedPayment,
): Promise<PlannedDeletion> {
  const matches = await matchesIn(
    transaction,
    eq(plannedPaymentMatch.plannedPaymentId, payment.id),
  );

  return {
    name: payment.name,
    lines: matches
      .toSorted((a, b) => a.bookedOn.localeCompare(b.bookedOn) || a.lineId.localeCompare(b.lineId))
      .map((match) => {
        const { id, label, bookedOn, amount } = paidLineOf(payment, match);

        return { id, label, bookedOn, amount };
      }),
  };
}

/**
 * What deleting a planned payment frees (#531), as its page asks before it: the lines that paid its
 * occurrences. Fails with `PlannedPaymentNotFound`.
 */
export const plannedDeletion = (owner: string, id: string) =>
  onPayment(owner, id, async (transaction, payment) =>
    Result.succeed(await deletionOf(transaction, payment)),
  );

/**
 * Deletes a planned payment, active, paused or ended (#531): a declaration made by mistake. Its
 * matches, skips, refused lines and earlier amounts go with it, by their foreign keys; no line,
 * entry or category changes, and the lines it paid are paid by no one, free for the next payment
 * that matches them. Gives the lines freed. Fails with `PlannedPaymentNotFound`.
 */
export const deletePlannedPayment = (owner: string, id: string) =>
  onPayment(owner, id, async (transaction, payment) => {
    const freed = await deletionOf(transaction, payment);

    await transaction.delete(plannedPayment).where(eq(plannedPayment.id, id));

    return Result.succeed(freed);
  });

/**
 * Skips the occurrence a day names (its own day or its due day), or takes the skip back (`skip`
 * false): its own day.
 */
export const skipOccurrence = (owner: string, id: string, day: string, skip: boolean) =>
  Effect.gen(function* () {
    const { isHoliday } = yield* holidaysOfUser(owner);

    return yield* onPayment(owner, id, async (transaction, payment) => {
      const occurrence = occurrenceOn(payment.schedule, day, isHoliday);

      if (occurrence === undefined) {
        return refuse("no_occurrence");
      }

      await (skip
        ? transaction
            .insert(plannedPaymentSkip)
            .values({ userId: owner, plannedPaymentId: id, occursOn: occurrence.occursOn })
            .onConflictDoNothing()
        : transaction
            .delete(plannedPaymentSkip)
            .where(
              and(
                eq(plannedPaymentSkip.plannedPaymentId, id),
                eq(plannedPaymentSkip.occursOn, occurrence.occursOn),
              ),
            ));

      return Result.succeed(occurrence);
    });
  });

/** What an occurrence's link or unlink did: the occurrence, and the line. */
export type OccurrenceLinked = { readonly occurrence: Occurrence; readonly lineId: string };

/**
 * Links a line by hand to the occurrence a day names (its own day or its due day), whatever its
 * amount or day: the user's link wins over the matching, which never moves it. Refused when the
 * occurrence is paid already (unlink it first), or the line cannot pay it (`linkLineIn`).
 */
export const linkOccurrence = (owner: string, id: string, day: string, lineId: string) =>
  Effect.gen(function* () {
    const { isHoliday } = yield* holidaysOfUser(owner);

    return yield* onPayment(owner, id, async (transaction, payment) => {
      const occurrence = occurrenceOn(payment.schedule, day, isHoliday);

      if (occurrence === undefined) {
        return refuse("no_occurrence");
      }

      const [paid] = await transaction
        .select({ lineId: plannedPaymentMatch.lineId })
        .from(plannedPaymentMatch)
        .where(
          and(
            eq(plannedPaymentMatch.plannedPaymentId, id),
            eq(plannedPaymentMatch.occursOn, occurrence.occursOn),
          ),
        );

      if (paid !== undefined) {
        return refuse("occurrence_paid");
      }

      const refusal = await linkLineIn(
        transaction,
        owner,
        { id, accountId: payment.account.id, kind: payment.kind },
        occurrence.occursOn,
        lineId,
      );

      return refusal === null
        ? Result.succeed<OccurrenceLinked>({ occurrence, lineId })
        : refuse(refusal);
    });
  });

/**
 * Unlinks the line that paid the occurrence a day names: the occurrence is unpaid again, late once
 * its window has passed, and the matching never links that line to this payment again.
 */
export const unlinkOccurrence = (owner: string, id: string, day: string) =>
  Effect.gen(function* () {
    const { isHoliday } = yield* holidaysOfUser(owner);

    return yield* onPayment(owner, id, async (transaction, payment) => {
      const occurrence = occurrenceOn(payment.schedule, day, isHoliday);

      if (occurrence === undefined) {
        return refuse("no_occurrence");
      }

      const lineId = await unlinkLineIn(transaction, owner, id, occurrence.occursOn);

      return lineId === null
        ? refuse("not_paid")
        : Result.succeed<OccurrenceLinked>({ occurrence, lineId });
    });
  });

/**
 * A planned expense as the month's subscriptions list it (#280): a series made planned shows there
 * once, as planned, with its occurrences paid so far and the next one.
 */
export type MonthPlanned = {
  readonly id: string;
  readonly name: string;
  readonly merchant: { readonly id: string; readonly name: string; readonly look: Look } | null;
  readonly amount: Money;
  readonly tolerance: Tolerance;
  readonly schedule: Schedule;
  /** Its occurrences paid up to the day read, the amount changed or not. */
  readonly paid: number;
  /** The due day of the next occurrence to come from the day read, if any. */
  readonly nextOn: string | null;
  /** Paused, as the Planned page says it (#493). */
  readonly paused: boolean;
};

/**
 * The user's planned expenses that run in `month` (started by its last day, not ended before its
 * first, `endedBefore`), read as of the month's last day, or today in the current month, by name: each with its
 * occurrences paid up to then and the next to come. For the review's subscriptions (#280).
 */
export const monthPlanned = (owner: string, month: string) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const { isHoliday } = yield* holidaysOfUser(owner);
    const first = `${month}-01`;
    const last = addDays(`${addMonths(month, 1)}-01`, -1);
    const day = yield* today;
    const asOf = day < last ? day : last;

    const read = yield* userData.transaction(owner, async (transaction) => {
      const rows = await rowsOf(transaction)
        .where(and(eq(plannedPayment.kind, "expense"), lte(plannedPayment.startsOn, last)))
        .orderBy(asc(plannedPayment.name), asc(plannedPayment.id));

      const ids = rows.map((row) => row.id);

      if (ids.length === 0) {
        return { rows, skips: [], matches: [] };
      }

      return {
        rows,
        skips: await transaction
          .select({
            id: plannedPaymentSkip.plannedPaymentId,
            occursOn: plannedPaymentSkip.occursOn,
          })
          .from(plannedPaymentSkip)
          .where(inArray(plannedPaymentSkip.plannedPaymentId, ids)),
        matches: await matchesIn(transaction, inArray(plannedPaymentMatch.plannedPaymentId, ids)),
      };
    });

    const running = read.rows.flatMap((row) => {
      const payment = paymentOf(row);

      return endedBefore(payment.schedule, first, isHoliday) ? [] : [payment];
    });

    return running.map((payment): MonthPlanned => {
      const skipped = new Set(
        read.skips.flatMap((skip) => (skip.id === payment.id ? [skip.occursOn] : [])),
      );

      const span = { from: readableFrom(payment.schedule), to: addDays(asOf, NEXT_WITHIN_DAYS) };
      const occurrences = occurrencesOf(payment, skipped, read.matches, span, isHoliday, asOf);

      return {
        id: payment.id,
        name: payment.name,
        merchant: payment.merchant,
        // The amount of the day read (#449): a past month's, as it was then.
        amount: amountOn(payment, asOf).amount,
        tolerance: amountOn(payment, asOf).tolerance,
        schedule: payment.schedule,
        ...monthFigures(occurrences, asOf),
        paused: pausedIn(payment.schedule, payment.pausedSince, last, day, isHoliday),
      };
    });
  });

/** A planned payment's page (#282; docs/wireframes, screen 15): its figures and its occurrences. */
export type PlannedPage = {
  readonly today: string;
  readonly payment: PlannedPayment;
  /** The next occurrence still to come, if any. */
  readonly next: PlannedOccurrence | null;
  /** What the lines that paid this year's occurrences come to, and how many of those due were paid. */
  readonly year: {
    readonly paid: Money;
    readonly paidCount: number;
    readonly dueCount: number;
  };
  /** The next occurrences after today, at most `PREVIEW_COUNT`, the latest first. */
  readonly upcoming: ReadonlyArray<PlannedOccurrence>;
  /** Every occurrence due by today, the latest first. */
  readonly past: ReadonlyArray<PlannedOccurrence>;
};

/** The longest gap between two occurrences of a rhythm, in days, with room for a shift. */
const PERIOD_DAYS = { weekly: 7, monthly: 31, yearly: 366 } as const;

/**
 * A planned payment's page: every occurrence from its start to today, the next ones to come, and
 * what was paid this year, each occurrence with its state today and the line that paid it.
 */
export const plannedPaymentPage = (owner: string, id: string) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const day = yield* today;

    const shown = yield* userData.transaction(owner, async (transaction) => {
      const payment = await foundIn(transaction, id);

      return payment === null
        ? null
        : {
            payment,
            skipped: await skippedOf(transaction, id),
            matches: await matchesIn(transaction, eq(plannedPaymentMatch.plannedPaymentId, id)),
          };
    });

    if (shown === null) {
      return yield* new PlannedPaymentNotFound({ plannedPaymentId: id });
    }

    const { isHoliday } = yield* holidaysOfUser(owner);
    const { payment } = shown;
    const { schedule } = payment;
    const ahead = (PREVIEW_COUNT + 1) * schedule.every * PERIOD_DAYS[schedule.rhythm];
    const span = { from: readableFrom(schedule), to: addDays(day, ahead) };

    const occurrences = occurrencesOf(payment, shown.skipped, shown.matches, span, isHoliday, day);

    return {
      today: day,
      payment,
      ...pageFigures(occurrences, day, payment.amount.currency),
    } satisfies PlannedPage;
  });

/**
 * The next occurrences of a schedule being typed, in the user's holidays' country, from today or
 * its start when later; its last one and how many in all when it ends (#282's create sheet).
 */
export const previewPlanned = (owner: string, schedule: Schedule) =>
  Effect.gen(function* () {
    const day = yield* today;
    const { isHoliday } = yield* holidaysOfUser(owner);

    return previewOf(schedule, day, isHoliday);
  });

/** A line that may be linked by hand to an occurrence, near its day (#282, "Link a line"). */
export type LinkableLine = {
  readonly id: string;
  readonly label: string;
  readonly bookedOn: string;
  /** What the line brought to the payment's kind, positive. */
  readonly amount: Money;
};

/** How many lines "Link a line" offers at most. */
const LINKABLE_MOST = 20;

/**
 * The lines `link` would take for the occurrence a day names: the user's counted lines on the
 * payment's account, going its kind's way, paying neither another occurrence nor a loan's
 * instalment, booked within twice its matching window of the due day; the nearest first.
 */
export const linkableLines = (owner: string, id: string, day: string) =>
  Effect.gen(function* () {
    const { isHoliday } = yield* holidaysOfUser(owner);

    return yield* onPayment(owner, id, async (transaction, payment) => {
      const occurrence = occurrenceOn(payment.schedule, day, isHoliday);

      if (occurrence === undefined) {
        return refuse("no_occurrence");
      }

      const reach = 2 * WINDOW_DAYS[payment.schedule.rhythm];

      const rows = await transaction
        .select({
          id: statementLine.id,
          label: statementLine.label,
          bookedOn: statementLine.bookedOn,
          amountMinor: statementLine.amountMinor,
        })
        .from(statementLine)
        .where(
          and(
            eq(statementLine.accountId, payment.account.id),
            eq(statementLine.state, "counted"),
            payment.kind === "expense"
              ? sql`${statementLine.amountMinor} < 0`
              : sql`${statementLine.amountMinor} > 0`,
            gte(statementLine.bookedOn, addDays(occurrence.dueOn, -reach)),
            lte(statementLine.bookedOn, addDays(occurrence.dueOn, reach)),
            sql`not exists (select 1 from ${plannedPaymentMatch} paid where paid.line_id = ${statementLine.id})`,
            sql`not exists (select 1 from ${loanInstalment} paid where paid.line_id = ${statementLine.id})`,
          ),
        );

      const distance = (bookedOn: string) =>
        Math.abs(Date.parse(bookedOn) - Date.parse(occurrence.dueOn));

      const planned = amountOn(payment, occurrence.occursOn).amount.minor;

      const lines = rows
        .toSorted(
          (a, b) =>
            distance(a.bookedOn) - distance(b.bookedOn) ||
            Math.abs(Math.abs(a.amountMinor) - planned) -
              Math.abs(Math.abs(b.amountMinor) - planned),
        )
        .slice(0, LINKABLE_MOST)
        .map((row): LinkableLine => ({
          id: row.id,
          label: row.label,
          bookedOn: row.bookedOn,
          amount: { minor: Math.abs(row.amountMinor), currency: payment.amount.currency },
        }));

      return Result.succeed({ occurrence, lines });
    });
  });
