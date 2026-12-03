import { account, category, merchant } from "@gousset/db/schema/ledger";
import { plannedPayment, plannedPaymentSkip } from "@gousset/db/schema/planned";
import { UserData } from "@gousset/db/user-data";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, asc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect, Result } from "effect";

import { addDays } from "../balances";
import type { EntryKind } from "../category-store";
import { PlannedPaymentNotFound, PlannedPaymentRefused } from "../errors";
import { isId } from "../imports/rows";
import { institutionNameOf } from "../institutions/columns";
import type { LineAccount } from "../lines";
import type { Money } from "../month";
import { today } from "../today";
import { checkAccountChange, checkDeclaration, checkStart } from "./declaration";
import type { PlannedDeclaration, Tolerance } from "./declaration";
import { DEFAULT_HOLIDAY_COUNTRY, holidaysOf, isHolidayCountry } from "./holidays";
import { coveredByPause, occurrencesBetween, staleSkips, stateOf } from "./occurrences";
import type { IsHoliday, Occurrence, OccurrenceState, Schedule } from "./occurrences";

// Planned payments as they are kept and read (#278; docs/data-model.md, "v0.7: Planned payments"):
// the user's declarations, their occurrences computed on read in the user's holidays' country, a
// pause, an end and the occurrences skipped. Every row is the user's, through `UserData`. The
// matching of an occurrence to the line that paid it is #279's.

/** A planned payment's account: its name, its bank and its currency, the amount's. */
export type PlannedAccount = LineAccount & { readonly currency: string };

/** A planned payment as it is read. */
export type PlannedPayment = {
  readonly id: string;
  readonly name: string;
  readonly kind: EntryKind;
  readonly amount: Money;
  readonly tolerance: Tolerance;
  readonly account: PlannedAccount;
  readonly category: {
    readonly id: string;
    readonly name: string;
    readonly parentName: string | null;
  } | null;
  readonly merchant: { readonly id: string; readonly name: string } | null;
  readonly schedule: Schedule;
  readonly pausedSince: string | null;
  readonly endedOn: string | null;
};

/** An occurrence and its state on the day read. */
export type PlannedOccurrence = Occurrence & { readonly state: OccurrenceState };

