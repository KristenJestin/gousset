import type { AccountGroup } from "@gousset/core/account-values";
import type { Money } from "@gousset/ui/lib/money";

// What the accounts page says of a bank's group (#209) beyond its net total, which the server gives:
// each side when the bank both holds money and lends it, and whether all of it is of restricted use.

/** What a bank group's heading reads of each of its accounts. */
type BankAccount = {
  readonly group: AccountGroup;
  readonly balance: { readonly minor: number; readonly currency: string };
};

/** What a bank holds and what is owed to it, one amount per currency each, never converted. */
export type BankSides = { held: ReadonlyArray<Money>; owed: ReadonlyArray<Money> };

/** One total per currency, never converted, by code. */
function totalsOf(amounts: ReadonlyArray<BankAccount["balance"]>): ReadonlyArray<Money> {
  const totals = new Map<string, number>();

  for (const amount of amounts) {
    totals.set(amount.currency, (totals.get(amount.currency) ?? 0) + amount.minor);
  }

  return [...totals]
    .map(([currency, minor]) => ({ minor, currency }))
    .toSorted((a, b) => a.currency.localeCompare(b.currency));
}

/**
 * Each side of a bank that holds money and lends it too (a current account and a loan): what its
 * accounts hold, and what its loans owe. Undefined when it does only one of the two.
 */
export function bankSides(accounts: ReadonlyArray<BankAccount>): BankSides | undefined {
  const held: Array<BankAccount["balance"]> = [];
  const owed: Array<BankAccount["balance"]> = [];

  for (const account of accounts) {
    (account.group === "owed" ? owed : held).push(account.balance);
  }

  return held.length === 0 || owed.length === 0
    ? undefined
    : { held: totalsOf(held), owed: totalsOf(owed) };
}

/** Every account of the bank is of restricted use (a meal voucher card's issuer). */
export function allRestricted(accounts: ReadonlyArray<BankAccount>): boolean {
  return accounts.length > 0 && accounts.every((account) => account.group === "restricted");
}
