import {
  account,
  category,
  entry,
  entryPart,
  merchant,
  merchantAlias,
  statementLine,
} from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, eq, inArray, isNotNull, lt, ne, sql } from "drizzle-orm";

import { institutionNameOf } from "../institutions/columns";
import type { DefaultScope } from "../merchants/default-classification";
import { merchantKey } from "../merchants/labels";
import { issuerKeys, namesAnyIssuer } from "./top-up-match";

// A top-up of a benefit card kept by its balance (#28, #31): with no line of the card's to match it
// with, the bank line that names the card's issuer, by its institution or an alias (#215), goes to
// the card's category, as the card's own
// movement does. Still classified by default, a guess a rule overwrites and the review lists. It is
// applied where the merchants' defaults are (`classifyByMerchants`), after them, so that whatever
// moves entries by default leaves top-ups in their card's category.

/** How many entry ids one update names. */
const CHUNK = 500;

/** A benefit card as it was before an edit: its issuer's names, currency and category then. */
export type FormerCard = {
  readonly institution: string | null;
  readonly issuerAliases: ReadonlyArray<string>;
  readonly currency: string;
  readonly balanceCategoryId: string | null;
};

/**
 * Puts each entry still classified by default, an expense of one bank line that names the issuer of
 * exactly one benefit card, a card kept by its balance with an expense category not archived, in
 * that category, within `scope`; and one a card no longer sends there back to its kind's fallback,
 * `former` being a card as an edit found it (its category cleared or its issuer renamed since).
 * Gives how many moved.
 */
export async function topUpsToBalanceCategories(
  transaction: UserTransaction,
  scope: DefaultScope,
  former?: FormerCard,
): Promise<number> {
  if ("lineIds" in scope && scope.lineIds.length === 0) {
    return 0;
  }

  const cards = (
    await transaction
      .select({
        id: account.id,
        mode: account.mode,
        currency: account.currency,
        institution: institutionNameOf(account.institutionId),
        issuerAliases: account.issuerAliases,
        categoryId: category.id,
        categoryKind: category.kind,
        archivedAt: category.archivedAt,
      })
      .from(account)
      .leftJoin(category, eq(category.id, account.balanceCategoryId))
      .where(eq(account.kind, "benefit"))
  ).flatMap((card) => {
    const issuers = issuerKeys(card.institution, card.issuerAliases);

    return issuers.length === 0 ? [] : [{ ...card, issuers }];
  });

  const kept = (card: (typeof cards)[number]) =>
    card.mode === "balance" && card.categoryKind === "expense" && card.archivedAt === null;

  const formerKeys = issuerKeys(former?.institution ?? null, former?.issuerAliases ?? []);

  const formerCard =
    former === undefined || formerKeys.length === 0 || former.balanceCategoryId === null
      ? null
      : { issuers: formerKeys, currency: former.currency, categoryId: former.balanceCategoryId };

  // A card with a category may have top-ups in it to move there, or back out once it no longer
  // qualifies; with none, there is nothing to do.
  if (formerCard === null && !cards.some((card) => card.categoryId !== null)) {
    return 0;
  }

  // The category each cleaned label's merchant has by default: a top-up there is where its
  // merchant's default puts it, and stays (`classifyByMerchants` keeps it there too).
  const defaults = await transaction
    .select({ alias: merchantAlias.alias, categoryId: merchant.defaultCategoryId })
    .from(merchantAlias)
    .innerJoin(merchant, eq(merchant.id, merchantAlias.merchantId))
    .where(isNotNull(merchant.defaultCategoryId));

  const defaultOf = new Map(defaults.map((row) => [row.alias, row.categoryId]));

  const [fallback] = await transaction
    .select({ id: category.id })
    .from(category)
    .where(and(eq(category.isFallback, true), eq(category.kind, "expense")))
    .limit(1);

  const rows = await transaction
    .select({
      id: entry.id,
      categoryId: entry.categoryId,
      currency: account.currency,
      label: statementLine.label,
      memo: statementLine.memo,
      counterpartyName: statementLine.counterpartyName,
    })
    .from(entry)
    .innerJoin(entryPart, eq(entryPart.entryId, entry.id))
    .innerJoin(statementLine, eq(statementLine.id, entryPart.lineId))
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .where(
      and(
        eq(entry.classifiedBy, "default"),
        eq(entry.kind, "expense"),
        ne(account.kind, "benefit"),
        lt(statementLine.amountMinor, 0),
        sql`(select count(*) from entry_part p where p.entry_id = ${entry.id}) = 1`,
        // A line paying a loan's instalment (#286): its schedule placed its expense.
        sql`not exists (select 1 from loan_instalment i where i.line_id = ${statementLine.id})`,
        "lineIds" in scope ? inArray(entryPart.lineId, [...scope.lineIds]) : undefined,
      ),
    );

  const byTarget = new Map<string, Array<string>>();

  for (const row of rows) {
    const texts = [row.label, row.memo, row.counterpartyName];

    const named = cards.filter(
      (card) => card.currency === row.currency && namesAnyIssuer(texts, card.issuers),
    );

    const [only, ...others] = named;
    const sent = only === undefined || others.length > 0 || !kept(only) ? null : only.categoryId;

    // A top-up a card no longer sends to its category (kept by its lines now, its category
    // archived or cleared, a second card of the same issuer, its issuer renamed or an alias taken
    // away, #215) goes back to its
    // kind's fallback, unless that category is its merchant's own default: the merchants'
    // defaults, run before, already moved one whose merchant has another.
    const key = merchantKey(row.label, row.counterpartyName);
    const ownDefault = key === null ? undefined : defaultOf.get(key);

    const stale =
      ownDefault !== row.categoryId &&
      (named.some((card) => card.categoryId === row.categoryId) ||
        (formerCard !== null &&
          formerCard.categoryId === row.categoryId &&
          formerCard.currency === row.currency &&
          namesAnyIssuer(texts, formerCard.issuers)));

    const target = sent ?? (stale ? (fallback?.id ?? null) : null);

    if (target !== null && target !== row.categoryId) {
      byTarget.set(target, [...(byTarget.get(target) ?? []), row.id]);
    }
  }

  let moved = 0;

  for (const [categoryId, ids] of byTarget) {
    for (let start = 0; start < ids.length; start += CHUNK) {
      const updated = await transaction
        .update(entry)
        .set({ categoryId })
        .where(
          and(
            inArray(entry.id, ids.slice(start, start + CHUNK)),
            eq(entry.classifiedBy, "default"),
          ),
        )
        .returning({ id: entry.id });

      moved += updated.length;
    }
  }

  return moved;
}
