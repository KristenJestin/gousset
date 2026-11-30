import type { ValueChange } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import type { Locale } from "@gousset/i18n/runtime";
import { formatMoney } from "@gousset/ui/lib/money";

import { longDay } from "./account-day";

/**
 * What an investment account kept by its balance changed in value in the month (#270), in one
 * sentence: no income nor spending, so it is said apart, under the month's figures.
 */
export function valueChangeNote(change: ValueChange, locale: Locale): string {
  const figures = {
    account: change.account,
    amount: formatMoney(change.amount, { locale, sign: "always" }),
  };

  return change.since === null
    ? m.reviewValueChangeOpened(figures, { locale })
    : m.reviewValueChange({ ...figures, since: longDay(change.since, locale) }, { locale });
}

/**
 * What a loan kept by its balance changed in debt in the month (#285), in one sentence: the debt
 * going down or up is no income nor spending, so it is said apart, under the month's figures.
 */
export function debtChangeNote(change: ValueChange, locale: Locale): string {
  const figures = {
    account: change.account,
    amount: formatMoney({ ...change.amount, minor: Math.abs(change.amount.minor) }, { locale }),
  };

  const down = change.amount.minor > 0;

  if (change.since === null) {
    return down
      ? m.reviewDebtDownOpened(figures, { locale })
      : m.reviewDebtUpOpened(figures, { locale });
  }

  const dated = { ...figures, since: longDay(change.since, locale) };

  return down ? m.reviewDebtDown(dated, { locale }) : m.reviewDebtUp(dated, { locale });
}
