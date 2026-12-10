import { insertDefaultEntries } from "@gousset/db/entries";
import { category, entry, entryPart, statementLine } from "@gousset/db/schema/ledger";
import { transfer } from "@gousset/db/schema/transfers";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, eq, exists, inArray, isNull, notExists, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { insertDefaultSet } from "./default-categories";
import { classifyByMerchants } from "./merchants/default-classification";

// Every counted line with an amount has exactly one entry (#23; docs/data-model.md, v0.3): an
// expense when money leaves, an income when it comes in, in its kind's fallback category, with one
// payment part of the whole line, `classified_by = default`. Whatever writes lines calls these in
// the transaction that writes them, so that no transaction ever leaves a counted line without its
// entry: the import, as each chunk of lines is saved; undo, for the lines it counts again and the
// entries it leaves with no part. A line of no amount has no entry: there is nothing to classify.
// Nor has a side of a transfer (#26): it is the transfer, never an expense nor an income. Whatever
// pairs lines drops their entries in the transaction that pairs them, and whatever unpairs a line
// gives it its entry back. An entry is an expense or an income only while something pays it (#27):
// one left with refunds alone goes, and the lines of those refunds get their own entry back.

/**
 * Gives an entry to each line among `lineIds` that is `owner`'s, counted, has an amount, no part yet
 * and is no side of a transfer; a line that has one is left as it is, so a second call adds nothing.
 * A user with no category at all gets the English set first. An entry of a merchant with a default
 * category of its kind goes in it, still classified by default.
 */
export async function entriesForLines(
  transaction: UserTransaction,
  owner: string,
  lineIds: ReadonlyArray<string>,
): Promise<void> {
  if (lineIds.length === 0) {
    return;
  }

  const fallbacks = await transaction
    .select({ id: category.id })
    .from(category)
    .where(eq(category.isFallback, true))
    .limit(1);

  if (fallbacks.length === 0) {
    await insertDefaultSet(transaction, owner, "en");
  }

  await insertDefaultEntries(transaction, owner, lineIds);
  await classifyByMerchants(transaction, { lineIds });
}

/** A line taken out of an entry, and who paid it back when it was one of its refunds (#560). */
export type PartTaken = { readonly lineId: string; readonly merchantId: string | null };

/**
 * Gives the lines `taken` out of an entry, each given its own entry again just before, the merchant
 * their refund kept (#560): the one their own entry had before they were linked, a rule's or the
 * user's. Only the entry the line pays is given it: a line still a refund of an entry that stays (one
 * paid again meanwhile) gives that entry nothing. An entry that has a merchant already, or that is
 * classified, keeps what it has.
 */
export async function giveMerchantsBack(
  transaction: UserTransaction,
  taken: ReadonlyArray<PartTaken>,
): Promise<void> {
  for (const part of taken) {
    if (part.merchantId !== null) {
      await transaction
        .update(entry)
        .set({ merchantId: part.merchantId })
        .where(
          and(
            isNull(entry.merchantId),
            eq(entry.classifiedBy, "default"),
            inArray(
              entry.id,
              transaction
                .select({ id: entryPart.entryId })
                .from(entryPart)
                .where(and(eq(entryPart.lineId, part.lineId), eq(entryPart.role, "payment"))),
            ),
          ),
        );
    }
  }
}

/** `= any(…)` of these ids as one array parameter, however many (uuids hold no comma). */
const anyOf = (ids: ReadonlyArray<string>) =>
  sql`any(string_to_array(${ids.join(",")}, ',')::uuid[])`;

/** The parts an entry's refunds are checked against again, as they are when they are deleted. */
const counted = alias(entryPart, "counted");

/** A payment that left an entry: the entry, and the day its line was booked. */
export type PaymentGone = { readonly entryId: string; readonly bookedOn: string };

