import { statementLine } from "@gousset/db/schema/ledger";
import { asc, desc, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

// The order of the lines (docs/data-model.md, "Statement lines", "Order"): by the day booked, a
// day's credits before its debits, then by id, the order they were saved in. A statement gives no
// time of day that Gousset keeps, and may list a debit before the credit that funded it: with the
// credits first, no balance inside a day is lower than both its start and its end (#212). Every
// list of lines and every running balance reads this order, so that a page shows what another does.

/** Where a line stands in the order. */
export type LineKey = {
  readonly bookedOn: string;
  /** It takes money out: within a day, it comes after those that do not. */
  readonly outgoing: boolean;
  readonly id: string;
};

/** A line as the order reads it. */
export type OrderedLine = {
  readonly bookedOn: string;
  readonly amountMinor: number;
  readonly id: string;
};

export const keyOf = (line: OrderedLine): LineKey => ({
  bookedOn: line.bookedOn,
  outgoing: line.amountMinor < 0,
  id: line.id,
});

/** The order of two keys, oldest first. */
export function byKey(a: LineKey, b: LineKey): number {
  return (
    a.bookedOn.localeCompare(b.bookedOn) ||
    Number(a.outgoing) - Number(b.outgoing) ||
    a.id.localeCompare(b.id)
  );
}

/** The order of two lines, oldest first. */
export const byLineOrder = (a: OrderedLine, b: OrderedLine): number => byKey(keyOf(a), keyOf(b));

const outgoing = sql`(${statementLine.amountMinor} < 0)`;

/** `orderBy`'s terms, oldest first. */
export const OLDEST_FIRST = [
  asc(statementLine.bookedOn),
  asc(outgoing),
  asc(statementLine.id),
];

/** `orderBy`'s terms, newest first. */
export const NEWEST_FIRST = [
  desc(statementLine.bookedOn),
  desc(outgoing),
  desc(statementLine.id),
];

/** The lines before `key` in the order: older ones, where a page newest first goes on. */
export function olderThan(key: LineKey): SQL {
  return sql`(${statementLine.bookedOn}, ${outgoing}, ${statementLine.id}) < (${key.bookedOn}::date, ${key.outgoing}::boolean, ${key.id}::uuid)`;
}

/** The lines before the line `lineId` of the account `accountId`; none when it names none. */
export function olderThanLine(accountId: string, lineId: string): SQL {
  return sql`(${statementLine.bookedOn}, ${outgoing}, ${statementLine.id}) < (select cursor.booked_on, cursor.amount_minor < 0, cursor.id from statement_line cursor where cursor.id = ${lineId}::uuid and cursor.account_id = ${accountId}::uuid)`;
}
