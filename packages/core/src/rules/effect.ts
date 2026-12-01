import type { EntryKind } from "../category-store";

// What a rule makes of an entry (#25), apart from the database so that it is tested alone: the
// category and merchant it gives, or nothing when it does not apply (docs/data-model.md, v0.3,
// `rule`); and apart, the subject it attaches (#37), which follows no "first rule wins": every rule
// a line meets attaches its subject. A rule may instead make the line a transfer with an account kept
// by its balance (#214), in place of a category: the entry goes, as any transfer's side's does.

/** An entry a rule may classify: one whole line's, as it is now. */
export type RuleEntry = {
  readonly id: string;
  readonly kind: EntryKind;
  readonly categoryId: string;
  readonly merchantId: string | null;
  readonly classifiedBy: "default" | "rule" | "user";
  readonly ruleId: string | null;
};

/** An entry a rule may change, with its line's account and that account's currency. */
export type RuleLine = RuleEntry & { readonly accountId: string; readonly currency: string };

/** What a rule sets: a merchant, a category, either or both. */
export type RuleSets = {
  readonly setMerchantId: string | null;
  readonly setCategoryId: string | null;
};

/**
 * What a rule does: what it sets, or in its place a transfer with an account (`setTransfer`), none
 * once that account was deleted.
 */
export type RuleDoes = RuleSets & {
  readonly setTransfer: boolean;
  readonly transferAccountId: string | null;
};

/** The categories and the merchants' default categories a rule's effect reads. */
export type EffectFacts = {
  readonly categories: ReadonlyMap<
    string,
    { readonly kind: EntryKind; readonly archived: boolean }
  >;
  /** Each merchant's default category, when it has one. */
  readonly defaults: ReadonlyMap<string, string>;
};

/** What a rule reads: `EffectFacts`, and the accounts a transfer may be made with. */
export type RuleFacts = EffectFacts & {
  /**
   * By id, with their currency: open, and kept by their balance. A rule's account that is not among
   * them (kept by its lines, closed, or deleted) makes no transfer.
   */
  readonly transferAccounts: ReadonlyMap<string, { readonly currency: string }>;
};

/** An entry's category and merchant, as a rule leaves them. */
export type RuleTarget = { readonly categoryId: string; readonly merchantId: string | null };

/** The account kept by its balance a rule makes the line a transfer with: its entry goes. */
export type RuleTransfer = { readonly transferAccountId: string };

/** What a rule makes of an entry: classified, or its line a transfer's side (#214). */
export type RuleOutcome = RuleTarget | RuleTransfer;

/** Whether a rule makes the line a transfer, rather than classify its entry. */
export const isTransfer = (outcome: RuleOutcome): outcome is RuleTransfer =>
  "transferAccountId" in outcome;

/**
 * What a rule makes of an entry, or null when it does not apply. A rule's category applies to an
 * entry of its kind (an expense category to money that leaves) and not archived. A rule that sets
 * only a merchant gives the entry that merchant's default category when it is usable so, and keeps
 * its category otherwise. A rule that sets nothing applies to nothing.
 */
export function targetOf(sets: RuleSets, target: RuleEntry, facts: EffectFacts): RuleTarget | null {
  const usable = (categoryId: string) => {
    const found = facts.categories.get(categoryId);

    return found !== undefined && found.kind === target.kind && !found.archived;
  };

  if (sets.setCategoryId !== null) {
    return usable(sets.setCategoryId)
      ? { categoryId: sets.setCategoryId, merchantId: sets.setMerchantId ?? target.merchantId }
      : null;
  }

  if (sets.setMerchantId === null) {
    return null;
  }

  const fallback = facts.defaults.get(sets.setMerchantId);

  return {
    categoryId: fallback !== undefined && usable(fallback) ? fallback : target.categoryId,
    merchantId: sets.setMerchantId,
  };
}

/**
 * What a rule does to an entry, or null when it does not apply: `targetOf`, or in its place a
 * transfer with its account (#214), which applies to a line of another account, in that account's
 * currency, while that account is open and kept by its balance. A transfer's rule whose account
 * was deleted applies to nothing.
 */
