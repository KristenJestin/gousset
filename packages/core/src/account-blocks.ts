import { addDays } from "./balances";
import type { Money } from "./month";

// What an account's page heads with, by kind (#509; docs/prototypes/1.0/02-account.html): its
// lines counted by month for the folds, a card's debits, what a closed account held when it
// closed. Pure: `showAccount` reads the lines, these count them.

/** A counted line, as these read it: its day and amount. */
type Counted = { readonly bookedOn: string; readonly amountMinor: number };

/** The counted lines of one month: how many, and their sum. */
export type AccountMonth = {
  /** `YYYY-MM`. */
  readonly month: string;
  readonly lines: number;
  readonly net: Money;
};

/** A deferred card's monthly debit by its current account: the day and what it paid. */
export type CardDebit = { readonly day: string; readonly amount: Money };

/** A deferred card's first block: what its current account will pay, and what it paid before. */
export type CardDebits = {
  /** What the card owes today, its balance's opposite: what the next debit pays. */
  readonly toBeDebited: Money;
  /** How many purchases (lines out) since the last debit, or ever without one. */
  readonly purchases: number;
  /** The day after the last debit; null before the first. */
  readonly since: string | null;
  /** Its debits (lines in), newest first, the last three. */
  readonly debits: ReadonlyArray<CardDebit>;
};

/** A closed account's first block: what was on it when it closed, and how far its lines go. */
export type AccountClosing = {
  readonly balance: Money;
  readonly lines: number;
  /** The first and last days of its lines; null with none. */
  readonly first: string | null;
  readonly last: string | null;
};

/** How many debits a card's block gives: the last one, and the two before. */
const DEBITS = 3;

/** The months of `lines` (any order), newest first, each with its count and its sum. */
export function monthsOf(
  lines: ReadonlyArray<Counted>,
  currency: string,
): ReadonlyArray<AccountMonth> {
  const months = new Map<string, { lines: number; minor: number }>();

  for (const line of lines) {
    const month = line.bookedOn.slice(0, 7);
    const counted = months.get(month) ?? { lines: 0, minor: 0 };

    counted.lines += 1;
    counted.minor += line.amountMinor;
    months.set(month, counted);
  }

  return [...months]
    .toSorted(([a], [b]) => b.localeCompare(a))
    .map(([month, counted]) => ({
      month,
      lines: counted.lines,
      net: { minor: counted.minor, currency },
    }));
}

/**
 * A deferred card's debits from its lines (oldest first) and its balance today: a line in is its
 * current account's debit (docs/data-model.md: the monthly debit is a transfer in), a line out a
 * purchase.
 */
export function cardDebitsOf(
  oldestFirst: ReadonlyArray<Counted>,
  balanceMinor: number,
  currency: string,
): CardDebits {
  const debits = oldestFirst.filter((line) => line.amountMinor > 0);
  const last = debits.at(-1);

  const purchases = oldestFirst.filter(
    (line) => line.amountMinor < 0 && (last === undefined || line.bookedOn > last.bookedOn),
  );

  return {
    // `0 - x` rather than `-x`: a balance of zero owes zero, never "-0".
    toBeDebited: { minor: 0 - balanceMinor, currency },
    purchases: purchases.length,
    since: last === undefined ? null : addDays(last.bookedOn, 1),
    debits: debits
      .slice(-DEBITS)
      .toReversed()
      .map((line) => ({ day: line.bookedOn, amount: { minor: line.amountMinor, currency } })),
  };
}

/** A closed account's closing figures, from its lines (oldest first) and its balance that day. */
export function closingOf(
  oldestFirst: ReadonlyArray<Counted>,
  balanceMinor: number,
  currency: string,
): AccountClosing {
  return {
    balance: { minor: balanceMinor, currency },
    lines: oldestFirst.length,
    first: oldestFirst.at(0)?.bookedOn ?? null,
    last: oldestFirst.at(-1)?.bookedOn ?? null,
  };
}
