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