export function outcomeOf(rule: RuleDoes, target: RuleLine, facts: RuleFacts): RuleOutcome | null {
  if (!rule.setTransfer) {
    return targetOf(rule, target, facts);
  }

  if (rule.transferAccountId === null) {
    return null;
  }

  const account = facts.transferAccounts.get(rule.transferAccountId);

  return account !== undefined &&
    account.currency === target.currency &&
    rule.transferAccountId !== target.accountId
    ? { transferAccountId: rule.transferAccountId }
    : null;
}

/**
 * Whether the rule `ruleId` would change the entry: its category, its merchant, or who classified
 * it. An entry the user classified as the rule would is left as theirs: nothing to change. A
 * transfer always changes it: the line is no transfer's side yet, since it has an entry.
 */
export const changes = (target: RuleEntry, ruleId: string, wanted: RuleOutcome) => {
  if (isTransfer(wanted)) {
    return true;
  }

  const differs =
    target.categoryId !== wanted.categoryId || target.merchantId !== wanted.merchantId;

  return target.classifiedBy === "user"
    ? differs
    : differs || target.classifiedBy !== "rule" || target.ruleId !== ruleId;
};

/** An entry as the subject part of a rule reads it. */
export type SubjectTarget = {
  readonly kind: EntryKind;
  /** The subjects it is attached to already. */
  readonly attached: ReadonlySet<string>;
  /** The subjects the user declined it for (`subject_entry_refused`). */
  readonly refused: ReadonlySet<string>;
};

/**
 * What a rule's subject does to an entry: `none` when it does not apply (no subject, an income, a
 * subject archived or that the user declined the entry for), `kept` when the entry has it already,
 * `attaches` otherwise. `open` holds the subjects not archived.
 */
export function subjectPart(
  subjectId: string | null,
  target: SubjectTarget,
  open: ReadonlySet<string>,
): "none" | "kept" | "attaches" {
  if (
    subjectId === null ||
    target.kind !== "expense" ||
    !open.has(subjectId) ||
    target.refused.has(subjectId)
  ) {
    return "none";
  }

  return target.attached.has(subjectId) ? "kept" : "attaches";
}

/**
 * The subjects `rules` attach to an entry, whatever the first-applying part does: each rule the
 * entry's line meets whose subject applies and is not the entry's yet, a subject once, by the first
 * of them in the rules' order. Attaching never takes a subject off.
 */
export function subjectsAttached<Rule extends { readonly attachSubjectId: string | null }>(
  rules: ReadonlyArray<Rule>,
  meets: (rule: Rule) => boolean,
  target: SubjectTarget,
  open: ReadonlySet<string>,
): ReadonlyArray<{ readonly rule: Rule; readonly subjectId: string }> {
  const chosen: Array<{ readonly rule: Rule; readonly subjectId: string }> = [];
  const taken = new Set(target.attached);

  for (const rule of rules) {
    const subjectId = rule.attachSubjectId;

    if (
      subjectId !== null &&
      !taken.has(subjectId) &&
      subjectPart(subjectId, target, open) === "attaches" &&
      meets(rule)
    ) {
      taken.add(subjectId);
      chosen.push({ rule, subjectId });
    }
  }

  return chosen;
}

/**
 * The first of `rules`, in their order, that the entry's line meets and that applies to the entry,
 * with what it makes of it; null when none does. A rule that sets only a subject is no candidate;
 * one whose transfer applies is, in its turn.
 */
export function firstApplying<Rule extends RuleDoes>(
  rules: ReadonlyArray<Rule>,
  meets: (rule: Rule) => boolean,
  target: RuleLine,
  facts: RuleFacts,
): { readonly rule: Rule; readonly wanted: RuleOutcome } | null {
  for (const rule of rules) {
    const wanted = meets(rule) ? outcomeOf(rule, target, facts) : null;

    if (wanted !== null) {
      return { rule, wanted };
    }
  }

  return null;
}
