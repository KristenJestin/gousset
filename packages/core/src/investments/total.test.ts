import { describe, expect, test } from "vite-plus/test";

import { accountTotal } from "./total";
import type { PositionValue } from "./value";

// An investment account's total value (#251; docs/data-model.md, v0.6, "A position's value"): told
// only when every open position is valued in the account's currency. Every amount is invented.

/** A position valued at `minor` in `currency`, at a price fetched on a fresh day. */
const valued = (name: string, minor: number, currency = "EUR") => ({
  name,
  value: {
    value: { minor, currency },
    price: { value: "1", currency },
    day: "2026-11-27",
    origin: "fetched",
    stale: false,
  } satisfies PositionValue,
});

const unpriced = (name: string) => ({
  name,
  value: { none: "noSymbol" } satisfies PositionValue,
});

const CASH = { minor: 1178, currency: "EUR" };

describe("an account's total value", () => {
  test("adds every position at its value, then the cash, when all are in its currency", () => {
    expect(
      accountTotal({
        currency: "EUR",
        cash: CASH,
        positions: [valued("World Index ETF", 417_850), valued("Emerging Markets ETF", 12_766)],
      }),
    ).toEqual({
      positions: { minor: 430_616, currency: "EUR" },
      withCash: { minor: 431_794, currency: "EUR" },
    });
  });

  test("is the cash alone with no position", () => {
    expect(accountTotal({ currency: "EUR", cash: CASH, positions: [] })).toEqual({
      positions: { minor: 0, currency: "EUR" },
      withCash: CASH,
    });
  });

  test("says which positions have no price, or are valued in another currency, in their order", () => {
    const bond = unpriced("Euro bond fund");
    const tech = valued("Invented Tech Fund", 52_190, "USD");
    const world = valued("World Index ETF", 417_850);

    expect(accountTotal({ currency: "EUR", cash: CASH, positions: [bond, world, tech] })).toEqual({
      missing: [
        { position: bond, reason: "noPrice" },
        { position: tech, reason: "otherCurrency", currency: "USD" },
      ],
    });
  });

  test("a value in another currency is never added, even beside every other position", () => {
    const total = accountTotal({
      currency: "EUR",
      cash: CASH,
      positions: [valued("Invented Tech Fund", 52_190, "USD")],
    });

    expect("missing" in total).toBe(true);
  });
});
