import { entry, merchant, merchantAlias, rule, statementLine } from "@gousset/db/schema/ledger";
import { UserData } from "@gousset/db/user-data";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { Effect, Option } from "effect";

import { takeCategoryTurn } from "../category-turn";
import { notOperationCash } from "../investments/cash";
import { conditionMerchantsIn } from "../rules/rules";
import { classifyByMerchants } from "./default-classification";
import { giveKnownDefaultsIn } from "./known-merchants";
import { forgetLinelessIn } from "./lineless";
import { formerMerchantKey, keyBeforeCardForms, merchantKey, merchantName } from "./labels";
import type { MerchantKey } from "./labels";
import { recogniseIn } from "./merchants";
import type { Recognised } from "./merchants";
import { refundMerchantsIn } from "./refund-merchants";
import { isUntouched, mergeTownMerchantsIn } from "./town-merge";
import type { AliasRow, MerchantRow } from "./town-merge";
import { shopsOfLines } from "./towns";

// The merchants made before the operation prefixes (#194; docs/data-model.md, v0.3, "Operation
// prefixes"), read again once at every boot: a merchant recognition made from a label's prefix
// (`ANN CARTE SHOPLY`, `F COTISATION`, `ECH PRET`) names no line any longer, and goes when the
// user never touched it; its lines then get their merchant again, or none. Whatever the user
// changed stays as it is.

/**
 * What a re-read did: the merchants it forgot (made from an operation prefix, or from the `CARD` of
 * an English card label, #243), those it merged into another of the same shop in another town
 * (#193), then what the recognition added.
 */
export type Reread = Recognised & { readonly forgotten: number; readonly merged: number };

/** How many ids or cleaned labels one query names. */
const CHUNK = 500;

function chunked<T>(items: ReadonlyArray<T>): ReadonlyArray<ReadonlyArray<T>> {
  return Array.from({ length: Math.ceil(items.length / CHUNK) }, (_chunk, index) =>
    items.slice(index * CHUNK, (index + 1) * CHUNK),
  );
}

/**
 * The cleaned labels that a line (counted or held) gave before (`before`: the operation prefixes,
 * or the English card forms) and none gives now: what recognition named a merchant from, which
 * names no line any longer. A purchase's, sale's, dividend's or fee's cash is read by neither
 * (v0.6).
 */
async function staleAliases(
  transaction: UserTransaction,
  before: (label: string, counterpartyName: string | null) => MerchantKey | null,
): Promise<ReadonlySet<string>> {
  const labels = await transaction
    .selectDistinct({
      label: statementLine.label,
      counterpartyName: statementLine.counterpartyName,
    })
    .from(statementLine)
    .where(and(ne(statementLine.state, "discarded"), notOperationCash));

  const given = new Set<string>();
  const former = new Set<string>();

  for (const row of labels) {
    const key = merchantKey(row.label, row.counterpartyName);
    const was = before(row.label, row.counterpartyName);

    if (key !== null) {
      given.add(key);
    }

    if (was !== null && was !== key) {
      former.add(was);
    }
  }

  return new Set([...former].filter((key) => !given.has(key)));
}

/** Whether a merchant whose every cleaned label is stale is one the user never touched. */
type Untouched = (row: MerchantRow, aliases: ReadonlyArray<AliasRow>, named: boolean) => boolean;

/**
 * Forgets, in `owner`'s transaction, the merchants made from cleaned labels that no line gives
 * since the operation prefixes, each only when the user never touched it: every cleaned label it
 * has is such a one, and it still has the name recognition gave it from one of them; it has no
 * default category, is no intermediary, was never changed (a rename, a mark, a merge into it), and
 * no rule (what it sets or a condition) nor entry names it. Any other is left as it is. Gives how many went; their cleaned labels
 * go with them. Safe to run again: a second run finds none.
 */
export async function forgetOperationMerchantsIn(transaction: UserTransaction): Promise<number> {
  return forgetStaleIn(
    transaction,
    await staleAliases(transaction, formerMerchantKey),
    (row, aliases, named) =>
      aliases.some(({ alias }) => merchantName(alias) === row.name) &&
      row.defaultCategoryId === null &&
      !row.intermediary &&
      row.updatedAt.getTime() === row.createdAt.getTime() &&
      !named,
  );
}

/**
 * Forgets, in `owner`'s transaction, the merchants made from cleaned labels that no line gives
 * since the English card forms (#243): "Card", of `CARD` that `CARD 12/03 PIZZA NOVA` and
 * `CARD 14/03 FRESHMART` both gave, each only when the user never touched it (`isUntouched`, as the
 * merge of the towns reads it: recognition made it with a cleaned label of its and named it from
 * one, and nothing the user did since, a rename, a merge, a split, a default category, a mark, a
 * rule or an entry naming it, changed it) and every cleaned label it has is such a one. Any other is
 * left as it is. Gives how many went; their cleaned labels go with them, and the next recognition
 * gives each line its shop. The boot runs it once per user (`UserData.rereadingCardLabels`); run
 * again, it finds none.
 */
export async function forgetCardMerchantsIn(transaction: UserTransaction): Promise<number> {
  return forgetStaleIn(
    transaction,
    await staleAliases(transaction, keyBeforeCardForms),
    (row, aliases, named) => isUntouched(row, aliases, new Map(), named),
  );
}

/**
 * Forgets the merchants whose every cleaned label is `stale` and that `untouched` says the user
 * never touched. Gives how many went.
 */
