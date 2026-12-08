import type { AccountCredits } from "@gousset/core";
import type { CreditOrder } from "@gousset/core/account-values";
import { m } from "@gousset/i18n/messages";
import type { BenefitCreditsProps } from "@gousset/ui/components/benefit-credits";
import { formatMoney } from "@gousset/ui/lib/money";
import type { Money } from "@gousset/ui/lib/money";

import { shortDay } from "./account-day";

// A benefit account's credits as `BenefitCredits` shows them: every day and word already written,
// in the page's language, so that the page composes the component without text of its own.

const ORDER_LABELS = {
  oldest_first: m.accountCreditOrderOldestFirst,
  expiring_first: m.accountCreditOrderExpiringFirst,
} satisfies { readonly [Order in CreditOrder]: () => string };

/** The order of use's words ("Oldest first"). */
export function creditOrderLabel(order: CreditOrder): string {
  return ORDER_LABELS[order]();
}

/** The id `BenefitCredits` gives the opening balance, which is no line. */
export const OPENING_CREDIT_ID = "opening";

/** A day with its year, as the credits say it: "Dec 1, 2026". */
const dayWithYear = (day: string, locale: string) => shortDay(day, locale, "");

/**
 * `BenefitCredits`' props from the account's credits on `today` (#509, decision 6): each credit's
 * day with its year, a day before today expired; what is uncovered only when there is some.
 */
export function benefitCreditsOf(
  credits: AccountCredits,
  today: string,
  locale: string,
): BenefitCreditsProps {
  return {
    credits: credits.open.map((credit) => ({
      id: credit.lineId ?? OPENING_CREDIT_ID,
      credited:
        credit.creditedOn === null
          ? m.accountCreditsOpeningBalance()
          : dayWithYear(credit.creditedOn, locale),
      amount: credit.amount,
      left: credit.left,
      expires: credit.expiresOn === null ? null : dayWithYear(credit.expiresOn, locale),
      expired: credit.expiresOn !== null && credit.expiresOn < today,
    })),
    uncovered: credits.uncovered.minor > 0 ? credits.uncovered : undefined,
  };
}

/**
 * When a benefit account's money expires, said once (#509, decision 6): the soonest day ahead and
 * what expires then ("€965.00 by Feb 28, 2027"), and under it whether that is all of what is left
 * or what follows ("then €220.00 by Feb 28, 2028"); none when nothing left expires.
 */
export function expiringFigure(
  credits: AccountCredits,
  usable: Money,
  today: string,
  locale: string,
): { readonly text: string; readonly why: string } | undefined {
  const ahead = credits.expiring.filter((entry) => entry.day >= today);
  const [first, next] = ahead;

  if (first === undefined) {
    return undefined;
  }

  const said = (entry: { readonly day: string; readonly amount: Money }) =>
    m.accountExpiresBy({
      amount: formatMoney(entry.amount, { locale }),
      day: dayWithYear(entry.day, locale),
    });

  return {
    text: said(first),
    why:
      next === undefined
        ? first.amount.minor >= usable.minor
          ? m.accountExpiresAll()
          : m.accountExpiresPart()
        : m.accountExpiresThen({ then: said(next) }),
  };
}

/**
 * A credit line's tag in the lines list ("expires Dec 31", or past `today` "Expired on Oct 15,
 * still counted"); none for a line without expiry.
 */
export function creditExpiryTag(
  expiresOn: string | null,
  today: string,
  locale: string,
): string | undefined {
  if (expiresOn === null) {
    return undefined;
  }

  const day = shortDay(expiresOn, locale, today);

  return expiresOn < today
    ? m.uiAccountsCreditsExpiredOn({ day })
    : m.uiAccountsCreditsExpires({ day });
}
