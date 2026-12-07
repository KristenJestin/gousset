import {
  category,
  entry,
  entryPart,
  loanInstalment,
  statementLine,
} from "@gousset/db/schema/ledger";
import {
  plannedPayment,
  plannedPaymentAmount,
  plannedPaymentMatch,
  plannedPaymentRefusal,
  plannedPaymentSkip,
} from "@gousset/db/schema/planned";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import type { AnyColumn, SQL } from "drizzle-orm";
import { Schema } from "effect";

import type { EntryKind } from "../category-store";
import { addDays } from "../balances";
import { isId } from "../imports/rows";
import { classifyByMerchants } from "../merchants/default-classification";
import { merchantsOfLines } from "../merchants/line-merchant";
import { termsOn } from "./amounts";
import type { AmountHistory, EarlierAmount } from "./amounts";
import type { Tolerance } from "./declaration";
import { categoryOfMatch, matchOccurrences, mayBeLinked, mayPay } from "./matching";
import type { ExpectedOccurrence, MatchingLine } from "./matching";
import { WINDOW_DAYS, dueDayOf, occurrencesBetween } from "./occurrences";
import type { IsHoliday, Schedule } from "./occurrences";

// The lines that pay planned payments' occurrences (#279; docs/data-model.md, "v0.7: Planned
// payments"), as they are read and written: the matching run at the end of each import and when a
// payment is kept, the matches an edit leaves stale, and what a line paid. The decision is
// `./matching.ts`'s, pure.

/** What the matching reads of a planned payment. */
export type Payable = {
  readonly id: string;
  readonly accountId: string;
  readonly kind: EntryKind;
  /** Its amounts over time (#449): each occurrence expects the one of its own day. */
  readonly amounts: AmountHistory;
  readonly merchantId: string | null;
  readonly labelPattern: string | null;
  /** Its category, when it has one that is not archived. */
  readonly categoryId: string | null;
  readonly schedule: Schedule;
  readonly pausedSince: string | null;
};

/** The planned payments `where` selects, as the matching reads them. */
async function payablesIn(
  transaction: UserTransaction,
  where: SQL | undefined,
): Promise<ReadonlyArray<Payable>> {
  const rows = await transaction
    .select({
      id: plannedPayment.id,
      accountId: plannedPayment.accountId,
      kind: plannedPayment.kind,
      amountMinor: plannedPayment.amountMinor,
      tolerancePercent: plannedPayment.tolerancePercent,
      toleranceMinor: plannedPayment.toleranceMinor,
      earlier: earlierAmountsOf(plannedPayment.id),
      merchantId: plannedPayment.merchantId,
      labelPattern: plannedPayment.labelPattern,
      categoryId: category.id,
      rhythm: plannedPayment.rhythm,
      every: plannedPayment.every,
      dayRule: plannedPayment.dayRule,
      shift: plannedPayment.businessDayShift,
      startsOn: plannedPayment.startsOn,
      endsOn: plannedPayment.endsOn,
      count: plannedPayment.occurrenceCount,
      endedOn: plannedPayment.endedOn,
      pausedSince: plannedPayment.pausedSince,
    })
    .from(plannedPayment)
    .leftJoin(
      category,
      and(eq(category.id, plannedPayment.categoryId), isNull(category.archivedAt)),
    )
    .where(where)
    .orderBy(asc(plannedPayment.id));

  return rows.map((row) => ({
    id: row.id,
    accountId: row.accountId,
    kind: row.kind,
    amounts: {
      current: { amountMinor: row.amountMinor, tolerance: toleranceOf(row) },
      earlier: row.earlier,
    },
    merchantId: row.merchantId,
    labelPattern: row.labelPattern,
    categoryId: row.categoryId,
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
  }));
}

