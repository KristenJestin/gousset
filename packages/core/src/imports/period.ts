import { addDays } from "../balances";
import type { ReadStatement } from "./read";

// The days an import covers (#264; docs/data-model.md, "import"): what its file declares, else its
// lines' first to last day. A quiet account's statement reaches the day it was exported though its
// last line is months older: the monthly review reads how far an account's statements go from this.

/** The days an import covers; both `null` for a file with no line, no period and no balance. */
export type ImportPeriod = { readonly from: string | null; readonly to: string | null };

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
 * closing balance's day and its last line, never starting after it ends. A file that declares
 * neither (QIF, CSV) covers its lines' days.
 */
export function importPeriod(statement: ReadStatement): ImportPeriod {
  const days = statement.lines.map((line) => line.bookedOn);
  const opening = statement.openingBalance;

  const to = latest([statement.period?.to ?? null, statement.balance?.on ?? null, ...days]);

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
