import { account, entry, entryPart, statementLine } from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, eq, ne, notExists, or, sql } from "drizzle-orm";

// A balance noted on an investment account kept by its balance makes a change in value (#270;
// docs/data-model.md, "Balance mode"): its line and its entry are stored as any movement's, and
// what sums incomes and expenses (the month, the categories, the benchmarks) leaves them out on
// read.

/** A line that is no change in value, in a query that joins `statement_line` and its `account`. */
export const notAValueLine = () =>
  or(ne(statementLine.source, "balance"), ne(account.kind, "investment"));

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
          eq(account.kind, "investment"),
        ),
      ),
  );
