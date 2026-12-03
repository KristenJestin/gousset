import { KEPT_APART } from "./account-values";
import { account, entry, entryPart, statementLine } from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, eq, inArray, ne, notExists, notInArray, or, sql } from "drizzle-orm";

// A balance noted on an investment account kept by its balance makes a change in value (#270),
// and on a loan the debt changing (#285; docs/data-model.md, "Balance mode"): its line and its
// entry are stored as any movement's, and what sums incomes and expenses (the month, the
// categories, the benchmarks) leaves them out on read.

/**
 * Whether a line of this source on an account of this kind is a change in value, for a line
 * already read (#411): the one rule `notAValueLine` and `notAValueEntry` ask the database for.
 */
export const isValueMovement = (source: string, kind: string) =>
  source === "balance" && KEPT_APART.some((kept) => kept === kind);

/** A line that is no change in value, in a query that joins `statement_line` and its `account`. */
export const notAValueLine = () =>
  or(ne(statementLine.source, "balance"), notInArray(account.kind, [...KEPT_APART]));

/** An entry that is no change in value, in a query on `entry`. */
export const notAValueEntry = (transaction: UserTransaction) =>
  notExists(
    transaction
      .select({ one: sql`1` })
      .from(entryPart)
      .innerJoin(statementLine, eq(statementLine.id, entryPart.lineId))
      .innerJoin(account, eq(account.id, statementLine.accountId))
      .where(
        and(
          eq(entryPart.entryId, entry.id),
          eq(statementLine.source, "balance"),
          inArray(account.kind, [...KEPT_APART]),
        ),
      ),
  );
