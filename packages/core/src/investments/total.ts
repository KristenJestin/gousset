import type { Money } from "../month";
import type { PositionValue } from "./value";

// An investment account's total value (#251; docs/data-model.md, v0.6, "A position's value"): its
// open positions at their value, then with its cash, told only when every position is valued in
// the account's currency. A position with no price, or one valued in another currency, keeps the
// account from a total, and the reader says which: amounts in two currencies are never added up,
// and a position at cost is no value. The page and the MCP door both read it from here.

/** What keeps one position out of the account's total. */
export type TotalMissing<Position> =
  | { readonly position: Position; readonly reason: "noPrice" }
  | { readonly position: Position; readonly reason: "otherCurrency"; readonly currency: string };

/** The account's total value, or what keeps it from one, in the order of its positions. */
export type AccountTotal<Position> =
  | {
      /** The positions at their value, in the account's currency. */
      readonly positions: Money;
      /** The positions at their value and the cash. */
      readonly withCash: Money;
    }
  | { readonly missing: ReadonlyArray<TotalMissing<Position>> };

/** What the total is read from: an account's currency, its cash and its open positions. */
export type TotalFacts<Position> = {
  readonly currency: string;
  readonly cash: Money;
  readonly positions: ReadonlyArray<Position>;
};

/**
 * The account's total value when every open position is valued in its currency; otherwise each
 * position that has no price or is valued in another currency. An account with no position is
 * worth its cash.
 */
export function accountTotal<Position extends { readonly value: PositionValue }>(
  account: TotalFacts<Position>,
): AccountTotal<Position> {
  const missing = account.positions.flatMap((position): ReadonlyArray<TotalMissing<Position>> => {
    const { value } = position;

    if ("none" in value) {
      return [{ position, reason: "noPrice" }];
    }

    return value.value.currency === account.currency
      ? []
      : [{ position, reason: "otherCurrency", currency: value.value.currency }];
  });

  if (missing.length > 0) {
    return { missing };
  }

  const minor = account.positions.reduce(
    (sum, { value }) => sum + ("none" in value ? 0 : value.value.minor),
    0,
  );

  return {
    positions: { minor, currency: account.currency },
    withCash: { minor: minor + account.cash.minor, currency: account.currency },
  };
}
