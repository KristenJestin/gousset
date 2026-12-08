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
  /** How many purchases (lines out) wait for the next debit. */
  readonly purchases: number;
  /**
   * The day after the last debit, or the first purchase waiting when it is older (booked between
   * the card's cut-off and its debit); null before the first debit.
   */
  readonly since: string | null;
  /** This month's purchases net of its refunds, its own lines from the 1st: negative when spent. */
  readonly month: Money;
  /** Its debits (lines in), newest first, the last three. */
  readonly debits: ReadonlyArray<CardDebit>;
};

/** The transfer that took a closed account's money out: its day, how much, and where it went. */
export type ClosingTransfer = {
  readonly day: string;
  /** What left, positive. */
  readonly amount: Money;
  /** The account it went to; null when that account is no longer the user's to name. */
  readonly to: { readonly id: string; readonly name: string } | null;
};

/** A closed account's first block: what is left on it, where its money went, its lines' span. */
export type AccountClosing = {
  /**
   * What is on it today, every line counted, one booked after its closing day included: positive
   * left on it, negative owed; an investment account's positions at their value with its cash
   * (#500) when known.
   */
  readonly left: Money;
  /** The transfer that took its money out, booked from a week before its closing on; null for none. */
  readonly out: ClosingTransfer | null;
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

/** A card's line, as its debits read it: the account of its transfer's other side, if it is one. */
type CardLine = Counted & { readonly otherSideAccountId: string | null };

/** What a card's debits are read against: its opening balance and the account it settles into. */
type CardFacts = {
  readonly openingBalanceMinor: number;
  readonly settlesIntoAccountId: string | null;
  readonly currency: string;
};

/**
 * Whether a card's line is its monthly debit: a transfer in from the current account it settles
 * into (docs/data-model.md), from any account while it names none. A line in that is no such
 * transfer (a refund) is the card's own, as its purchases are.
 */
const isDebit = (line: CardLine, settlesInto: string | null) =>
  line.amountMinor > 0 &&
  line.otherSideAccountId !== null &&
  (settlesInto === null || line.otherSideAccountId === settlesInto);

/**
 * How many of a card's own lines (oldest first) its debits paid: the longest run of its first lines
 * whose sum the debits, less the opening balance owed, paid to the cent; null when none does (a
 * debit paying part, a line missing), the lines then read by their day.
 */
function paidCount(own: ReadonlyArray<Counted>, paidMinor: number): number | null {
  let found: number | null = paidMinor === 0 ? 0 : null;
  let owedMinor = 0;

  for (const [index, line] of own.entries()) {
    owedMinor -= line.amountMinor;

    if (owedMinor === paidMinor) {
      found = index + 1;
    }
  }

  return found;
}

/**
 * A deferred card's debits from its lines (oldest first), its balance today and the 1st of today's
 * month. What is to be debited is its balance's opposite; the purchases waiting for it are its own
 * lines past those its debits paid, oldest first, so that a purchase made between the card's
 * cut-off and a debit booked days later counts in both; read by their day after the last debit
 * when the debits pay no run of them to the cent.
 */
export function cardDebitsOf(
  oldestFirst: ReadonlyArray<CardLine>,
  card: CardFacts,
  balanceMinor: number,
  monthFrom: string,
): CardDebits {
  const { currency } = card;
  const debits = oldestFirst.filter((line) => isDebit(line, card.settlesIntoAccountId));
  const own = oldestFirst.filter((line) => !isDebit(line, card.settlesIntoAccountId));
  const last = debits.at(-1);
  const debitedMinor = debits.reduce((sum, line) => sum + line.amountMinor, 0);
  const paid = paidCount(own, debitedMinor + card.openingBalanceMinor);

  const waiting =
    paid === null
      ? own.filter((line) => last === undefined || line.bookedOn > last.bookedOn)
      : own.slice(paid);

  const afterLast = last === undefined ? null : addDays(last.bookedOn, 1);
  const first = waiting.at(0)?.bookedOn;

  return {
    // `0 - x` rather than `-x`: a balance of zero owes zero, never "-0".
    toBeDebited: { minor: 0 - balanceMinor, currency },
    purchases: waiting.filter((line) => line.amountMinor < 0).length,
    since: afterLast === null || first === undefined || afterLast <= first ? afterLast : first,
    month: {
      minor: own
        .filter((line) => line.bookedOn >= monthFrom)
        .reduce((sum, line) => sum + line.amountMinor, 0),
      currency,
    },
    debits: debits
      .slice(-DEBITS)
      .toReversed()
      .map((line) => ({ day: line.bookedOn, amount: { minor: line.amountMinor, currency } })),
  };
}

/**
 * How long before its closing day a transfer out is still its closing one: the user may give the
 * day the bank closed it, after its money left. One booked after it (a day or two late) is too.
 */
const CLOSING_DAYS = 7;

/**
 * A closed account's closing figures, from its lines (oldest first, each with its transfer's other
 * side), its closing day, what is on it today and the user's accounts, which name where its money
 * went: the newest transfer out booked from `CLOSING_DAYS` before its closing day on.
 */
export function closingOf(
  oldestFirst: ReadonlyArray<CardLine>,
  closedOn: string,
  leftMinor: number,
  currency: string,
  accounts: ReadonlyArray<{ readonly id: string; readonly name: string }>,
): AccountClosing {
  const from = addDays(closedOn, -CLOSING_DAYS);

  const out = oldestFirst.findLast(
    (line) => line.amountMinor < 0 && line.otherSideAccountId !== null && line.bookedOn >= from,
  );

  const to = accounts.find((each) => each.id === out?.otherSideAccountId);

  return {
    left: { minor: leftMinor, currency },
    out:
      out === undefined
        ? null
        : {
            day: out.bookedOn,
            amount: { minor: 0 - out.amountMinor, currency },
            to: to === undefined ? null : { id: to.id, name: to.name },
          },
    lines: oldestFirst.length,
    first: oldestFirst.at(0)?.bookedOn ?? null,
    last: oldestFirst.at(-1)?.bookedOn ?? null,
  };
}