/** The payments the lines `lines` selects make, read before they leave their entries. */
export function paymentsOfLines(
  transaction: UserTransaction,
  lines: SQL,
): Promise<ReadonlyArray<PaymentGone>> {
  return transaction
    .select({ entryId: entryPart.entryId, bookedOn: statementLine.bookedOn })
    .from(entryPart)
    .innerJoin(statementLine, eq(statementLine.id, entryPart.lineId))
    .where(and(lines, eq(entryPart.role, "payment")));
}

/**
 * An entry happened on its first payment's day (docs/data-model.md, `entry.happened_on`): when the
 * payment that day came from leaves, the day moves to the next payment's. A day that no payment
 * that left gave is the user's, or its first payment's still, and stays.
 */
async function followFirstPayments(
  transaction: UserTransaction,
  gone: ReadonlyArray<PaymentGone>,
): Promise<void> {
  if (gone.length === 0) {
    return;
  }

  const entryIds = [...new Set(gone.map((each) => each.entryId))];

  // Two reads for every entry a change touched (an undone import touches many), the ids as one
  // array parameter: their days, and their first payment's day.
  const among = anyOf(entryIds);

  const left = await transaction
    .select({ id: entry.id, happenedOn: entry.happenedOn })
    .from(entry)
    .where(sql`${entry.id} = ${among}`);

  const firsts = await transaction
    .select({
      entryId: entryPart.entryId,
      first: sql<string>`min(${statementLine.bookedOn})::text`,
    })
    .from(entryPart)
    .innerJoin(statementLine, eq(statementLine.id, entryPart.lineId))
    .where(and(sql`${entryPart.entryId} = ${among}`, eq(entryPart.role, "payment")))
    .groupBy(entryPart.entryId);

  const firstOf = new Map(firsts.map((each) => [each.entryId, each.first]));

  for (const each of left) {
    const first = firstOf.get(each.id);

    const cameFromGone = gone.some(
      (payment) => payment.entryId === each.id && payment.bookedOn === each.happenedOn,
    );

    if (first !== undefined && cameFromGone && first > each.happenedOn) {
      await transaction.update(entry).set({ happenedOn: first }).where(eq(entry.id, each.id));
    }
  }
}

/**
 * Settles the user's entries after payments left them (`gone`: a line's deletion, a pairing, an
 * unlinking): an entry whose refunds now come to more than its payments loses its refunds, and an
 * entry left without a payment goes. An expense never costs less than nothing (docs/data-model.md,
 * #27). The lines of the refunds taken off are an expense or an income again on their own: each
 * gets its default entry back, in this same transaction. An entry left happens on its first
 * payment's day when its day came from a payment gone. How many entries went.
 */