/** A tolerance as `planned_payment` keeps it. */
export function toleranceOf(row: {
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

const EarlierRows = Schema.Array(
  Schema.Struct({
    replacedOn: Schema.String,
    amountMinor: Schema.Number,
    tolerancePercent: Schema.NullOr(Schema.Number),
    toleranceMinor: Schema.NullOr(Schema.Number),
  }),
);

const decodeEarlier = Schema.decodeUnknownSync(EarlierRows);

/**
 * The earlier amounts of the planned payment whose id is `paymentId` (#449), by the day each was
 * replaced: one subquery, so that every read of a payment holds them.
 */
export const earlierAmountsOf = (paymentId: AnyColumn) =>
  sql`coalesce((select json_agg(json_build_object('replacedOn', earlier.replaced_on, 'amountMinor', earlier.amount_minor, 'tolerancePercent', earlier.tolerance_percent, 'toleranceMinor', earlier.tolerance_minor) order by earlier.replaced_on) from ${plannedPaymentAmount} earlier where earlier.planned_payment_id = ${paymentId}), '[]'::json)`.mapWith(
    (value): ReadonlyArray<EarlierAmount> =>
      decodeEarlier(value).map((each) => ({
        replacedOn: each.replacedOn,
        amountMinor: each.amountMinor,
        tolerance: toleranceOf(each),
      })),
  );

/** An occurrence of `payment` as the matching reads it, with the amount of its own day (#449). */
const expectedOf = (
  payment: Payable,
  occurrence: { readonly occursOn: string; readonly dueOn: string },
): ExpectedOccurrence => {
  const terms = termsOn(payment.amounts, occurrence.occursOn);

  return {
    paymentId: payment.id,
    occursOn: occurrence.occursOn,
    dueOn: occurrence.dueOn,
    rhythm: payment.schedule.rhythm,
    accountId: payment.accountId,
    kind: payment.kind,
    amountMinor: terms.amountMinor,
    tolerance: terms.tolerance,
    merchantId: payment.merchantId,
    labelPattern: payment.labelPattern,
  };
};

/**
 * The lines `where` selects that may pay an occurrence: counted, imported or entered by hand, one
 * expense (money out) or one income (money in) of their own, whole (not split, not linked into
 * another expense, no side of a transfer, which has no entry), paying neither a loan's instalment
 * nor an occurrence yet. The refunds linked to its expense do not count (#448): they change what it
 * costs, not which line paid. However the entry is classified: a line the user classified pays too,
 * and keeps its category.
 */
function payableLines(transaction: UserTransaction, where: SQL | undefined) {
  return transaction
    .select({
      id: statementLine.id,
      accountId: statementLine.accountId,
      bookedOn: statementLine.bookedOn,
      amountMinor: statementLine.amountMinor,
      label: statementLine.label,
      counterpartyName: statementLine.counterpartyName,
      entryId: entry.id,
      classifiedBy: entry.classifiedBy,
    })
    .from(statementLine)
    .innerJoin(
      entryPart,
      and(eq(entryPart.lineId, statementLine.id), eq(entryPart.role, "payment")),
    )
    .innerJoin(entry, eq(entry.id, entryPart.entryId))
    .where(
      and(
        eq(statementLine.state, "counted"),
        inArray(statementLine.source, ["import", "manual"]),
        sql`${entryPart.amountMinor} = abs(${statementLine.amountMinor})`,
        sql`${entry.kind} = (case when ${statementLine.amountMinor} < 0 then 'expense' else 'income' end)::entry_kind`,
        sql`not exists (select 1 from entry_part other where other.line_id = ${statementLine.id} and other.id <> ${entryPart.id})`,
        sql`not exists (select 1 from entry_part other where other.entry_id = ${entry.id} and other.role = 'payment' and other.id <> ${entryPart.id})`,
        sql`not exists (select 1 from ${loanInstalment} paid where paid.line_id = ${statementLine.id})`,
        sql`not exists (select 1 from ${plannedPaymentMatch} paid where paid.line_id = ${statementLine.id})`,
        where,
      ),
    );
}

type PayableLine = Awaited<ReturnType<typeof payableLines>>[number];

/** The lines as the matching reads them, each with who it paid or was paid by. */
async function matchingLinesOf(
  transaction: UserTransaction,
  lines: ReadonlyArray<PayableLine>,
): Promise<ReadonlyArray<MatchingLine>> {
  const { merchants } = await merchantsOfLines(transaction, lines);

  return lines.map((line) => ({
    id: line.id,
    accountId: line.accountId,
    bookedOn: line.bookedOn,
    amountMinor: line.amountMinor,
    merchantId: merchants.get(line.id)?.id ?? null,
    label: line.label,
  }));
}

/** Locks the lines among `lineIds` in one order, as every change of a line's expense does. */
async function lockLines(transaction: UserTransaction, lineIds: ReadonlyArray<string>) {
  if (lineIds.length > 0) {
    await transaction
      .select({ id: statementLine.id })
      .from(statementLine)
      .where(inArray(statementLine.id, [...lineIds]))
      .orderBy(asc(statementLine.id))
      .for("no key update");
  }
}

/**
 * The entry of a line that now pays an occurrence of `payment` takes its category, as a rule's
 * would, when it was classified by default (`categoryOfMatch`); it stays classified by default, and
 * no default moves it while the line pays (`classifyByMerchants` leaves it).
 */
async function takeCategory(
  transaction: UserTransaction,
  line: { readonly entryId: string; readonly classifiedBy: "default" | "rule" | "user" },
  categoryId: string | null,
) {
  const taken = categoryOfMatch(line.classifiedBy, categoryId);

  if (taken !== null) {
    await transaction
      .update(entry)
      .set({ categoryId: taken })
      .where(and(eq(entry.id, line.entryId), eq(entry.classifiedBy, "default")));
  }
}

/** The whole entry of each line among `lineIds`, as `payableLines` reads it; a split or linked one has none. */
async function entriesOfLines(transaction: UserTransaction, lineIds: ReadonlyArray<string>) {
  if (lineIds.length === 0) {
    return [];
  }

  return transaction
    .select({ lineId: entryPart.lineId, entryId: entry.id, classifiedBy: entry.classifiedBy })
    .from(entryPart)
    .innerJoin(entry, eq(entry.id, entryPart.entryId))
    .where(
      and(
        inArray(entryPart.lineId, [...lineIds]),
        eq(entryPart.role, "payment"),
        sql`not exists (select 1 from entry_part other where other.line_id = ${entryPart.lineId} and other.id <> ${entryPart.id})`,
        sql`not exists (select 1 from entry_part other where other.entry_id = ${entry.id} and other.role = 'payment' and other.id <> ${entryPart.id})`,
      ),
    );
}

/**
 * Puts the lines among `lineIds` back where they would be without the category `taken` that a
 * match gave their entries (#279): an entry still classified by default and still in `taken` goes
 * to its kind's fallback, then the merchant's default and the operation's category (`classifyByMerchants`)
 * take it from there; with none it stays uncategorised. An entry the user or a rule classified, or
 * one that was never moved, is left as it is. The matches of the lines must be deleted already.
 */
async function giveBack(
  transaction: UserTransaction,
  lineIds: ReadonlyArray<string>,
  taken: string | null,
) {
  if (lineIds.length === 0) {
    return;
  }

  if (taken !== null) {
    const entries = await entriesOfLines(transaction, lineIds);

    if (entries.length > 0) {
      await transaction
        .update(entry)
        .set({
          categoryId: sql`coalesce((select c.id from category c where c.is_fallback and c.kind = ${entry.kind}), ${entry.categoryId})`,
        })
        .where(
          and(
            inArray(
              entry.id,
              entries.map((each) => each.entryId),
            ),
            eq(entry.classifiedBy, "default"),
            eq(entry.categoryId, taken),
          ),
        );
    }
  }

  await classifyByMerchants(transaction, { lineIds });
}

/** The category `paymentId` holds, archived or not: the one its matches gave their entries. */
async function heldCategory(transaction: UserTransaction, paymentId: string) {
  const [held] = await transaction
    .select({ categoryId: plannedPayment.categoryId })
    .from(plannedPayment)
    .where(eq(plannedPayment.id, paymentId));

  return held?.categoryId ?? null;
}

/**
 * An edit changed `paymentId`'s category from `before`: each line it pays goes back where it would
 * be without the old one, then takes the new one over a classification by default, never over the
 * user's. `before` is read before the edit, the new one after.
 */
export async function retakeCategory(
  transaction: UserTransaction,
  paymentId: string,
  before: string | null,
): Promise<void> {
  const matches = await transaction
    .select({ lineId: plannedPaymentMatch.lineId })
    .from(plannedPaymentMatch)
    .where(eq(plannedPaymentMatch.plannedPaymentId, paymentId));

  const lineIds = matches.map((match) => match.lineId);

  await giveBack(transaction, lineIds, before);

  const [payment] = await payablesIn(transaction, eq(plannedPayment.id, paymentId));

  for (const own of await entriesOfLines(transaction, lineIds)) {
    await takeCategory(transaction, own, payment?.categoryId ?? null);
  }
}

/** What the matching of planned payments reads besides the database. */
export type MatchingDay = {
  /** Today: an occurrence due up to its window after it may be paid early. */
  readonly day: string;
  readonly isHoliday: IsHoliday;
};

/**
 * Matches the occurrences no line paid yet, of every planned payment of the user's (or of
 * `paymentId`'s alone), to the lines that pay them (`matchOccurrences`, `payableLines`): from each
 * payment's start to today and its window, neither skipped nor paused. A line found takes the
 * payment's category over a classification by default. The lines found are locked, then read again,
 * so that a change that took one meanwhile wins. Runs at the end of each import, after the rules,
 * the top-ups and the loans' instalments, in its transaction, and when a payment is kept. How many
 * matched.
 */
export async function matchPlannedIn(
  transaction: UserTransaction,
  owner: string,
  on: MatchingDay,
  paymentId?: string,
): Promise<number> {
  const payments = await payablesIn(
    transaction,
    paymentId === undefined ? undefined : eq(plannedPayment.id, paymentId),
  );

  if (payments.length === 0) {
    return 0;
  }

  const ids = payments.map((payment) => payment.id);

  const [skips, matched, refusals] = [
    await transaction
      .select({ id: plannedPaymentSkip.plannedPaymentId, occursOn: plannedPaymentSkip.occursOn })
      .from(plannedPaymentSkip)
      .where(inArray(plannedPaymentSkip.plannedPaymentId, ids)),
    await transaction
      .select({ id: plannedPaymentMatch.plannedPaymentId, occursOn: plannedPaymentMatch.occursOn })
      .from(plannedPaymentMatch)
      .where(inArray(plannedPaymentMatch.plannedPaymentId, ids)),
    await transaction
      .select({ id: plannedPaymentRefusal.plannedPaymentId, lineId: plannedPaymentRefusal.lineId })
      .from(plannedPaymentRefusal)
      .where(inArray(plannedPaymentRefusal.plannedPaymentId, ids)),
  ];

  const left = new Set([...skips, ...matched].map((each) => `${each.id}:${each.occursOn}`));

  const expected = payments.flatMap((payment) => {
    const window = WINDOW_DAYS[payment.schedule.rhythm];

    return occurrencesBetween(
      payment.schedule,
      addDays(payment.schedule.startsOn, -window),
      addDays(on.day, window),
      on.isHoliday,
    )
      .filter(
        (occurrence) =>
          !left.has(`${payment.id}:${occurrence.occursOn}`) &&
          (payment.pausedSince === null || occurrence.occursOn < payment.pausedSince),
      )
      .map((occurrence) => expectedOf(payment, occurrence));
  });

  const days = expected.map((occurrence) => occurrence.dueOn).toSorted();
  const [first] = days;
  const last = days.at(-1);

  if (first === undefined || last === undefined) {
    return 0;
  }

  const widest = Math.max(...Object.values(WINDOW_DAYS));

  const lines = await payableLines(
    transaction,
    and(
      inArray(statementLine.accountId, [...new Set(payments.map((payment) => payment.accountId))]),
      gte(statementLine.bookedOn, addDays(first, -widest)),
      lte(statementLine.bookedOn, addDays(last, widest)),
    ),
  );

  const matches = matchOccurrences(
    expected,
    await matchingLinesOf(transaction, lines),
    new Set(refusals.map((refusal) => `${refusal.id}:${refusal.lineId}`)),
  );

  if (matches.length === 0) {
    return 0;
  }

  const lineIds = matches.map((match) => match.lineId);

  await lockLines(transaction, lineIds);

  const still = await payableLines(transaction, inArray(statementLine.id, lineIds));
  let found = 0;

  for (const match of matches) {
    const payment = payments.find((each) => each.id === match.paymentId);
    const line = still.find((each) => each.id === match.lineId);

    if (payment === undefined || line === undefined) {
      continue;
    }

    const taken = await transaction
      .insert(plannedPaymentMatch)
      .values({
        userId: owner,
        plannedPaymentId: payment.id,
        occursOn: match.occursOn,
        lineId: line.id,
      })
      .onConflictDoNothing()
      .returning({ lineId: plannedPaymentMatch.lineId });

    if (taken.length > 0) {
      await takeCategory(transaction, line, payment.categoryId);
      found += 1;
    }
  }

  return found;
}

/**
 * Drops the matches of `paymentId` its edit leaves stale, before it is matched again: a match whose
 * occurrence is no longer one of the payment's, and a match the matching made whose line can no
 * longer pay it (its account, amount, merchant, pattern or window changed), each occurrence read with
 * the amount of its own day (#449): a new amount from a day leaves the matches before it. A line the user linked
 * is kept while its occurrence still is one and the line is still on the payment's account and goes
 * its kind's way. Each line freed goes back where it would be without the match. How many.
 */
export async function dropStaleMatches(
  transaction: UserTransaction,
  paymentId: string,
  isHoliday: IsHoliday,
): Promise<number> {
  const [payment] = await payablesIn(transaction, eq(plannedPayment.id, paymentId));

  const held = await transaction
    .select({
      occursOn: plannedPaymentMatch.occursOn,
      lineId: plannedPaymentMatch.lineId,
      byUser: plannedPaymentMatch.byUser,
      accountId: statementLine.accountId,
      bookedOn: statementLine.bookedOn,
      amountMinor: statementLine.amountMinor,
      label: statementLine.label,
      counterpartyName: statementLine.counterpartyName,
    })
    .from(plannedPaymentMatch)
    .innerJoin(statementLine, eq(statementLine.id, plannedPaymentMatch.lineId))
    .where(eq(plannedPaymentMatch.plannedPaymentId, paymentId));

  const days = held.map((match) => match.occursOn).toSorted();
  const [first] = days;
  const last = days.at(-1);

  if (payment === undefined || first === undefined || last === undefined) {
    return 0;
  }

  // An own day is the rhythm's and the day rule's alone; the due days, which a shift moves, are read
  // wide enough to hold every own day matched.
  const occurrences = new Map(
    occurrencesBetween(payment.schedule, addDays(first, -31), addDays(last, 31), isHoliday).map(
      (occurrence) => [occurrence.occursOn, occurrence],
    ),
  );

  const { merchants } = await merchantsOfLines(
    transaction,
    held.map((match) => ({ ...match, id: match.lineId })),
  );

  const stale = held.filter((match) => {
    const occurrence = occurrences.get(match.occursOn);

    if (occurrence === undefined) {
      return true;
    }

    // A link the user made stays while its occurrence is one and the line still fits the payment's
    // account and way; a match the matching made, while the line may still pay.
    if (match.byUser) {
      return !mayBeLinked(match, payment);
    }

    return !mayPay(
      {
        id: match.lineId,
        accountId: match.accountId,
        bookedOn: match.bookedOn,
        amountMinor: match.amountMinor,
        merchantId: merchants.get(match.lineId)?.id ?? null,
        label: match.label,
      },
      expectedOf(payment, occurrence),
    );
  });

  if (stale.length === 0) {
    return 0;
  }

  const lineIds = stale.map((match) => match.lineId);

  await transaction
    .delete(plannedPaymentMatch)
    .where(
      and(
        eq(plannedPaymentMatch.plannedPaymentId, paymentId),
        inArray(plannedPaymentMatch.lineId, lineIds),
      ),
    );

  await giveBack(transaction, lineIds, await heldCategory(transaction, paymentId));

  return stale.length;
}

/** Why a line cannot be linked to an occurrence of a payment. */
export type LinkRefusal = "line" | "line_taken" | "occurrence_paid";

/**
 * Links the line `lineId` to the occurrence of `paymentId` on `occursOn`, by the user's hand: the
 * line is the user's, counted, on the payment's account and going its kind's way, and pays neither
 * another occurrence nor a loan's instalment. Whatever its amount or day: the user knows. A refusal
 * of the pair is taken back; the line takes the payment's category over a classification by default,
 * as a match does. Null once linked, else why not.
 */
export async function linkLineIn(
  transaction: UserTransaction,
  owner: string,
  payment: { readonly id: string; readonly accountId: string; readonly kind: EntryKind },
  occursOn: string,
  lineId: string,
): Promise<LinkRefusal | null> {
  if (!isId(lineId)) {
    return "line";
  }

  await lockLines(transaction, [lineId]);

  const [line] = await transaction
    .select({
      accountId: statementLine.accountId,
      amountMinor: statementLine.amountMinor,
      state: statementLine.state,
      instalment: sql<boolean>`exists (select 1 from ${loanInstalment} paid where paid.line_id = ${statementLine.id})`,
      planned: sql<boolean>`exists (select 1 from ${plannedPaymentMatch} paid where paid.line_id = ${statementLine.id})`,
    })
    .from(statementLine)
    .where(eq(statementLine.id, lineId));

  if (line === undefined || line.state !== "counted" || !mayBeLinked(line, payment)) {
    return "line";
  }

  if (line.instalment || line.planned) {
    return "line_taken";
  }

  const linked = await transaction
    .insert(plannedPaymentMatch)
    .values({ userId: owner, plannedPaymentId: payment.id, occursOn, lineId, byUser: true })
    .onConflictDoNothing()
    .returning({ lineId: plannedPaymentMatch.lineId });

  // A change that came meanwhile took the occurrence or the line: the same two refusals as above.
  if (linked.length === 0) {
    const [paid] = await transaction
      .select({ lineId: plannedPaymentMatch.lineId })
      .from(plannedPaymentMatch)
      .where(
        and(
          eq(plannedPaymentMatch.plannedPaymentId, payment.id),
          eq(plannedPaymentMatch.occursOn, occursOn),
        ),
      );

    return paid === undefined ? "line_taken" : "occurrence_paid";
  }

  await transaction
    .delete(plannedPaymentRefusal)
    .where(
      and(
        eq(plannedPaymentRefusal.plannedPaymentId, payment.id),
        eq(plannedPaymentRefusal.lineId, lineId),
      ),
    );

  const [held] = await payablesIn(transaction, eq(plannedPayment.id, payment.id));

  // Its one entry of the whole line, as `payableLines` reads it; a split or linked line has none.
  const [own] = await transaction
    .select({ entryId: entry.id, classifiedBy: entry.classifiedBy })
    .from(entryPart)
    .innerJoin(entry, eq(entry.id, entryPart.entryId))
    .where(
      and(
        eq(entryPart.lineId, lineId),
        eq(entryPart.role, "payment"),
        sql`not exists (select 1 from entry_part other where other.line_id = ${lineId} and other.id <> ${entryPart.id})`,
        sql`not exists (select 1 from entry_part other where other.entry_id = ${entry.id} and other.role = 'payment' and other.id <> ${entryPart.id})`,
      ),
    );

  if (own !== undefined && held !== undefined) {
    await takeCategory(transaction, own, held.categoryId);
  }

  return null;
}

/**
 * Unlinks the line that paid the occurrence of `paymentId` on `occursOn`: the occurrence is unpaid
 * again (late once its window has passed), the pair is refused so that no matching links it again,
 * and the line goes back to its defaults. The line freed; null when none paid it.
 */
export async function unlinkLineIn(
  transaction: UserTransaction,
  owner: string,
  paymentId: string,
  occursOn: string,
): Promise<string | null> {
  const [match] = await transaction
    .delete(plannedPaymentMatch)
    .where(
      and(
        eq(plannedPaymentMatch.plannedPaymentId, paymentId),
        eq(plannedPaymentMatch.occursOn, occursOn),
      ),
    )
    .returning({ lineId: plannedPaymentMatch.lineId });

  if (match === undefined) {
    return null;
  }

  await transaction
    .insert(plannedPaymentRefusal)
    .values({ userId: owner, plannedPaymentId: paymentId, lineId: match.lineId })
    .onConflictDoNothing();

  await giveBack(transaction, [match.lineId], await heldCategory(transaction, paymentId));

  return match.lineId;
}

/** The planned payment and the occurrence a line paid (#279). */
export type LinePlanned = {
  readonly payment: {
    readonly id: string;
    readonly name: string;
    readonly kind: EntryKind;
    /**
     * What it plans for the occurrence paid (its amount of that day, #449), in minor units of the
     * line's currency, positive (#282: the gap said).
     */
    readonly amountMinor: number;
    readonly tolerance: Tolerance;
  };
  /** The occurrence's own day. */
  readonly occursOn: string;
  /** The day it was due: its own day moved off a weekend or a holiday, as the schedule says. */
  readonly dueOn: string;
  readonly byUser: boolean;
};

/** What each line among `lineIds` that paid an occurrence paid, by line: one read for them all. */
export async function plannedOfLines(
  transaction: UserTransaction,
  lineIds: ReadonlyArray<string>,
  isHoliday: IsHoliday,
): Promise<ReadonlyMap<string, LinePlanned>> {
  const ids = lineIds.filter(isId);

  if (ids.length === 0) {
    return new Map();
  }

  const rows = await transaction
    .select({
      lineId: plannedPaymentMatch.lineId,
      occursOn: plannedPaymentMatch.occursOn,
      byUser: plannedPaymentMatch.byUser,
      id: plannedPayment.id,
      name: plannedPayment.name,
      kind: plannedPayment.kind,
      amountMinor: plannedPayment.amountMinor,
      tolerancePercent: plannedPayment.tolerancePercent,
      toleranceMinor: plannedPayment.toleranceMinor,
      earlier: earlierAmountsOf(plannedPayment.id),
      rhythm: plannedPayment.rhythm,
      every: plannedPayment.every,
      dayRule: plannedPayment.dayRule,
      shift: plannedPayment.businessDayShift,
      startsOn: plannedPayment.startsOn,
      endsOn: plannedPayment.endsOn,
      count: plannedPayment.occurrenceCount,
      endedOn: plannedPayment.endedOn,
    })
    .from(plannedPaymentMatch)
    .innerJoin(plannedPayment, eq(plannedPayment.id, plannedPaymentMatch.plannedPaymentId))
    .where(inArray(plannedPaymentMatch.lineId, ids));

  return new Map(
    rows.map((row) => {
      const terms = termsOn(
        {
          current: { amountMinor: row.amountMinor, tolerance: toleranceOf(row) },
          earlier: row.earlier,
        },
        row.occursOn,
      );

      return [
        row.lineId,
        {
          payment: {
            id: row.id,
            name: row.name,
            kind: row.kind,
            amountMinor: terms.amountMinor,
            tolerance: terms.tolerance,
          },
          occursOn: row.occursOn,
          dueOn: dueDayOf(row, row.occursOn, isHoliday),
          byUser: row.byUser,
        },
      ] as const;
    }),
  );
}
