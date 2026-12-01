import {
  account,
  accountBalance,
  category,
  entry,
  entryPart,
  statementLine,
} from "@gousset/db/schema/ledger";
import { UserData } from "@gousset/db/user-data";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, asc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { Effect } from "effect";

import { balanceMovements } from "./balance-movements";
import { remakeCashValueLines } from "./cash-value-lines";
import { takeCategoryTurn } from "./category-turn";
import { entriesForLines, settleEntries } from "./entries";

// An account kept by its balance (#31; docs/data-model.md, v0.3, "Balance mode"): every noted
// balance makes one line (`source = balance`, its `balance_id`), the movement since the balance
// before it less the account's other lines booked in between (the transfers known, the lines
// entered by hand), and that line one expense or income in the account's chosen category. Whatever
// may change a movement (a balance noted, the account's settings, a side the app makes or deletes on
// it, an import or its undo) calls `remakeBalanceLines` in the transaction that changes it, so that
// no commit leaves a movement that disagrees with its balances; a boot job calls it once for every
// user, for the balances noted before v0.3. Its arithmetic is `./balance-movements`.

const summed = () =>
  sql<number>`coalesce(sum(${statementLine.amountMinor}), 0)::bigint`.mapWith(Number);

/** A movement line whose amount changed, with the amount it had. */
type Changed = {
  readonly id: string;
  readonly amountMinor: number;
  readonly wasMinor: number;
};

/** A movement line to make: one noted balance's. */
type Fresh = {
  readonly accountId: string;
  readonly balanceId: string;
  readonly bookedOn: string;
  readonly amountMinor: number;
};

/**
 * Makes the movement lines of the user's accounts agree with their noted balances, in `owner`'s
 * transaction, and their entries with the accounts' categories. Takes the user's turn among the
 * changes of the categories first (`./category-turn`), which also keeps two remakes of the user's
 * apart: a caller takes it at the start of its transaction, before any row lock.
 *
 * - An account kept by its balance gets one line per noted balance, booked on its day, with no
 *   label (the interface names it). A line whose amount changed is written again with its new
 *   amount; it keeps its entry, so that a classification by hand stays, while it goes the same way
 *   and is that entry's one part (#274), and gets a new entry otherwise. One whose amount did not
 *   change is left as it is. A movement of zero is a line of no amount, with no entry.
 * - An account kept by its lines has none: its lines made from balances are deleted, with their
 *   entries.
 * - An entry of a movement still classified by default goes to its account's category when that
 *   category is of the entry's kind and not archived, and back to its kind's fallback when the
 *   account has no category or one of the other kind. An archived category classifies nothing new
 *   and keeps what it has, as a merchant's default does.
 */