export async function settleEntries(
  transaction: UserTransaction,
  owner: string,
  gone: ReadonlyArray<PaymentGone>,
): Promise<number> {
  await followFirstPayments(transaction, gone);

  const overRefunded = await transaction
    .select({ entryId: entryPart.entryId })
    .from(entryPart)
    .groupBy(entryPart.entryId)
    .having(
      sql`sum(case when ${entryPart.role} = 'payment' then ${entryPart.amountMinor} else -${entryPart.amountMinor} end) < 0`,
    );

  const overRefundedIds = overRefunded.map((each) => each.entryId);
  const refunded = anyOf(overRefundedIds);

  // The delete checks again that the refunds still pass the payments, in the same statement: a
  // payment added or a refund taken off by a transaction that committed since the read above keeps
  // the entry's refunds (#368). The check is bounded by the same ids, and read into an array, which
  // Postgres computes once: as a semi-join, row-level security made it expect one row and group the
  // parts again for each refund, 1,000 times for 1,000 entries.
  const stillOverRefunded = transaction
    .select({ entryId: counted.entryId })
    .from(counted)
    .where(sql`${counted.entryId} = ${refunded}`)
    .groupBy(counted.entryId)
    .having(
      sql`sum(case when ${counted.role} = 'payment' then ${counted.amountMinor} else -${counted.amountMinor} end) < 0`,
    );

  const refundsOff =
    overRefundedIds.length === 0
      ? []
      : await transaction
          .delete(entryPart)
          .where(
            and(
              sql`${entryPart.entryId} = ${refunded}`,
              eq(entryPart.role, "refund"),
              sql`${entryPart.entryId} = any(array(${stillOverRefunded}))`,
            ),
          )
          .returning({ lineId: entryPart.lineId, merchantId: entryPart.merchantId });

  // The entries with no payment, found by a set difference rather than an anti-join: row-level
  // security makes Postgres expect one row of the user's, and it walked every part of theirs for
  // each of their entries (#366). A difference is hashed or sorted, whatever the estimate; what
  // follows it is bounded by the entries it found.
  const unpaid = await transaction
    .select({ id: entry.id })
    .from(entry)
    .except(
      transaction
        .select({ id: entryPart.entryId })
        .from(entryPart)
        .where(eq(entryPart.role, "payment")),
    );

  const unpaidIds = unpaid.map((each) => each.id);
  const among = anyOf(unpaidIds);

  // Should one of these entries be paid meanwhile and stay, its lines keep their parts: giving them
  // their entry back checks that they have none, in its own statement.
  const freed =
    unpaidIds.length === 0
      ? []
      : await transaction
          .select({ lineId: entryPart.lineId, merchantId: entryPart.merchantId })
          .from(entryPart)
          .where(sql`${entryPart.entryId} = ${among}`);

  // The delete checks again that no payment holds the entry, in the same statement: one added since
  // the read above keeps it, and its parts. The check is bounded by the same ids, so that no plan
  // walks the user's parts for each entry.
  const dropped =
    unpaidIds.length === 0
      ? []
      : await transaction
          .delete(entry)
          .where(
            and(
              sql`${entry.id} = ${among}`,
              notExists(
                transaction
                  .select({ id: entryPart.id })
                  .from(entryPart)
                  .where(
                    and(
                      eq(entryPart.entryId, entry.id),
                      sql`${entryPart.entryId} = ${among}`,
                      eq(entryPart.role, "payment"),
                    ),
                  ),
              ),
            ),
          )
          .returning({ id: entry.id });

  await entriesForLines(transaction, owner, [
    ...refundsOff.map((part) => part.lineId),
    ...freed.map((part) => part.lineId),
  ]);

  await giveMerchantsBack(transaction, [...refundsOff, ...freed]);

  return dropped.length;
}

/**
 * Deletes the parts of every line of the user's that is a side of a transfer, then the entries left
 * the pairing leaves unsettled (`settleEntries`): a line just paired stops being an expense or an
 * income.
 */
export async function dropEntriesOfTransferSides(
  transaction: UserTransaction,
  owner: string,
): Promise<void> {
  const taken = await transaction
    .delete(entryPart)
    .where(
      exists(
        transaction
          .select({ id: transfer.id })
          .from(transfer)
          .where(
            or(eq(transfer.outLineId, entryPart.lineId), eq(transfer.inLineId, entryPart.lineId)),
          ),
      ),
    )
    .returning({ entryId: entryPart.entryId, lineId: entryPart.lineId, role: entryPart.role });

  const payments = taken.filter((part) => part.role === "payment");

  const days =
    payments.length === 0
      ? []
      : await transaction
          .select({ id: statementLine.id, bookedOn: statementLine.bookedOn })
          .from(statementLine)
          .where(
            inArray(
              statementLine.id,
              payments.map((part) => part.lineId),
            ),
          );

  const dayOf = new Map(days.map((line) => [line.id, line.bookedOn]));

  await settleEntries(
    transaction,
    owner,
    payments.flatMap((part) => {
      const bookedOn = dayOf.get(part.lineId);

      return bookedOn === undefined ? [] : [{ entryId: part.entryId, bookedOn }];
    }),
  );
}