/** The user's planned payments, each with its next occurrence still to come, if any. */
export type PlannedList = {
  readonly today: string;
  readonly country: string;
  readonly payments: ReadonlyArray<{
    readonly payment: PlannedPayment;
    readonly next: PlannedOccurrence | null;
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

/** What an edit changes: any field of the declaration, the others kept. */
export type PlannedChange = Partial<PlannedDeclaration>;

/** How far ahead the next occurrence of a list is looked for: past a yearly one's. */
const NEXT_WITHIN_DAYS = 13 * 31 * 12;

const parent = alias(category, "parent");

const rowsOf = (transaction: UserTransaction) =>
  transaction
    .select({
      id: plannedPayment.id,
      name: plannedPayment.name,
      kind: plannedPayment.kind,
      amountMinor: plannedPayment.amountMinor,
      tolerancePercent: plannedPayment.tolerancePercent,
      toleranceMinor: plannedPayment.toleranceMinor,
      accountId: account.id,
      accountName: account.name,
      institution: institutionNameOf(account.institutionId),
      currency: account.currency,
      categoryId: category.id,
      categoryName: category.name,
      parentName: parent.name,
      merchantId: merchant.id,
      merchantName: merchant.name,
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

type Row = Awaited<ReturnType<typeof rowsOf>>[number];

function toleranceOf(row: {
  readonly tolerancePercent: number | null;
  readonly toleranceMinor: number | null;
}): Tolerance {
  if (row.tolerancePercent !== null) {
    return { kind: "percent", percent: row.tolerancePercent };
  }

  return row.toleranceMinor === null
    ? { kind: "exact" }
    : { kind: "amount", minor: row.toleranceMinor };
}

function paymentOf(row: Row): PlannedPayment {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    amount: { minor: row.amountMinor, currency: row.currency },
    tolerance: toleranceOf(row),
    account: {
      id: row.accountId,
      name: row.accountName,
      institution: row.institution,
      currency: row.currency,
    },
    category:
      row.categoryId === null || row.categoryName === null
        ? null
        : { id: row.categoryId, name: row.categoryName, parentName: row.parentName },
    merchant:
      row.merchantId === null || row.merchantName === null
        ? null
        : { id: row.merchantId, name: row.merchantName },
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
const countryOf = (owner: string) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const country = yield* userData.holidayCountryOf(owner);

    return country !== null && (yield* isHolidayCountry(country))
      ? country
      : DEFAULT_HOLIDAY_COUNTRY;
  });

/** The user's country and its public holidays. */
const holidaysOfUser = (owner: string) =>
  Effect.gen(function* () {
    const country = yield* countryOf(owner);

    return { country, isHoliday: yield* holidaysOf(country) };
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

/** The occurrences of a payment due in a span, each with its state on `day`. */
function occurrencesOf(
  payment: PlannedPayment,
  skipped: ReadonlySet<string>,
  span: { readonly from: string; readonly to: string },
  isHoliday: IsHoliday,
  day: string,
): ReadonlyArray<PlannedOccurrence> {
  const marks = { skipped, pausedSince: payment.pausedSince };

  return occurrencesBetween(payment.schedule, span.from, span.to, isHoliday).map((occurrence) => ({
    ...occurrence,
    state: stateOf(occurrence, marks, day),
  }));
}

/** Every planned payment of the user's, by name, each with its next occurrence still to come. */
export const plannedPayments = (owner: string) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const day = yield* today;
    const { country, isHoliday } = yield* holidaysOfUser(owner);

    const { rows, skips } = yield* userData.transaction(owner, async (transaction) => ({
      rows: await rowsOf(transaction).orderBy(asc(plannedPayment.name), asc(plannedPayment.id)),
      skips: await transaction
        .select({ id: plannedPaymentSkip.plannedPaymentId, occursOn: plannedPaymentSkip.occursOn })
        .from(plannedPaymentSkip),
    }));

    const span = { from: day, to: addDays(day, NEXT_WITHIN_DAYS) };

    const payments = rows.map((row) => {
      const payment = paymentOf(row);

      const skipped = new Set(
        skips.filter((skip) => skip.id === row.id).map((each) => each.occursOn),
      );

      const next =
        occurrencesOf(payment, skipped, span, isHoliday, day).find(
          (occurrence) => occurrence.state === "to_come",
        ) ?? null;

      return { payment, next };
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

      return payment === null ? null : { payment, skipped: await skippedOf(transaction, id) };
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
      occurrences: occurrencesOf(read.payment, read.skipped, { from, to }, isHoliday, day),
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

/** Keeps a new planned payment, checked first; its id. */
export const createPlannedPayment = (owner: string, declared: PlannedDeclaration) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const checked = yield* Effect.fromResult(checkDeclaration(declared));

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

      return Result.succeed(row.id);
    });

    return yield* Effect.fromResult(made);
  });

/**
 * Changes a planned payment: the fields given, the others kept, the whole checked again. Moved to an
 * account of another currency, it needs a new amount (the held one is in the old currency's minor
 * units); its first day cannot come after the day it was paused or ended; and the skips the new
 * days leave pointing at no occurrence are dropped (`staleSkips`).
 */
export const editPlannedPayment = (owner: string, id: string, change: PlannedChange) =>
  onPayment(owner, id, async (transaction, payment) => {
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
    }

    await transaction
      .update(plannedPayment)
      .set(columnsOf(checked.success))
      .where(eq(plannedPayment.id, id));

    const declared = checked.success;

    const stale = staleSkips(
      payment.schedule,
      {
        ...payment.schedule,
        rhythm: declared.rhythm,
        every: declared.every,
        dayRule: declared.dayRule,
        shift: declared.shift,
        startsOn: declared.startsOn,
        endsOn: declared.endsOn,
        count: declared.count,
      },
      await skippedOf(transaction, id),
    );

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

    return Result.succeed(id);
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

/**
 * The occurrence a day names: the one whose own day or due day it is. Searched a month around it,
 * since a shift moves a due day a few days at most.
 */
function occurrenceOn(
  payment: PlannedPayment,
  day: string,
  isHoliday: IsHoliday,
): Occurrence | undefined {
  return occurrencesBetween(payment.schedule, addDays(day, -31), addDays(day, 31), isHoliday).find(
    (each) => each.occursOn === day || each.dueOn === day,
  );
}

/**
 * Skips the occurrence a day names (its own day or its due day), or takes the skip back (`skip`
 * false): its own day.
 */
export const skipOccurrence = (owner: string, id: string, day: string, skip: boolean) =>
  Effect.gen(function* () {
    const { isHoliday } = yield* holidaysOfUser(owner);

    return yield* onPayment(owner, id, async (transaction, payment) => {
      const occurrence = occurrenceOn(payment, day, isHoliday);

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
