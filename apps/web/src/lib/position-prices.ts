import type { AccountTotal, NoValue, PositionRead } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import type { InvestmentFiguresProps, PositionRow } from "@gousset/ui/components/investments";
import { formatCount } from "@gousset/ui/lib/count";

import { shortDay } from "@/lib/account-day";
import { positionGainOf } from "@/lib/returns";

// A position's value at its latest price (#251; docs/data-model.md, v0.6, "A position's value") as
// the investments page shows it: why it has none, how old a stale price is, and what keeps the
// account from a total, worded in the page's language.

/** Which plural form a count takes, per language: built once, since building one is slow. */
const plurals = new Map<string, Intl.PluralRules>();

function isOne(count: number, locale: string): boolean {
  const known = plurals.get(locale) ?? new Intl.PluralRules(locale);

  plurals.set(locale, known);

  return known.select(count) === "one";
}

/** Why a position has no price, as the core says it, in the page's words. */
export function noPriceReason(missing: NoValue): string {
  switch (missing.none) {
    case "fetchingOff": {
      return m.investmentsNoPriceFetchingOff();
    }

    case "noSymbol": {
      return m.investmentsNoPriceNoSymbol();
    }

    case "otherCurrency": {
      return m.investmentsNoPriceOtherCurrency({ currency: missing.currency });
    }

    case "fetchFailed": {
      return m.investmentsNoPriceFetchFailed();
    }

    case "noPriceYet": {
      return m.investmentsNoPriceYet();
    }
  }
}

/** Whole days from `from` to `to`, both `YYYY-MM-DD`: how old a price is on the day read. */
function daysFrom(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * A position as the positions' table shows it, on `today`: at cost, at its latest price, and its
 * gain (#252).
 */
export function positionRowOf(position: PositionRead, today: string, locale: string): PositionRow {
  const { value } = position;

  return {
    id: position.security.id,
    name: position.security.name,
    isin: position.security.isin,
    quantity: position.quantity,
    averageCost: position.averageCost,
    cost: position.cost,
    incomplete: position.incomplete,
    value:
      "none" in value
        ? { noPrice: noPriceReason(value) }
        : {
            price: {
              unit: value.price,
              day: shortDay(value.day, locale, today),
              value: value.value,
              byHand: value.origin === "entered",
              staleDays: value.stale ? daysFrom(value.day, today) : undefined,
            },
          },
    gain: positionGainOf(position.returns),
  };
}

/**
 * The account's value as its figures show it: its positions at their value with its cash, or how
 * many positions have no price in its currency (none at all, or one in another currency).
 */
export function accountValueOf(
  total: AccountTotal<PositionRead>,
  currency: string,
  locale: string,
): NonNullable<InvestmentFiguresProps["value"]> {
  if (!("missing" in total)) {
    return { withCash: total.withCash };
  }

  return { missing: missingPricesText(total.missing.length, currency, locale) };
}

/**
 * Why an account has no value: how many of its positions have no price in its currency, "1
 * position has no price in EUR"; the accounts page says it too (#491).
 */
export function missingPricesText(count: number, currency: string, locale: string): string {
  const written = formatCount(count, locale);

  return isOne(count, locale)
    ? m.investmentsValueMissingOne({ count: written, currency })
    : m.investmentsValueMissingOther({ count: written, currency });
}
