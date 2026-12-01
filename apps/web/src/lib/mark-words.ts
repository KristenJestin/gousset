import type { CategoryOperation } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import { formatCount } from "@gousset/ui/lib/count";

/** Which plural form a count takes, per language: built once, since building one is slow. */
const plurals = new Map<string, Intl.PluralRules>();

function isOne(count: number, locale: string): boolean {
  const known = plurals.get(locale) ?? new Intl.PluralRules(locale);

  plurals.set(locale, known);

  return known.select(count) === "one";
}

/** "Loan instalments now go to Housing › Mortgage.", or, with none, that they go to none. */
export function markWords(operation: CategoryOperation, category: string | null): string {
  switch (operation) {
    case "loan":
      return category === null
        ? m.categoriesOperationLoanCleared()
        : m.categoriesOperationLoanSet({ category });
    case "fee":
      return category === null
        ? m.categoriesOperationFeeCleared()
        : m.categoriesOperationFeeSet({ category });
    case "interest":
      return category === null
        ? m.categoriesOperationInterestCleared()
        : m.categoriesOperationInterestSet({ category });
  }
}

/** "3 lines still classified by default moved with it, still to review." */
export function followedWords(count: number, locale: string): string {
  const written = formatCount(count, locale);

  return isOne(count, locale)
    ? m.categoriesOperationFollowedOne({ count: written })
    : m.categoriesOperationFollowedOther({ count: written });
}

/** What archiving a category that takes an operation's lines does to them, `fallback` named. */
export function archivedMarkWords(operation: CategoryOperation, fallback: string): string {
  switch (operation) {
    case "loan":
      return m.categoriesArchiveMarkedLoan({ fallback });
    case "fee":
      return m.categoriesArchiveMarkedFee({ fallback });
    case "interest":
      return m.categoriesArchiveMarkedInterest({ fallback });
  }
}