export async function remakeBalanceLines(
  transaction: UserTransaction,
  owner: string,
): Promise<void> {
  await takeCategoryTurn(transaction, owner);

  const accounts = await transaction
    .select({
      id: account.id,
      mode: account.mode,
      kind: account.kind,
      openingBalanceMinor: account.openingBalanceMinor,
    })
    .from(account);

  const kept = accounts.filter((each) => each.mode === "balance");

  // An investment account kept by its lines keeps the lines of its cash's values (#253), which
  // `remakeCashValueLines` makes below.
  const byLines = accounts.flatMap((each) =>
    each.mode === "lines" && each.kind !== "investment" ? [each.id] : [],
  );

  // A line's parts go with it (`on delete cascade`); the entries left with none go below.
  if (byLines.length > 0) {
    await transaction
      .delete(statementLine)
      .where(and(eq(statementLine.source, "balance"), inArray(statementLine.accountId, byLines)));
  }

  const touched: Array<string> = [];

  if (kept.length > 0) {
    const keptIds = kept.map((each) => each.id);

    const noted = await transaction
      .select({
        id: accountBalance.id,
        accountId: accountBalance.accountId,
        day: accountBalance.day,
        minor: accountBalance.balanceMinor,
      })
      .from(accountBalance)
      .where(
        and(
          eq(accountBalance.source, "noted"),
          // A value of an investment account's cash alone (#253) is none of its balances.
          eq(accountBalance.cashOnly, false),
          inArray(accountBalance.accountId, keptIds),
        ),
      )
      .orderBy(asc(accountBalance.day), asc(accountBalance.id));

    // The other counted lines, summed by account and day: only their sum between two noted
    // balances matters.
    const others = await transaction
      .select({
        accountId: statementLine.accountId,
        bookedOn: statementLine.bookedOn,
        amountMinor: summed(),
      })
      .from(statementLine)
      .where(
        and(
          inArray(statementLine.accountId, keptIds),
          eq(statementLine.state, "counted"),
          ne(statementLine.source, "balance"),
        ),
      )
      .groupBy(statementLine.accountId, statementLine.bookedOn);

    const made = await transaction
      .select({
        id: statementLine.id,
        balanceId: statementLine.balanceId,
        amountMinor: statementLine.amountMinor,
      })
      .from(statementLine)
      .where(and(eq(statementLine.source, "balance"), inArray(statementLine.accountId, keptIds)));

    const madeOf = new Map(made.map((line) => [line.balanceId, line]));
    const changed: Array<Changed> = [];
    const fresh: Array<Fresh> = [];

    for (const each of kept) {
      const balances = noted.filter((balance) => balance.accountId === each.id);

      const movements = balanceMovements(
        each.openingBalanceMinor,
        balances,
        others.filter((line) => line.accountId === each.id),
      );

      for (const [index, balance] of balances.entries()) {
        const amountMinor = movements[index]?.minor ?? 0;
        const line = madeOf.get(balance.id);

        if (line === undefined) {
          fresh.push({
            accountId: each.id,
            balanceId: balance.id,
            bookedOn: balance.day,
            amountMinor,
          });
        } else if (line.amountMinor !== amountMinor) {
          changed.push({ id: line.id, amountMinor, wasMinor: line.amountMinor });
        }
      }
    }

    for (const line of changed) {
      await transaction
        .update(statementLine)
        .set({ amountMinor: line.amountMinor })
        .where(eq(statementLine.id, line.id));
    }

    const keptEntries = new Set<string>();

    // A movement that changed but still goes the same way keeps its entry, and with it a
    // classification by hand (#274): its one part takes the new amount. A movement split by the
    // user, or whose entry has other parts, is made again below.
    for (const line of changed) {
      if (Math.sign(line.amountMinor) === Math.sign(line.wasMinor)) {
        const [part] = await transaction
          .update(entryPart)
          .set({ amountMinor: Math.abs(line.amountMinor) })
          .where(
            and(
              eq(entryPart.lineId, line.id),
              sql`(select count(*) from entry_part q where q.line_id = entry_part.line_id) = 1`,
              sql`(select count(*) from entry_part q where q.entry_id = entry_part.entry_id) = 1`,
            ),
          )
          .returning({ lineId: entryPart.lineId });

        if (part !== undefined) {
          keptEntries.add(part.lineId);
        }
      }
    }

    const changedIds = changed.flatMap((line) => (keptEntries.has(line.id) ? [] : [line.id]));

    // Any other movement that changed is an expense or an income of its new amount, maybe of the
    // other kind, or of none at zero: its entry is made again.
    if (changedIds.length > 0) {
      await transaction.delete(entryPart).where(inArray(entryPart.lineId, changedIds));
    }

    // Two remakes never run at once (the turn above): a line already made is no conflict.
    const inserted =
      fresh.length === 0
        ? []
        : await transaction
            .insert(statementLine)
            .values(
              fresh.map((line) => ({
                userId: owner,
                accountId: line.accountId,
                source: "balance" as const,
                balanceId: line.balanceId,
                bookedOn: line.bookedOn,
                amountMinor: line.amountMinor,
                label: "",
              })),
            )
            .onConflictDoNothing()
            .returning({ id: statementLine.id });

    touched.push(...changedIds, ...inserted.map((line) => line.id));
  }

  touched.push(...(await remakeCashValueLines(transaction, owner)));

  // A movement is never part of another line's expense (#27 refuses it), so no payment that left
  // dated one: only the entries left with none go.
  await settleEntries(transaction, owner, []);
  await entriesForLines(transaction, owner, touched);
  await placeBalanceEntries(transaction);
}

/**
 * Puts the entries of the movements still classified by default in their account's category, or
 * back in their kind's fallback (`remakeBalanceLines` says when). What it needs is read table by
 * table, each read bounded by the accounts or the ids before it, and joined here (#335): one update
 * joining the five tables let the planner, which row-level security leads to expect about one row
 * of the user's, read an account's lines again for each entry of theirs, past a second for 3,000
 * lines.
 */
