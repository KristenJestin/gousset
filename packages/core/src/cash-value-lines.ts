import { account, accountBalance, entryPart, statementLine } from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, asc, eq, inArray, ne, or, sql } from "drizzle-orm";

import { balanceMovements } from "./balance-movements";

// The cash of an investment account kept by its lines, valued by hand (#253; docs/data-model.md,
// v0.6, "Envelopes"): a life insurance contract's euro fund has no ISIN and no daily price, and its
// cash is that fund. Each value noted (`account_balance.cash_only`) makes one line, as a balance
// noted on an account kept by its balance does (`./balance-lines`, whose arithmetic it shares): the
// value less the one before it (the opening balance before the first), less the account's other
// lines booked in between. That line is the fund's interest. `remakeBalanceLines` calls this in the
// same transaction, so that whatever changes a movement changes these too.

const summed = () =>
  sql<number>`coalesce(sum(${statementLine.amountMinor}), 0)::bigint`.mapWith(Number);

/**
 * Makes the lines of the cash values noted on the user's investment accounts kept by their lines
 * agree with them, in `owner`'s transaction (the caller holds the user's turn). A line whose amount
 * changed is written again, its entry's parts taken away so that it gets a new one; a line made
 * from a balance noted while the account was kept by its balance is deleted: that balance was the
 * whole account's, not its cash's. Gives the lines written, whose entries the caller makes.
 */
export async function remakeCashValueLines(
  transaction: UserTransaction,
  owner: string,
): Promise<ReadonlyArray<string>> {
  // A value of the cash makes a line only on an investment account kept by its lines: one noted
  // there, the account since kept by its balance (or made another kind), makes none.
  const elsewhere = await transaction
    .select({ id: statementLine.id })
    .from(statementLine)
    .innerJoin(accountBalance, eq(accountBalance.id, statementLine.balanceId))
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .where(
      and(
        eq(accountBalance.cashOnly, true),
        or(ne(account.mode, "lines"), ne(account.kind, "investment")),
      ),
    );

  const elsewhereIds = elsewhere.map((line) => line.id);

  if (elsewhereIds.length > 0) {
    await transaction.delete(statementLine).where(inArray(statementLine.id, elsewhereIds));
  }

  const accounts = await transaction
    .select({ id: account.id, openingBalanceMinor: account.openingBalanceMinor })
    .from(account)
    .where(and(eq(account.mode, "lines"), eq(account.kind, "investment")));

  if (accounts.length === 0) {
    return [];
  }

  const ids = accounts.map((each) => each.id);

  const values = await transaction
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
        eq(accountBalance.cashOnly, true),
        inArray(accountBalance.accountId, ids),
      ),
    )
    .orderBy(asc(accountBalance.day), asc(accountBalance.id));

  const made = await transaction
    .select({
      id: statementLine.id,
      balanceId: statementLine.balanceId,
      amountMinor: statementLine.amountMinor,
    })
    .from(statementLine)
    .where(and(eq(statementLine.source, "balance"), inArray(statementLine.accountId, ids)));

  const valueIds = new Set(values.map((value) => value.id));

  const stale = made.flatMap((line) =>
    line.balanceId !== null && valueIds.has(line.balanceId) ? [] : [line.id],
  );

  // A line's parts go with it (`on delete cascade`); the caller settles the entries left with none.
  if (stale.length > 0) {
    await transaction.delete(statementLine).where(inArray(statementLine.id, stale));
  }

  if (values.length === 0) {
    return [];
  }

  const others = await transaction
    .select({
      accountId: statementLine.accountId,
      bookedOn: statementLine.bookedOn,
      amountMinor: summed(),
    })
    .from(statementLine)
    .where(
      and(
        inArray(statementLine.accountId, ids),
        eq(statementLine.state, "counted"),
        ne(statementLine.source, "balance"),
      ),
    )
    .groupBy(statementLine.accountId, statementLine.bookedOn);

  const madeOf = new Map(made.map((line) => [line.balanceId, line]));
  const changed: Array<{ readonly id: string; readonly amountMinor: number }> = [];

  const fresh: Array<{
    readonly accountId: string;
    readonly balanceId: string;
    readonly bookedOn: string;
    readonly amountMinor: number;
  }> = [];

  for (const each of accounts) {
    const own = values.filter((value) => value.accountId === each.id);

    const movements = balanceMovements(
      each.openingBalanceMinor,
      own,
      others.filter((line) => line.accountId === each.id),
    );

    for (const [index, value] of own.entries()) {
      const amountMinor = movements[index]?.minor ?? 0;
      const line = madeOf.get(value.id);

      if (line === undefined) {
        fresh.push({ accountId: each.id, balanceId: value.id, bookedOn: value.day, amountMinor });
      } else if (line.amountMinor !== amountMinor) {
        changed.push({ id: line.id, amountMinor });
      }
    }
  }

  for (const line of changed) {
    await transaction
      .update(statementLine)
      .set({ amountMinor: line.amountMinor })
      .where(eq(statementLine.id, line.id));
  }

  const changedIds = changed.map((line) => line.id);

  if (changedIds.length > 0) {
    await transaction.delete(entryPart).where(inArray(entryPart.lineId, changedIds));
  }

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

  return [...changedIds, ...inserted.map((line) => line.id)];
}