async function forgetStaleIn(
  transaction: UserTransaction,
  stale: ReadonlySet<string>,
  untouched: Untouched,
): Promise<number> {
  if (stale.size === 0) {
    return 0;
  }

  const owners = new Set<string>();
  const conditioned = await conditionMerchantsIn(transaction);

  for (const part of chunked([...stale])) {
    const rows = await transaction
      .select({ merchantId: merchantAlias.merchantId })
      .from(merchantAlias)
      .where(inArray(merchantAlias.alias, [...part]));

    for (const row of rows) {
      owners.add(row.merchantId);
    }
  }

  const forgotten: Array<string> = [];

  for (const part of chunked([...owners])) {
    const ids = [...part];

    // Locked first: a rule or an entry naming one of them waits, or is seen below.
    const merchants = await transaction
      .select({
        id: merchant.id,
        name: merchant.name,
        defaultCategoryId: merchant.defaultCategoryId,
        intermediary: merchant.isIntermediary,
        createdAt: merchant.createdAt,
        updatedAt: merchant.updatedAt,
      })
      .from(merchant)
      .where(inArray(merchant.id, ids))
      .for("update");

    const aliases = await transaction
      .select({
        alias: merchantAlias.alias,
        merchantId: merchantAlias.merchantId,
        createdAt: merchantAlias.createdAt,
      })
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

    const aliasesOf = new Map<string, Array<AliasRow>>();

    for (const row of aliases) {
      const own = aliasesOf.get(row.merchantId) ?? [];

      own.push({ alias: row.alias, createdAt: row.createdAt });
      aliasesOf.set(row.merchantId, own);
    }

    for (const row of merchants) {
      const own = aliasesOf.get(row.id) ?? [];

      if (
        own.length > 0 &&
        own.every(({ alias }) => stale.has(alias)) &&
        untouched(row, own, named.has(row.id))
      ) {
        forgotten.push(row.id);
      }
    }
  }

  let deleted = 0;

  for (const part of chunked(forgotten)) {
    const rows = await transaction
      .delete(merchant)
      .where(
        and(
          inArray(merchant.id, [...part]),
          sql`${merchant.defaultCategoryId} is null`,
          eq(merchant.isIntermediary, false),
          sql`${merchant.updatedAt} = ${merchant.createdAt}`,
        ),
      )
      .returning({ id: merchant.id });

    deleted += rows.length;
  }

  return deleted;
}

/**
 * Gives, in `owner`'s transaction, the merchants of a well-known name that the user never touched
 * and that have no default their default category (#196, `giveKnownDefaultsIn`), then classifies
 * the entries: only those still classified by default move, and stay so. The boot runs it once per
 * user made before (`UserData.givingKnownMerchantDefaults`); a user made since gets it as
 * recognition makes each merchant. Gives how many merchants got one.
 */
export async function giveKnownMerchantDefaultsIn(
  transaction: UserTransaction,
  owner: string,
): Promise<number> {
  await takeCategoryTurn(transaction, owner);

  const labels = await transaction
    .selectDistinct({
      label: statementLine.label,
      counterpartyName: statementLine.counterpartyName,
    })
    .from(statementLine)
    // An operation's cash names no merchant (v0.6), as recognition reads it.
    .where(and(ne(statementLine.state, "discarded"), notOperationCash));

  const given = await giveKnownDefaultsIn(transaction, shopsOfLines(labels));

  if (given > 0) {
    await classifyByMerchants(transaction, { every: true });
  }

  return given;
}

/**
 * Reads `owner`'s merchants again (#194), what the app does once at every boot: merges, once per
 * user, those made one per town of a shop that the user never touched (#193,
 * `mergeTownMerchantsIn`, in a transaction of its own that marks the user); forgets, once per user,
 * those made from the `CARD` of an English card label that the user never touched (#243,
 * `forgetCardMerchantsIn`, in a transaction of its own that marks the user); gives, once per user,
 * those of a well-known name that the user never touched their default category (#196,
 * `giveKnownMerchantDefaultsIn`, in a transaction of its own that marks the user); then forgets those
 * made from an operation prefix that the user never touched (`forgetOperationMerchantsIn`) and
 * those no line names that recognition made and the user set nothing on (#403,
 * `forgetLinelessIn`), and recognises the merchant of every line whose cleaned label names none yet, in one transaction.
 */
export const rereadMerchants = (owner: string) =>
  Effect.gen(function* () {
    const userData = yield* UserData;

    const merged = yield* userData
      .mergingTownMerchants(owner, (transaction) => mergeTownMerchantsIn(transaction))
      .pipe(Effect.map(Option.getOrElse(() => 0)));

    const cards = yield* userData
      .rereadingCardLabels(owner, (transaction) => forgetCardMerchantsIn(transaction))
      .pipe(Effect.map(Option.getOrElse(() => 0)));

    yield* userData.givingKnownMerchantDefaults(owner, (transaction) =>
      giveKnownMerchantDefaultsIn(transaction, owner),
    );

    const name = yield* userData.nameOf(owner);

    return yield* userData.transaction(owner, async (transaction): Promise<Reread> => {
      await takeCategoryTurn(transaction, owner);

      const forgotten = await forgetOperationMerchantsIn(transaction);
      const lineless = await forgetLinelessIn(transaction);
      const recognised = await recogniseIn(transaction, owner, name);

      return { ...recognised, forgotten: cards + forgotten + lineless, merged };
    });
  });
