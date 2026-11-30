import { Result } from "effect";
import { describe, expect, test } from "vite-plus/test";

import { keptQuote } from "./quote";
import type { PriceQuote } from "./source";

// A source's quote as `security_price` keeps it (#251): ISO 4217, pence made pounds.

const quote = (price: string, currency: string, day = "2026-11-27"): PriceQuote => ({
  day,
  price,
  currency,
});

const kept = (given: PriceQuote) =>
  Result.match(keptQuote(given), {
    onSuccess: (each) => `${each.day} ${each.price} ${each.currency}`,
    onFailure: (refused) => `refused: ${refused.reason}`,
  });

describe("keptQuote", () => {
  test("keeps an ISO 4217 price as Postgres writes it", () => {
    expect(kept(quote("112.4500", "EUR"))).toBe("2026-11-27 112.45 EUR");
    expect(kept(quote("1530", "JPY"))).toBe("2026-11-27 1530 JPY");
  });

  test("makes a price in pence (GBp, GBX) a price in pounds, divided by 100", () => {
    expect(kept(quote("8512.5", "GBp"))).toBe("2026-11-27 85.125 GBP");
    expect(kept(quote("99", "GBX"))).toBe("2026-11-27 0.99 GBP");
  });

  test("refuses a currency that is no ISO 4217 code", () => {
    expect(kept(quote("12", "ZAc"))).toBe("refused: currency");
    expect(kept(quote("12", "eur"))).toBe("refused: currency");
  });

  test("refuses a price that is no exact decimal above zero, and a day off the calendar", () => {
    expect(kept(quote("0", "EUR"))).toBe("refused: price");
    expect(kept(quote("-1", "EUR"))).toBe("refused: price");
    expect(kept(quote("1e3", "EUR"))).toBe("refused: price");
    expect(kept(quote("12", "EUR", "2026-02-30"))).toBe("refused: day");
  });
});