async function placeBalanceEntries(transaction: UserTransaction): Promise<void> {
  const accounts = await transaction
    .select({ id: account.id, mode: account.mode, categoryId: account.balanceCategoryId })
    .from(account);

  if (accounts.length === 0) {
    return;
  }

  const accountIds = accounts.map((each) => each.id);

  const lines = await transaction
    .select({ id: statementLine.id, accountId: statementLine.accountId })
    .from(statementLine)
    .where(and(eq(statementLine.source, "balance"), inArray(statementLine.accountId, accountIds)));

  if (lines.length === 0) {
    return;
  }

  const lineIds = lines.map((line) => line.id);

  const parts = await transaction
    .select({ entryId: entryPart.entryId, lineId: entryPart.lineId })
    .from(entryPart)
    .where(inArray(entryPart.lineId, lineIds));

  if (parts.length === 0) {
    return;
  }

  const entryIds = [...new Set(parts.map((part) => part.entryId))];

  const entries = await transaction
    .select({ id: entry.id, kind: entry.kind, categoryId: entry.categoryId })
    .from(entry)
    .where(and(inArray(entry.id, entryIds), eq(entry.classifiedBy, "default")));

  if (entries.length === 0) {
    return;
  }

  const picked = accounts.flatMap((each) => (each.categoryId === null ? [] : [each.categoryId]));

  const categories = await transaction
    .select({
      id: category.id,
      kind: category.kind,
      archivedAt: category.archivedAt,
      isFallback: category.isFallback,
    })
    .from(category)
    .where(
      picked.length === 0
        ? eq(category.isFallback, true)
        : or(eq(category.isFallback, true), inArray(category.id, picked)),
    );

  const accountOf = new Map(accounts.map((each) => [each.id, each]));
  const lineOf = new Map(lines.map((line) => [line.id, line]));
  const entryOf = new Map(entries.map((each) => [each.id, each]));
  const categoryOf = new Map(categories.map((each) => [each.id, each]));
  const fallbackOf = new Map<string, string>();

  for (const each of categories) {
    if (each.isFallback) {
      fallbackOf.set(each.kind, each.id);
    }
  }

  // Each entry with the account of the movement it is a part of, and that account's category when
  // it is of the entry's kind.
  const placings = parts.flatMap((part) => {
    const paid = entryOf.get(part.entryId);
    const line = lineOf.get(part.lineId);
    const held = line === undefined ? undefined : accountOf.get(line.accountId);

    if (paid === undefined || held === undefined) {
      return [];
    }

    const chosen = held.categoryId === null ? undefined : categoryOf.get(held.categoryId);

    return [{ paid, mode: held.mode, chosen: chosen?.kind === paid.kind ? chosen : undefined }];
  });

  // Its account's category first, when not archived and the account is kept by its balance; then
  // its kind's fallback, when the account has no category of its kind. An archived category of its
  // kind keeps what it has.
  const placed = new Map(entries.map((each) => [each.id, each.categoryId]));

  for (const { paid, mode, chosen } of placings) {
    if (mode === "balance" && chosen !== undefined && chosen.archivedAt === null) {
      placed.set(paid.id, chosen.id);
    }
  }

  for (const { paid, chosen } of placings) {
    const fallback = fallbackOf.get(paid.kind);

    if (chosen === undefined && fallback !== undefined) {
      placed.set(paid.id, fallback);
    }
  }

  const movedTo = new Map<string, Array<string>>();

  for (const each of entries) {
    const categoryId = placed.get(each.id);

    if (categoryId === undefined || categoryId === each.categoryId) {
      continue;
    }

    const moved = movedTo.get(categoryId);

    if (moved === undefined) {
      movedTo.set(categoryId, [each.id]);
    } else {
      moved.push(each.id);
    }
  }

  // One update per category, by the entries' ids; written as before, `updated_at` left as it was.
  for (const [categoryId, ids] of movedTo) {
    await transaction.execute(
      sql`update entry set category_id = ${categoryId} where ${inArray(entry.id, ids)}`,
    );
  }
}

/**
 * The movement lines of every account of the user's made again from their noted balances
 * (`remakeBalanceLines`), in a transaction of their own: what the boot job runs, so that the
 * balances noted before v0.3 get theirs. Nothing changes once they agree.
 */
export const remakeEveryBalanceLine = (owner: string) =>
  Effect.gen(function* () {
    const userData = yield* UserData;

    yield* userData.transaction(owner, (transaction) => remakeBalanceLines(transaction, owner));
  });
