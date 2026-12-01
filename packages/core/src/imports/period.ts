import { addDays } from "../balances";
import type { ReadStatement } from "./read";

// The days an import covers (#264; docs/data-model.md, "The period an import covers"): what its file
// declares, else its lines' first to last day, never past the day it was imported. A quiet
// account's statement reaches the day it was exported though its last line is months older: the
// monthly review reads how far an account's statements go from this.

/** The days an import covers; both `null` for a file with no line, no period and no balance. */
export type ImportPeriod = { readonly from: string | null; readonly to: string | null };

/** What the file does not say: the day it was imported, and whether it reaches that day. */
export type ImportDay = {
  /** `YYYY-MM-DD`, the day the import was made, in the server's time zone. */
  readonly importedOn: string;
  /**
   * The user said the file goes up to the day it was imported (a CSV profile's
   * `reachesImportDay`): a file that declares nothing then reaches it.
   */
  readonly reachesImportDay: boolean;
};

function earliest(days: ReadonlyArray<string | null>): string | null {
  return days.reduce<string | null>(
    (found, day) => (day !== null && (found === null || day < found) ? day : found),
    null,
  );
}

function latest(days: ReadonlyArray<string | null>): string | null {
  return days.reduce<string | null>(
    (found, day) => (day !== null && (found === null || day > found) ? day : found),
    null,
  );
}

/**
 * The period an import covers: from the earliest of the day the file says it starts, the day
 * after its opening balance and its first line, to the latest of the day it says it ends, its
 * closing balance's day and its last line, or the day it was imported when the user said the file
 * reaches it. A declared end covers no day to come: it stops at the day it was imported at the
 * latest (an OFX `DTEND` is often midnight the next day). What the file gives on a day is always
 * covered, its lines and its closing balance: a line booked ahead (a deferred card debit), and a
 * balance dated the user's day while the server's is still the day before. It never starts after
 * it ends. A file that declares nothing (QIF, CSV, a broker's operations) covers its lines' days.
 */
export function importPeriod(statement: ReadStatement, day: ImportDay): ImportPeriod {
  // A broker's file (v0.6) has no lines but its operations, each the day of a line.
  const days = [...(statement.operations ?? []), ...statement.lines].map((each) => each.bookedOn);
  const opening = statement.openingBalance;

  const declared = latest([
    statement.period?.to ?? null,
    day.reachesImportDay ? day.importedOn : null,
  ]);

  const capped = declared === null ? null : earliest([declared, day.importedOn]);
  const to = latest([capped, statement.balance?.on ?? null, ...days]);

  // Never after its end: a file with a closing balance alone covers its day, and an MT940 opening
  // balance dated on a statement's day with no line is the end of that day (README).
  const from = earliest([
    statement.period?.from ?? null,
    opening === null ? null : addDays(opening.on, 1),
    ...days,
    to,
  ]);

  return { from, to };
}
