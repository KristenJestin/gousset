import { Result } from "effect";
import { describe, expect, test } from "vite-plus/test";

import { parseDecimal } from "./decimal";
import type { Decimal } from "./decimal";
import { STALE_AFTER_DAYS, isStale, positionValue } from "./value";
import type { ValueFacts } from "./value";

// A position's value (#251; docs/data-model.md, v0.6, "A position's value"): its quantity times the
// latest price on or before the day read, in the security's currency, among the prices fetched in
// that currency and those entered by hand. Every price and quantity is invented.

const units = (text: string): Decimal => Result.getOrThrow(parseDecimal(text));

const DAY = "2026-11-30";

/** A EUR security's facts of 10 units, on `DAY`, fetching on and its symbol found. */
const facts = (change: Partial<ValueFacts> = {}): ValueFacts => ({
  quantity: units("10"),
  currency: "EUR",
  fetched: [],
  entered: [],
  day: DAY,
  fetching: true,
  symbol: "found",
  ...change,
});

const eur = (day: string, price: string) => ({ day, price, currency: "EUR" });

describe("a position's value", () => {
  test("is its quantity times the latest price on or before the day read", () => {
    expect(
      positionValue(
        facts({
          fetched: [eur("2026-11-26", "100"), eur("2026-11-27", "101.5"), eur("2026-12-01", "200")],
        }),
      ),
    ).toEqual({
      value: { minor: 101_500, currency: "EUR" },
      price: { value: "101.5", currency: "EUR" },
      day: "2026-11-27",
      origin: "fetched",
      stale: false,
    });
  });

  test("a fetched price of a later day beats an older price entered by hand", () => {
    expect(
      positionValue(
        facts({
          fetched: [eur("2026-11-27", "101.5")],
          entered: [{ day: "2026-11-20", price: "90" }],
        }),
      ),
    ).toMatchObject({ day: "2026-11-27", origin: "fetched", value: { minor: 101_500 } });
  });

  test("a price entered by hand beats a fetched price of the same day, and an older one", () => {
    const sameDay = positionValue(
      facts({
        fetched: [eur("2026-11-27", "101.5")],
        entered: [{ day: "2026-11-27", price: "99" }],
      }),
    );

    expect(sameDay).toMatchObject({
      day: "2026-11-27",
      origin: "entered",
      value: { minor: 99_000 },
    });

    const older = facts({
      fetched: [eur("2026-11-20", "90")],
      entered: [{ day: "2026-11-27", price: "99" }],
    });

    expect(positionValue(older)).toMatchObject({ origin: "entered", day: "2026-11-27" });
  });

  test("is stale when its price is more than 5 days before the day read", () => {
    expect(STALE_AFTER_DAYS).toBe(5);
    expect(isStale("2026-11-25", DAY)).toBe(false);
    expect(isStale("2026-11-24", DAY)).toBe(true);

    // A Friday's close read on Monday is fresh.
    expect(positionValue(facts({ fetched: [eur("2026-11-27", "100")] }))).toMatchObject({
      stale: false,
    });

    expect(positionValue(facts({ fetched: [eur("2026-11-24", "100")] }))).toMatchObject({
      stale: true,
    });
  });

  test("rounds to the currency's minor units once, half away from zero", () => {
    // 3 × 0.125 = 0.375 €, 0.38 € rounded; 0.0347 × 112.4519 = 3.902… €, 3.90 €.
    expect(
      positionValue(facts({ quantity: units("3"), fetched: [eur(DAY, "0.125")] })),
    ).toMatchObject({ value: { minor: 38 } });

    expect(
      positionValue(facts({ quantity: units("0.0347"), fetched: [eur(DAY, "112.4519")] })),
    ).toMatchObject({ value: { minor: 390 } });

    // A yen has no minor unit: 3 × 1530.5 = 4591.5 ¥, 4592 ¥.
    expect(
      positionValue(
        facts({
          currency: "JPY",
          quantity: units("3"),
          fetched: [{ day: DAY, price: "1530.5", currency: "JPY" }],
        }),
      ),
    ).toMatchObject({ value: { minor: 4592, currency: "JPY" } });
  });

  test("a security quoted in pounds is valued with a price fetched in pence, made pounds", () => {
    // `security_price` keeps the pence as pounds (`keptQuote`): 8512.5 GBp is 85.125 GBP.
    expect(
      positionValue(
        facts({ currency: "GBP", fetched: [{ day: DAY, price: "85.125", currency: "GBP" }] }),
      ),
    ).toMatchObject({ value: { minor: 85_125, currency: "GBP" }, price: { value: "85.125" } });
  });

  test("a price fetched in another currency is never used: none, otherCurrency, until a hand price", () => {
    const dollars = [{ day: "2026-11-27", price: "120", currency: "USD" }];

    expect(positionValue(facts({ fetched: dollars }))).toEqual({
      none: "otherCurrency",
      currency: "USD",
    });

    expect(
      positionValue(facts({ fetched: dollars, entered: [{ day: "2026-11-20", price: "110" }] })),
    ).toEqual({
      value: { minor: 110_000, currency: "EUR" },
      price: { value: "110", currency: "EUR" },
      day: "2026-11-20",
      origin: "entered",
      stale: true,
    });
  });

  test("with no price, says why: fetching off, no symbol, a failed fetch, or none yet", () => {
    expect(positionValue(facts({ fetching: false }))).toEqual({ none: "fetchingOff" });
    expect(positionValue(facts({ symbol: "none" }))).toEqual({ none: "noSymbol" });
    expect(positionValue(facts({ symbol: "failed" }))).toEqual({ none: "fetchFailed" });
    expect(positionValue(facts({ symbol: "found" }))).toEqual({ none: "noPriceYet" });
    expect(positionValue(facts({ symbol: "unknown" }))).toEqual({ none: "noPriceYet" });

    // A price after the day read is none of it.
    expect(positionValue(facts({ fetched: [eur("2026-12-01", "100")] }))).toEqual({
      none: "noPriceYet",
    });
  });

  test("a price entered by hand values a position whatever the source says, fetching off too", () => {
    const entered = [{ day: "2026-11-29", price: "50" }];

    for (const change of [
      { fetching: false },
      { symbol: "none" as const },
      { symbol: "failed" as const },
    ]) {
      expect(positionValue(facts({ ...change, entered })), JSON.stringify(change)).toMatchObject({
        value: { minor: 50_000 },
        origin: "entered",
      });
    }
  });
});
