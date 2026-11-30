import { isKnownCurrency } from "@gousset/currency";
import { Result, Schema } from "effect";

import { Day } from "../account-values";
import {
  ZERO,
  compareDecimals,
  decimalOf,
  formatDecimal,
  parseDecimal,
  roundDivide,
} from "../investments/decimal";
import type { PriceQuote } from "./source";

// A source's quote as `security_price` keeps it (docs/data-model.md, v0.6): a day of the calendar,
// an exact price above zero, and an ISO 4217 currency. A source's pence (`GBp`, `GBX`) are made
// pounds, the price divided by 100; any other code that is no ISO 4217 one fails that ISIN alone.

/** The codes a source writes pence in, as London quotes most of its funds. */
const PENCE: ReadonlySet<string> = new Set(["GBp", "GBX", "GBx"]);

/** A quote kept: its price as Postgres writes a `numeric` (a point, no trailing zero). */
export type KeptQuote = { readonly day: string; readonly price: string; readonly currency: string };

/**
 * A quote that cannot be kept: its day is no day of the calendar (`day`), its price no exact
 * decimal above zero (`price`), its currency no ISO 4217 code nor pence (`currency`).
 */
export class PriceQuoteRefused extends Schema.TaggedError<PriceQuoteRefused>()(
  "PriceQuoteRefused",
  { reason: Schema.Literals(["day", "price", "currency"]) },
) {}

const isDay = Schema.is(Day);

const refuse = (reason: PriceQuoteRefused["reason"]) =>
  Result.fail(new PriceQuoteRefused({ reason }));

/** The quote as `security_price` keeps it, or why not. */
export function keptQuote(quote: PriceQuote): Result.Result<KeptQuote, PriceQuoteRefused> {
  if (!isDay(quote.day)) {
    return refuse("day");
  }

  const parsed = parseDecimal(quote.price);

  if (Result.isFailure(parsed) || compareDecimals(parsed.success, ZERO) <= 0) {
    return refuse("price");
  }

  if (PENCE.has(quote.currency)) {
    const pounds = decimalOf(roundDivide(parsed.success.scaled, 100n));

    // A price of less than 10⁻⁸ pence rounds to nothing.
    return compareDecimals(pounds, ZERO) > 0
      ? Result.succeed({ day: quote.day, price: formatDecimal(pounds), currency: "GBP" })
      : refuse("price");
  }

  return isKnownCurrency(quote.currency)
    ? Result.succeed({
        day: quote.day,
        price: formatDecimal(parsed.success),
        currency: quote.currency,
      })
    : refuse("currency");
}
