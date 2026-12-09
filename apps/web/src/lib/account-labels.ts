import type { AccountList, EnvelopeFigures, LineAccount } from "@gousset/core";
import type { AccountChoice, AccountGroup } from "@gousset/core/account-values";
import { m } from "@gousset/i18n/messages";

import { shortDay } from "./account-day";

// The words for an account's name, choice and group, kept apart from the components so that a page
// composes them without writing text of its own (AGENTS.md, "Pages only compose packages/ui
// components").

const CHOICE_LABELS = {
  current: m.accountChoiceCurrent,
  savings: m.accountChoiceSavings,
  livret_a: m.accountChoiceLivretA,
  card: m.accountChoiceCard,
  securities: m.accountChoiceSecurities,
  pea: m.accountChoicePea,
  life_insurance: m.accountChoiceLifeInsurance,
  per: m.accountChoicePer,
  loan: m.accountChoiceLoan,
  benefit: m.accountChoiceBenefit,
} satisfies { readonly [Choice in AccountChoice]: () => string };

/** The choice's words, in the page's language ("Current account", "PEA"). */
export function accountChoiceLabel(choice: AccountChoice): string {
  return CHOICE_LABELS[choice]();
}

const GROUP_LABELS = {
  available: m.accountsGroupAvailable,
  invested: m.accountsGroupInvested,
  restricted: m.accountsGroupRestricted,
  owed: m.accountsGroupOwed,
} satisfies { readonly [Group in AccountGroup]: () => string };

/** The group's words, in the page's language ("Available", "Savings and investments"). */
export function accountGroupLabel(group: AccountGroup): string {
  return GROUP_LABELS[group]();
}

/** The choices stored with an envelope (docs/data-model.md, "Kind and envelope are two columns"). */
const ENVELOPE_CHOICES: ReadonlySet<AccountChoice> = new Set(["livret_a", "pea", "life_insurance"]);

/** The envelope's words for a row's chip ("Livret A", "PEA"); `undefined` for a choice with none. */
export function accountEnvelopeLabel(choice: AccountChoice): string | undefined {
  // A PER's choice says what it is in full; its chip, its short name (#530).
  if (choice === "per") {
    return m.accountEnvelopePer();
  }

  return ENVELOPE_CHOICES.has(choice) ? accountChoiceLabel(choice) : undefined;
}

/** How an account is named on a page: with its institution when another account has its name. */
export function accountNames(list: AccountList | undefined) {
  const counts = new Map<string, number>();

  for (const account of [
    ...(list?.groups.flatMap((group) => group.accounts) ?? []),
    ...(list?.closed ?? []),
  ]) {
    counts.set(account.name, (counts.get(account.name) ?? 0) + 1);
  }

  return (account: Pick<LineAccount, "name" | "institution">) =>
    (counts.get(account.name) ?? 0) > 1 && account.institution !== null
      ? m.operationsAccountWithInstitution({ name: account.name, institution: account.institution })
      : account.name;
}

/**
 * A PER's money locked until its retirement day (#530), "Locked until Mar 1, 2050"; unlocked once
 * it is past; locked until retirement while the day is not given. Null for any other envelope. In a
 * line among lowercase parts (the account page's), the same words in lowercase.
 */
export function lockedWords(
  figures: Pick<EnvelopeFigures, "envelope" | "keyDate" | "keyReached"> | null,
  locale: string,
  inLine = false,
): string | null {
  if (figures?.envelope !== "per") {
    return null;
  }

  if (figures.keyDate === null) {
    return inLine ? m.accountEnvelopeLockedRetirement() : m.accountsLockedRetirement();
  }

  const day = shortDay(figures.keyDate, locale, "");

  if (figures.keyReached) {
    return inLine ? m.accountEnvelopeUnlocked() : m.uiEnvelopeUnlocked();
  }

  return inLine ? m.accountEnvelopeLockedUntil({ day }) : m.accountsLockedUntil({ day });
}
