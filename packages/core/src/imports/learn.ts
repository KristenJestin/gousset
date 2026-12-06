import { compactIban, isIban } from "../account-values";
import type { ReadStatement } from "./read";

// What an account learns from a file the user gave it (#458), so that the next file naming the
// same account goes to it alone.

/**
 * What the account keeps of the account a file names, or the other account that has the file's IBAN
 * already, in which case it keeps nothing: the file is that account's, or was given the wrong one.
 */
export type Learned = { readonly keeps: Identifiers } | { readonly heldBy: string };

/** What an account is recognised by, those it takes only. */
type Identifiers = { iban?: string; number?: string };

/**
 * The account number a file names, trimmed, or `null` for none: read the same way to recognise an
 * account as to keep it.
 */
export function namedNumber(named: ReadStatement["account"]): string | null {
  const number = named?.number?.trim() ?? "";

  return number === "" ? null : number;
}

/**
 * What the account `into` learns from a file naming `named`, `accounts` being all the user's. An
 * IBAN is kept only when its check digits hold: a domestic number may be shaped as one. A number
 * that is the IBAN itself (an OFX `ACCTID`) is kept once, as the IBAN.
 */
export function learnedFrom(
  named: ReadStatement["account"],
  into: string,
  accounts: ReadonlyArray<{ readonly id: string; readonly iban: string | null }>,
): Learned {
  const written = named?.iban ?? null;
  const iban = written !== null && isIban(written) ? written : null;
  const holder = accounts.find((each) => each.id !== into && iban !== null && each.iban === iban);

  if (holder !== undefined) {
    return { heldBy: holder.id };
  }

  const keeps: Identifiers = {};
  const number = namedNumber(named);

  if (iban !== null) {
    keeps.iban = iban;
  }

  if (number !== null && compactIban(number) !== iban) {
    keeps.number = number;
  }

  return { keeps };
}
