import {
  entry,
  entryPart,
  merchant,
  merchantAlias,
  merchantLogo,
  rule,
  statementLine,
} from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";

import { conditionMerchantsIn } from "../rules/rules";
import { refundMerchantsIn } from "./refund-merchants";
import { merchantKey, merchantName } from "./labels";

// The merchants no line names (#403; docs/data-model.md, v0.3, "Merchants no line names"): a
// cleaning that changed since (#194's transfers, an account's closure) left merchants with cleaned
// labels no line gives any longer. Those recognition made, which the user set nothing on, go; the
// others are listed as having no line, for the user to tidy up.

/** How many ids one query names. */
const CHUNK = 500;

function chunked<T>(items: ReadonlyArray<T>): ReadonlyArray<ReadonlyArray<T>> {
  return Array.from({ length: Math.ceil(items.length / CHUNK) }, (_chunk, index) =>
    items.slice(index * CHUNK, (index + 1) * CHUNK),
  );
}

/** A merchant recognition made, on which the user set nothing of its own columns. */
const bare = and(
  eq(merchant.madeByHand, false),
  isNull(merchant.defaultCategoryId),
  eq(merchant.isIntermediary, false),
  eq(merchant.subscriptionDismissed, false),
  isNull(merchant.color),
  sql`not exists (select 1 from ${merchantLogo} where ${merchantLogo.merchantId} = ${merchant.id})`,
);

/**
 * The ids of the merchants no line names, as a merchant's page counts its lines
 * (`MerchantDetail.lineCount`): no line but a discarded one has a cleaned label of theirs, and no
 * entry of such a line was given them by a rule or the user. Reads every line's label once.
 */
export async function linelessMerchantsIn(
  transaction: UserTransaction,
): Promise<ReadonlySet<string>> {
  const labels = await transaction
    .selectDistinct({
      label: statementLine.label,
      counterpartyName: statementLine.counterpartyName,
    })
    .from(statementLine)
    .where(ne(statementLine.state, "discarded"));

  const keys = new Set(labels.map((row) => merchantKey(row.label, row.counterpartyName)));

  const aliases = await transaction
    .select({ alias: merchantAlias.alias, merchantId: merchantAlias.merchantId })
    .from(merchantAlias);

  const given = await transaction
    .selectDistinct({ id: entry.merchantId })
    .from(entry)
    .innerJoin(entryPart, eq(entryPart.entryId, entry.id))
    .innerJoin(statementLine, eq(statementLine.id, entryPart.lineId))
    .where(and(isNotNull(entry.merchantId), ne(statementLine.state, "discarded")));

  const named = new Set([
    ...aliases.flatMap((row) => (keys.has(row.alias) ? [row.merchantId] : [])),
    ...given.flatMap((row) => (row.id === null ? [] : [row.id])),
    // A refund it paid back is a line of its (#560).
    ...(await refundMerchantsIn(transaction)),
  ]);

  const merchants = await transaction.select({ id: merchant.id }).from(merchant);

  return new Set(merchants.flatMap((row) => (named.has(row.id) ? [] : [row.id])));
}

/**
 * Forgets, in a user's transaction, the merchants no line names (`linelessMerchantsIn`) that
 * recognition made and the user set nothing on: not made by hand (`made_by_hand`), still named
 * after one of its cleaned labels (a rename is the user's), no default category, no intermediary
 * mark, no subscription answer, no colour, no logo, and no rule (what it sets or a condition) nor
 * entry naming it. Its cleaned labels go with it. Any other stays, listed as having no line. Each
 * import does it before recognising its lines, and the boot for every user, so that those left
 * before go too; run again, it finds none. Gives how many went.
 */
export async function forgetLinelessIn(transaction: UserTransaction): Promise<number> {
  const lineless = await linelessMerchantsIn(transaction);

  if (lineless.size === 0) {
    return 0;
  }

  const conditioned = await conditionMerchantsIn(transaction);
  const forgotten: Array<string> = [];

  for (const part of chunked([...lineless])) {
    const ids = [...part];

    // Locked first: a rule or an entry naming one of them waits, or is seen below.
    const merchants = await transaction
      .select({ id: merchant.id, name: merchant.name })
      .from(merchant)
      .where(and(inArray(merchant.id, ids), bare))
      .for("update");

    const aliases = await transaction
      .select({ alias: merchantAlias.alias, merchantId: merchantAlias.merchantId })
      .from(merchantAlias)
      .where(inArray(merchantAlias.merchantId, ids));

    const ruled = await transaction
      .selectDistinct({ id: rule.setMerchantId })
      .from(rule)
      .where(inArray(rule.setMerchantId, ids));

    const paid = await transaction
      .selectDistinct({ id: entry.merchantId })
      .from(entry)
      .where(inArray(entry.merchantId, ids));

    const named = new Set([
      ...[...ruled, ...paid].map((row) => row.id),
      ...conditioned,
      ...(await refundMerchantsIn(transaction, ids)),
    ]);

    const namesOf = new Map<string, Array<string>>();

    for (const row of aliases) {
      const own = namesOf.get(row.merchantId) ?? [];

      own.push(merchantName(row.alias));
      namesOf.set(row.merchantId, own);
    }

    for (const row of merchants) {
      if (!named.has(row.id) && (namesOf.get(row.id) ?? []).includes(row.name)) {
        forgotten.push(row.id);
      }
    }
  }

  let deleted = 0;

  for (const part of chunked(forgotten)) {
    const rows = await transaction
      .delete(merchant)
      .where(and(inArray(merchant.id, [...part]), bare))
      .returning({ id: merchant.id });

    deleted += rows.length;
  }

  return deleted;
}
