import type { AccountHolding } from "@gousset/core/account-values";
import { m } from "@gousset/i18n/messages";
import { formatCount } from "@gousset/ui/lib/count";
import { formatMoney } from "@gousset/ui/lib/money";

/** A rule an account's deletion turns off, as its confirmation names it: what it sets (#287). */
export type TurnedOffRule = {
  readonly id: string;
  /** Its merchant, its category and its subject, those it has, as the rules page says them. */
  readonly sets: ReadonlyArray<string>;
};

/** Which plural form a count takes, per language: built once, since building one is slow. */
const plurals = new Map<string, Intl.PluralRules>();

function isOne(count: number, locale: string): boolean {
  const known = plurals.get(locale) ?? new Intl.PluralRules(locale);

  plurals.set(locale, known);

  return known.select(count) === "one";
}

/** "A, B and C", in the page's language. */
const listed = (parts: ReadonlyArray<string>, locale: string) =>
  new Intl.ListFormat(locale, { type: "conjunction" }).format(parts);

/** One thing an account holds, in words: "3 lines", "an opening balance of €120.00". */
function holdingText(holding: AccountHolding, locale: string): string {
  switch (holding.kind) {
    case "lines": {
      const count = formatCount(holding.count, locale);

      return isOne(holding.count, locale)
        ? m.accountHoldsLinesOne({ count })
        : m.accountHoldsLinesOther({ count });
    }

    case "balances": {
      const count = formatCount(holding.count, locale);

      return isOne(holding.count, locale)
        ? m.accountHoldsBalancesOne({ count })
        : m.accountHoldsBalancesOther({ count });
    }

    case "imports": {
      const count = formatCount(holding.count, locale);

      return isOne(holding.count, locale)
        ? m.accountHoldsImportsOne({ count })
        : m.accountHoldsImportsOther({ count });
    }

    case "opening_balance": {
      const amount = formatMoney({ minor: holding.minor, currency: holding.currency }, { locale });

      return m.accountHoldsOpeningBalance({ amount });
    }

    case "cards": {
      const names = listed(holding.names, locale);

      return holding.names.length === 1
        ? m.accountHoldsCardsOne({ names })
        : m.accountHoldsCardsOther({ names });
    }

    case "subjects": {
      const names = listed(holding.names, locale);

      return holding.names.length === 1
        ? m.accountHoldsSubjectsOne({ names })
        : m.accountHoldsSubjectsOther({ names });
    }
  }
}

/** Why an account cannot be deleted: what it holds, and that closing keeps its history (#287). */
export function accountHoldingsMessage(
  name: string,
  holdings: ReadonlyArray<AccountHolding>,
  locale: string,
): string {
  const holds = listed(holdings.map((holding) => holdingText(holding, locale)), locale);

  return m.accountDeleteRefused({ name, holdings: holds });
}

/** A rule turned off, by what it sets, as the rules page's "then" column says it. */
const ruleText = (rule: TurnedOffRule) =>
  rule.sets.length === 0 ? m.accountDeleteRuleNothing() : rule.sets.join(" · ");

/** What the confirmation of an account's deletion says: gone for good, and the rules turned off. */
export function accountDeletionDescription(
  rules: ReadonlyArray<TurnedOffRule>,
  locale: string,
): string {
  const [only] = rules;

  if (only === undefined) {
    return m.accountDeleteDescription();
  }

  const named = listed(rules.map(ruleText), locale);

  const turnedOff =
    rules.length === 1
      ? m.accountDeleteRulesOne({ rules: named })
      : m.accountDeleteRulesOther({ count: formatCount(rules.length, locale), rules: named });

  return `${m.accountDeleteDescription()} ${turnedOff}`;
}
