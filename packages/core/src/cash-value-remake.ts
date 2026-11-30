import { accountBalance } from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, eq } from "drizzle-orm";

import { remakeBalanceLines } from "./balance-lines";

/**
 * After a line of an investment account was entered, corrected or deleted by hand: when the
 * account's cash has a value noted (#253, a life insurance's euro fund), the interest lines those
 * values make are made again in the same transaction (`./cash-value-lines`), since each one is the
 * value less the account's other lines booked before it. An account with none is left alone.
 */
export async function remakeIfCashValued(
  transaction: UserTransaction,
  owner: string,
  accountId: string,
): Promise<void> {
  const [valued] = await transaction
    .select({ id: accountBalance.id })
    .from(accountBalance)
    .where(and(eq(accountBalance.accountId, accountId), eq(accountBalance.cashOnly, true)))
    .limit(1);

  if (valued !== undefined) {
    await remakeBalanceLines(transaction, owner);
  }
}
