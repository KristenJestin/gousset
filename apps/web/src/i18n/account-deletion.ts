import type { AccountHolding } from "@gousset/core/account-values";
import { m } from "@gousset/i18n/messages";
import { formatCount } from "@gousset/ui/lib/count";
import { formatMoney } from "@gousset/ui/lib/money";

/** A rule an account's deletion changes, as its confirmation names it: what it sets (#287). */
export type DeletionRule = {
  readonly id: string;
  /** Its merchant, its category and its subject, those it has, as the rules page says them. */
  readonly sets: ReadonlyArray<string>;
  /** In their place, the account its lines are transfers with (#214), by name. */
  readonly transfer: string | null;
  readonly fate: "turned_off" | "condition_dropped";
};

/** Which plural form a count takes, per language: built once, since building one is slow. */
const plurals = new Map<string, Intl.PluralRules>();

function isOne(count: number, locale: string): boolean {
  const known = plurals.get(locale) ?? new Intl.PluralRules(locale);

  plurals.set(locale, known);

  return known.select(count) === "one";
}

/** "A, B and C", in the page's language. */
function listed(parts: ReadonlyArray<string>, locale: string): string {
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(parts);
}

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
      const money = { minor: holding.minor, currency: holding.currency };

      return m.accountHoldsOpeningBalance({ amount: formatMoney(money, { locale }) });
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
  account: { readonly name: string; readonly closedOn: string | null },
  holdings: ReadonlyArray<AccountHolding>,
  locale: string,
): string {
  const holds = listed(
    holdings.map((holding) => holdingText(holding, locale)),
    locale,
  );

  // A closed account keeps its history already: it is never told to close.
  return account.closedOn === null
    ? m.accountDeleteRefused({ name: account.name, holdings: holds })
    : m.accountDeleteRefusedClosed({ name: account.name, holdings: holds });
}

/** What the deletion does to a rule, named by what it sets, as the rules page's "then" says it. */
function ruleText(rule: DeletionRule, name: string): string {
  const sets =
    rule.transfer !== null
      ? m.accountDeleteRuleTransfer({ name: rule.transfer })
      : rule.sets.length === 0
        ? m.accountDeleteRuleNothing()
        : rule.sets.join(" · ");

  return rule.fate === "turned_off"
    ? m.accountDeleteRuleTurnedOff({ rule: sets })
    : m.accountDeleteRuleConditionDropped({ rule: sets, name });
}

/** What an account's deletion's confirmation says: gone for good, and what the rules become. */
export function accountDeletionDescription(
  name: string,
  rules: ReadonlyArray<DeletionRule>,
  locale: string,
): string {
  const [only] = rules;

  if (only === undefined) {
    return m.accountDeleteDescription();
  }

  const changed = listed(
    rules.map((rule) => ruleText(rule, name)),
    locale,
  );

  return `${m.accountDeleteDescription()} ${m.accountDeleteRules({ rules: changed })}`;
}
