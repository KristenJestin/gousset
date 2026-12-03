import { nameKey } from "./labels";
import type { MerchantKey } from "./labels";

// The cleaned labels that name the user themselves (#403; docs/data-model.md, v0.3, "The user's
// own labels"): a transfer between their own accounts often reads `ALEX MARTIN LIVRET A`, which
// names no one they paid. Recognition makes no merchant of them. Pure: no I/O.

/** What names the user: their name, and their accounts' and banks' names. */
export type OwnNames = {
  /** The user's name, as their profile gives it; null when unknown. */
  readonly name: string | null;
  /** The names of their accounts and of the banks they hold them at. */
  readonly accounts: ReadonlyArray<string>;
};

/** The words of a name, as a cleaned label writes them. */
const wordsOf = (text: string): ReadonlyArray<string> =>
  nameKey(text)
    .split(" ")
    .filter((word) => word !== "");

const sameWords = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.toSorted().join(" ") === b.toSorted().join(" ");

/**
 * Whether a cleaned label names the user: their name's words, in any order (`ALEX MARTIN`, `MARTIN
 * ALEX`), alone or followed by exactly one of their accounts' or banks' names (`ALEX MARTIN LIVRET
 * A`). A name of one word names nothing, as it would be any shop's word; and the user's name followed
 * by other words (`ALEX MARTIN PLOMBERIE`) is a shop of that name, a merchant.
 */
export function ownLabels(own: OwnNames): (key: MerchantKey) => boolean {
  const name = own.name === null ? [] : wordsOf(own.name);
  const accounts = new Set(own.accounts.map((account) => wordsOf(account).join(" ")));

  return (key) => {
    if (name.length < 2) {
      return false;
    }

    const words = key.split(" ");
    const rest = words.slice(name.length).join(" ");

    return sameWords(words.slice(0, name.length), name) && (rest === "" || accounts.has(rest));
  };
}
