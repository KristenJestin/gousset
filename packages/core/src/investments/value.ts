import { minorDigits } from "@gousset/currency";
import { Result } from "effect";

import type { Money } from "../month";
import { formatDecimal, parseDecimal, productMinor } from "./decimal";
import type { Decimal } from "./decimal";

// A position's value (#251; docs/data-model.md, v0.6, "A position's value"), computed on read and
// never stored: its quantity times the latest price on or before the day read, in the security's
// currency, among its ISIN's prices fetched in that currency (`security_price`) and its own prices
// entered by hand (`security_manual_price`, always in it). The later day wins; on one day, the price
// entered by hand. A fetched price in another currency is never used, nor mixed with the others.
// The value is rounded to the currency's minor units half away from zero, once. A price more than
// `STALE_AFTER_DAYS` days before the day read is stale: a week-end and a holiday stay fresh.

/** Days a price may be older than the day read and still be fresh. */
export const STALE_AFTER_DAYS = 5;

/** Where a price comes from: the daily job, or the user's hand. */
export type PriceOrigin = "fetched" | "entered";

/** A price of one unit on one day, as an exact decimal, in its currency. */
export type DayPrice = {
  readonly day: string;
  /** As Postgres writes a `numeric`. */
  readonly price: string;
  readonly currency: string;
};

/**
 * Why a position has no value, which the page and the MCP door say; it is then shown at cost. A
 * price entered by hand values any of them.
 * - `fetchingOff`: prices are not fetched on this installation;
 * - `otherCurrency`: the source quotes its ISIN in `currency`, not the security's;
 * - `noSymbol`: the source has no symbol for its ISIN (or it has no ISIN);
 * - `fetchFailed`: its symbol's last price fetch failed;
 * - `noPriceYet`: no fetch has priced it yet (it is new, or the job has not run since).
 */
export type NoValue =
  | { readonly none: "fetchingOff" | "noSymbol" | "fetchFailed" | "noPriceYet" }
  | { readonly none: "otherCurrency"; readonly currency: string };

/** A position's value at its price, or why it has none. */
export type PositionValue =
  | {
      /** Quantity × price, in minor units of the security's currency. */
      readonly value: Money;
      /** One unit's price, exact, in that currency. */
      readonly price: { readonly value: string; readonly currency: string };
      /** The day of the price. */
      readonly day: string;
      readonly origin: PriceOrigin;
      /** The price is more than `STALE_AFTER_DAYS` days older than the day read. */
      readonly stale: boolean;
    }
  | NoValue;

/** What the source's mapping of the ISIN says, as the reader may see it. */
export type SymbolState = "found" | "none" | "failed" | "unknown";

/** What a position's value is read from. */
export type ValueFacts = {
  readonly quantity: Decimal;
  /** The security's currency: the value's, and every price's that counts. */
  readonly currency: string;
  /** The ISIN's latest fetched prices, whatever their currency. */
  readonly fetched: ReadonlyArray<DayPrice>;
  /** The security's prices entered by hand, in its currency. */
  readonly entered: ReadonlyArray<Pick<DayPrice, "day" | "price">>;
  /** The day read. */
  readonly day: string;
  readonly fetching: boolean;
  readonly symbol: SymbolState;
};

type Candidate = { readonly day: string; readonly price: string; readonly origin: PriceOrigin };

/** Whether `a` comes after `b`: a later day, or the same day entered by hand over fetched. */
function isLater(a: Candidate, b: Candidate): boolean {
  if (a.day !== b.day) {
    return a.day > b.day;
  }

  return a.origin === "entered" && b.origin === "fetched";
}

/** The latest of `prices` on or before `day`, or none. */
function latestOn<Price extends { readonly day: string }>(
  prices: ReadonlyArray<Price>,
  day: string,
  later: (a: Price, b: Price) => boolean,
): Price | undefined {
  let latest: Price | undefined;

  for (const each of prices) {
    if (each.day <= day && (latest === undefined || later(each, latest))) {
      latest = each;
    }
  }

  return latest;
}

/** Whole days from `from` to `to`, both `YYYY-MM-DD`. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Whether a price of `priceDay` is stale on `day`. */
export const isStale = (priceDay: string, day: string): boolean =>
  daysBetween(priceDay, day) > STALE_AFTER_DAYS;

/** Why there is no price, when none counts: fetching off first, then the source's answers. */
function noValueOf(facts: ValueFacts): NoValue {
  if (!facts.fetching) {
    return { none: "fetchingOff" };
  }

  const other = latestOn(facts.fetched, facts.day, (a, b) => a.day > b.day);

  if (other !== undefined) {
    return { none: "otherCurrency", currency: other.currency };
  }

  switch (facts.symbol) {
    case "none": {
      return { none: "noSymbol" };
    }

    case "failed": {
      return { none: "fetchFailed" };
    }

    case "found":
    case "unknown": {
      return { none: "noPriceYet" };
    }
  }
}

/** The prices that count for a security: its ISIN's fetched in its currency, and its own. */
const candidatesOf = (facts: Pick<ValueFacts, "currency" | "fetched" | "entered">) => [
  ...facts.fetched.flatMap((each) =>
    each.currency === facts.currency
      ? [{ day: each.day, price: each.price, origin: "fetched" as const }]
      : [],
  ),
  ...facts.entered.map((each) => ({
    day: each.day,
    price: each.price,
    origin: "entered" as const,
  })),
];

/**
 * A security's unit price on each day asked, the days asked oldest first: the one `positionValue`
 * takes, its prices sorted once and walked forward, so that a history of many days reads each
 * price once. Undefined on a day it has none (or one Gousset cannot read).
 */
export function priceWalk(
  facts: Pick<ValueFacts, "currency" | "fetched" | "entered">,
): (day: string) => Decimal | undefined {
  // The latest last; of two that neither comes after, the first given last, as `latestOn` keeps it.
  const ordered = candidatesOf(facts)
    .map((each, index) => ({ ...each, index }))
    .toSorted((a, b) => {
      if (isLater(a, b)) {
        return 1;
      }

      return isLater(b, a) ? -1 : b.index - a.index;
    });

  let passed = 0;

  return (day) => {
    let next = ordered[passed];

    while (next !== undefined && next.day <= day) {
      passed += 1;
      next = ordered[passed];
    }

    const latest = ordered[passed - 1];
    const unit = latest === undefined ? undefined : parseDecimal(latest.price);

    return unit === undefined || Result.isFailure(unit) ? undefined : unit.success;
  };
}

/** A position's value on `facts.day` (docs/data-model.md, "A position's value"), or why none. */
export function positionValue(facts: ValueFacts): PositionValue {
  const candidates: Array<Candidate> = candidatesOf(facts);
  const latest = latestOn(candidates, facts.day, isLater);
  const unit = latest === undefined ? undefined : parseDecimal(latest.price);

  // A price Postgres wrote is always one Gousset wrote, within its limits.
  if (latest === undefined || unit === undefined || Result.isFailure(unit)) {
    return noValueOf(facts);
  }

  return {
    value: {
      minor: productMinor(facts.quantity, unit.success, minorDigits(facts.currency)),
      currency: facts.currency,
    },
    price: { value: formatDecimal(unit.success), currency: facts.currency },
    day: latest.day,
    origin: latest.origin,
    stale: isStale(latest.day, facts.day),
  };
}
