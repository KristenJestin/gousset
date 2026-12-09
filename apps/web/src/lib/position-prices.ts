import type { Money, NoValue, PositionRead } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import type { InvestmentHeadlineProps, PositionRow } from "@gousset/ui/components/investments";
import { formatCount } from "@gousset/ui/lib/count";

import { shortDay } from "@/lib/account-day";
import { positionGainOf } from "@/lib/returns";
import type { ShownInvestmentAccount } from "@/functions/investments";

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
 * A position as the positions' table shows it, on `today`: at its latest price, its share of the
 * account's value `worth` when that is known (#511), and its gain (#252).
 */
export function positionRowOf(
  position: PositionRead,
  today: string,
  locale: string,
  worth: Money | undefined,
): PositionRow {
  const { value } = position;

  return {
    id: position.security.id,
    name: position.security.name,
    isin: position.security.isin,
    quantity: position.quantity,
    averageCost: position.averageCost,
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
    share: "none" in value || worth === undefined ? undefined : shareOf(value.value, worth),
    gain: positionGainOf(position.returns),
  };
}

/** A part of the account's value as a fraction of it; none of a value of nothing. */
export function shareOf(part: Money, worth: Money): number | undefined {
  return worth.minor <= 0 || part.currency !== worth.currency
    ? undefined
    : part.minor / worth.minor;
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

/** The day of the account's prices, the oldest of its positions', and how they came. */
export function pricesOf(
  positions: ReadonlyArray<PositionRead>,
  locale: string,
  day: string,
): InvestmentHeadlineProps["prices"] {
  const priced = positions.flatMap((each) => ("none" in each.value ? [] : [each.value]));
  const oldest = priced.map((each) => each.day).toSorted()[0];

  if (oldest === undefined) {
    return undefined;
  }

  const entered = priced.filter((each) => each.origin === "entered").length;

  return {
    day: shortDay(oldest, locale, day),
    origin: entered === priced.length ? "entered" : entered === 0 ? "fetched" : "both",
  };
}

/** What the headline says of the value: known, or why not and what to do about it. */
export function valueOf(
  account: ShownInvestmentAccount,
  locale: string,
  day: string,
  onEnterPrice: (securityId: string) => void,
): InvestmentHeadlineProps["value"] {
  const { total } = account;
  const { figures } = account.returns;

  if (!("missing" in total)) {
    return {
      worth: total.withCash,
      notedOn:
        account.mode === "balance" && !("none" in figures)
          ? shortDay(figures.valuedOn, locale, day)
          : undefined,
    };
  }

  const unpriced = account.positions.find((each) => "none" in each.value);

  const fetchingOff = account.positions.some(
    (each) => "none" in each.value && each.value.none === "fetchingOff",
  );

  return {
    missing: missingPricesText(total.missing.length, account.currency, locale),
    onEnterPrices: unpriced === undefined ? undefined : () => onEnterPrice(unpriced.security.id),
    fetchHint: fetchingOff ? m.investmentsFetchHint() : undefined,
  };
}
