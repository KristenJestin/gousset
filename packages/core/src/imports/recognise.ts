import { namedNumber } from "./learn";
import type { ReadStatement } from "./read";

type Candidate = {
  readonly currency: string;
  readonly iban: string | null;
  readonly number: string | null;
};

/**
 * The account a file names, when exactly one of `accounts` is it, among those in the file's
 * `currency` only (#461): some banks keep several currencies under one IBAN, and a file whose IBAN or
 * number only an account of another currency has waits for the user's choice. Its IBAN is looked for
 * first, then its number.
 */
export function recognisedAmong<A extends Candidate>(
  named: ReadStatement["account"],
  currency: string,
  accounts: ReadonlyArray<A>,
): A | undefined {
  const inCurrency = accounts.filter((each) => each.currency === currency);
  const iban = named?.iban ?? null;
  const byIban = iban === null ? undefined : inCurrency.find((each) => each.iban === iban);

  if (byIban !== undefined) {
    return byIban;
  }

  const number = namedNumber(named);

  if (number === null) {
    return undefined;
  }

  // A number is unique only with its bank: two accounts with it, and the user chooses.
  const [first, second] = inCurrency.filter((each) => each.number === number);

  return second === undefined ? first : undefined;
}
