import { m } from "@gousset/i18n/messages";
import { formatCount } from "@gousset/ui/lib/count";

import type { SubjectDeletionRuleView, SubjectDeletionView } from "@/functions/subjects";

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

/** A subject's own name, from its path ("House > Garden shed" is Garden shed). */
const ownName = (path: string) => path.split(" > ").at(-1) ?? path;

/**
 * Why a subject cannot be deleted (#301): the subjects within it, to delete or move first, and the
 * lines that pay it back, to detach first.
 */
export function subjectNotDeletableMessage(
  name: string,
  refusal: { readonly children: ReadonlyArray<string>; readonly paybackLines: number },
  locale: string,
): string {
  const { children, paybackLines } = refusal;
  const within = listed(children.map(ownName), locale);
  const count = formatCount(paybackLines, locale);

  const childrenText =
    children.length === 1
      ? m.subjectsDeleteRefusedChildrenOne({ name, children: within })
      : m.subjectsDeleteRefusedChildrenOther({ name, children: within });

  const paybackText = isOne(paybackLines, locale)
    ? m.subjectsDeleteRefusedPaybackOne({ name, count })
    : m.subjectsDeleteRefusedPaybackOther({ name, count });

  return [
    ...(children.length === 0 ? [] : [childrenText]),
    ...(paybackLines === 0 ? [] : [paybackText]),
  ].join(" ");
}

/**
 * What a subject's deletion's confirmation says (#301): gone for good, how many expenses lose it
 * (they keep their category), each rule deleted or taken off it, worded by `worded` as the rules
 * page words its conditions, and that archiving keeps them.
 */
export function subjectDeletionDescription(
  deletion: SubjectDeletionView,
  worded: (rule: SubjectDeletionRuleView) => string,
  locale: string,
): string {
  const count = formatCount(deletion.expenses, locale);

  const expenses = isOne(deletion.expenses, locale)
    ? m.subjectsDeleteExpensesOne({ count })
    : m.subjectsDeleteExpensesOther({ count });

  const rules = deletion.rules.map((rule) =>
    rule.fate === "deleted"
      ? m.subjectsDeleteRuleDeleted({ rule: worded(rule) })
      : m.subjectsDeleteRuleDropped({ rule: worded(rule), sets: rule.sets.join(" · ") }),
  );

  return [
    m.subjectsDeleteDescription(),
    ...(deletion.expenses === 0 ? [] : [expenses]),
    ...rules,
    m.subjectsDeleteArchiveInstead(),
  ].join(" ");
}
