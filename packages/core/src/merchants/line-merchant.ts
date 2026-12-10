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
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Result } from "effect";

import { lineCategoryOf } from "../category-store";
import type { LineCategory } from "../category-store";
import { takeCategoryTurn } from "../category-turn";
import { LineNotFound } from "../errors";
import { issuerKeys, topUpCardOf } from "../expenses/top-up-match";
import { isId } from "../imports/rows";
import { institutionNameOf } from "../institutions/columns";
import { lookOf } from "../look";
import type { Look } from "../look";
import { targetOf } from "../rules/effect";
import { LineMerchantRefused } from "./errors";
import { merchantKey } from "./labels";
import { logoShaOf } from "./look-columns";

// A line's merchant, and who was paid behind an intermediary (#30; docs/data-model.md, v0.3). The
// intermediary is read from the label as a line's merchant is (its cleaned label's merchant, marked
// as one), so nothing follows marks, merges or moved labels; who was paid is the line's entry's
// `merchant_id`, which a rule or the user sets. An intermediary is never who was paid: an entry's
// merchant that is one (a mark or a merge after it was set) counts as none, and the line asks.

/** A merchant as a line names it, with how it is shown (#204). */
export type NamedMerchant = { readonly id: string; readonly name: string; readonly look: Look };

const lookColumns = { color: merchant.color, logoSha: logoShaOf(merchant.id) };

/**
 * The purchase a bank line paid the rest of (#417): a meal card's line its issuer topped up on the
 * bank card, as `topUpCardOf` reads it. The bank line is read as paid to the purchase's merchant.
 */
export type RestOf = {
  /** The card line, the purchase. */
  readonly lineId: string;
  /** The day the purchase was made: the card line's. */
  readonly bookedOn: string;
  /** Who the purchase paid: its cleaned label's merchant, when that is no intermediary. */
  readonly merchant: NamedMerchant | null;
};

/** A bank line that paid the rest of a purchase, with the card line's cleaned label. */
type TopUpRead = {
  readonly lineId: string;
  readonly cardLineId: string;
  readonly cardBookedOn: string;
  readonly cardKey: string | null;
};

const side = alias(entryPart, "side");
const card = alias(statementLine, "card");
const cardAccount = alias(account, "card_account");

/**
 * The bank lines among `lineIds` (every line of the user's, left out) that paid the rest of a
 * purchase (#417), by line: those paying an expense with a benefit card's line whose issuer they
 * name. Only expenses of several payments are read: a few a month. `purchaseIds` keeps those whose
 * purchase is one of these card lines (left out, any).
 */
async function topUpsOf(
  transaction: UserTransaction,
  lineIds?: ReadonlyArray<string>,
  purchaseIds?: ReadonlyArray<string>,
): Promise<ReadonlyMap<string, TopUpRead>> {
  if (lineIds?.length === 0 || purchaseIds?.length === 0) {
    return new Map();
  }

  const rows = await transaction
    .select({
      lineId: entryPart.lineId,
      label: statementLine.label,
      memo: statementLine.memo,
      counterpartyName: statementLine.counterpartyName,
      kind: account.kind,
      cardLineId: card.id,
      cardBookedOn: card.bookedOn,
      cardLabel: card.label,
      cardCounterpartyName: card.counterpartyName,
      cardKind: cardAccount.kind,
      institution: institutionNameOf(cardAccount.institutionId),
      issuerAliases: cardAccount.issuerAliases,
    })
    .from(entryPart)
    .innerJoin(statementLine, eq(statementLine.id, entryPart.lineId))
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .innerJoin(
      side,
      and(
        eq(side.entryId, entryPart.entryId),
        ne(side.lineId, entryPart.lineId),
        eq(side.role, "payment"),
      ),
    )
    .innerJoin(card, eq(card.id, side.lineId))
    .innerJoin(cardAccount, eq(cardAccount.id, card.accountId))
    .where(
      and(
        eq(entryPart.role, "payment"),
        lineIds === undefined ? undefined : inArray(entryPart.lineId, [...lineIds]),
        purchaseIds === undefined ? undefined : inArray(card.id, [...purchaseIds]),
      ),
    );

  const byLine = new Map<string, Array<(typeof rows)[number]>>();

  for (const row of rows) {
    const known = byLine.get(row.lineId);

    if (known === undefined) {
      byLine.set(row.lineId, [row]);
    } else {
      known.push(row);
    }
  }

  const topUps = new Map<string, TopUpRead>();

  for (const [lineId, sides] of byLine) {
    const [first] = sides;

    if (first === undefined) {
      continue;
    }

    const cardLineId = topUpCardOf(
      {
        benefit: first.kind === "benefit",
        texts: [first.label, first.memo, first.counterpartyName],
      },
      sides.map((each) => ({
        id: each.cardLineId,
        benefit: each.cardKind === "benefit",
        issuers: issuerKeys(each.institution, each.issuerAliases),
      })),
    );

    const purchase = sides.find((each) => each.cardLineId === cardLineId);

    if (purchase !== undefined) {
      topUps.set(lineId, {
        lineId,
        cardLineId: purchase.cardLineId,
        cardBookedOn: purchase.cardBookedOn,
        cardKey: merchantKey(purchase.cardLabel, purchase.cardCounterpartyName),
      });
    }
  }

  return topUps;
}

/** The merchants named by these cleaned labels, by label. */
async function merchantsByAlias(
  transaction: UserTransaction,
  keys: ReadonlyArray<string>,
): Promise<ReadonlyMap<string, LabelMerchant>> {
  if (keys.length === 0) {
    return new Map();
  }

  const rows = await transaction
    .select({
      alias: merchantAlias.alias,
      id: merchant.id,
      name: merchant.name,
      intermediary: merchant.isIntermediary,
      ...lookColumns,
    })
    .from(merchantAlias)
    .innerJoin(merchant, eq(merchant.id, merchantAlias.merchantId))
    .where(inArray(merchantAlias.alias, [...new Set(keys)]));

  return new Map(
    rows.map((row) => [
      row.alias,
      {
        id: row.id,
        name: row.name,
        intermediary: row.intermediary,
        look: lookOf(row.color, row.logoSha),
      },
    ]),
  );
}

/** The purchase each bank line among `lineIds` paid the rest of (#417), by line. */
async function restsOf(
  transaction: UserTransaction,
  lineIds: ReadonlyArray<string>,
): Promise<ReadonlyMap<string, RestOf>> {
  const topUps = await topUpsOf(transaction, lineIds);

  const named = await merchantsByAlias(
    transaction,
    [...topUps.values()].flatMap((topUp) => (topUp.cardKey === null ? [] : [topUp.cardKey])),
  );

  return new Map(
    [...topUps.values()].map((topUp) => {
      const found = topUp.cardKey === null ? undefined : named.get(topUp.cardKey);

      return [
        topUp.lineId,
        {
          lineId: topUp.cardLineId,
          bookedOn: topUp.cardBookedOn,
          merchant:
            found === undefined || found.intermediary
              ? null
              : { id: found.id, name: found.name, look: found.look },
        },
      ];
    }),
  );
}

/**
 * The bank lines that paid the rest of a purchase whose card line's cleaned label is one of
 * `aliases` (#417): lines of the merchant, as `LineMerchant.merchant` reads them. `purchaseIds`, the
 * card lines whose cleaned label is one of `aliases`, when the caller knows them, keeps the read to
 * the merchant's own purchases.
 */
export async function restLinesOf(
  transaction: UserTransaction,
  aliases: ReadonlySet<string>,
  purchaseIds?: ReadonlyArray<string>,
): Promise<ReadonlySet<string>> {
  if (aliases.size === 0) {
    return new Set();
  }

  const topUps = await topUpsOf(transaction, undefined, purchaseIds);

  return new Set(
    [...topUps.values()].flatMap((topUp) =>
      topUp.cardKey !== null && aliases.has(topUp.cardKey) ? [topUp.lineId] : [],
    ),
  );
}

/** Who a line paid, and through whom. */
export type LineMerchant = {
  /**
   * Who was paid: who paid back its refund linked into another line's expense (#560), else its
   * entry's merchant (a rule's or the user's), else its label's when that is no intermediary; null
   * for none known.
   */
  readonly merchant: NamedMerchant | null;
  /** The intermediary its label names, when it names one. */
  readonly intermediary: NamedMerchant | null;
  /**
   * Who was paid is asked of the user: the label names an intermediary, no merchant is set, and the
   * line is one entry of its own that a merchant can be set on.
   */
  readonly asks: boolean;
};

/** Who was paid, set on a line. */
export type LineMerchantAssigned = {
  readonly merchant: NamedMerchant;
  /** The merchant was made for it: none had the name. */
  readonly created: boolean;
  /**
   * The merchant's default category, which the entry went in as it was not classified yet; null
   * when its category stayed as it was.
   */
  readonly category: LineCategory | null;
};

type LabelMerchant = NamedMerchant & { readonly intermediary: boolean };

/** The line's one entry made of the whole line, as rules classify it; undefined for none. */
type WholeEntry = {
  readonly id: string;
  readonly kind: "expense" | "income";
  readonly categoryId: string;
  readonly merchantId: string | null;
  readonly classifiedBy: "default" | "rule" | "user";
  readonly ruleId: string | null;
};

type LineFacts = {
  readonly labelMerchant: LabelMerchant | undefined;
  /** The merchant of its entry when it has exactly one and that is no intermediary, else null. */
  readonly entryMerchant: NamedMerchant | null;
  readonly whole: WholeEntry | undefined;
  /** The purchase it paid the rest of (#417), when it is a meal card's top-up. */
  readonly restOf: RestOf | undefined;
};

const entryMerchant = alias(merchant, "entry_merchant");

const entryLook = {
  merchantColor: entryMerchant.color,
  merchantLogoSha: logoShaOf(entryMerchant.id),
};

/** Who paid back a refund linked into another line's expense (#560): its part's merchant. */
const refundMerchant = alias(merchant, "refund_merchant");

const refundLook = {
  refundId: refundMerchant.id,
  refundName: refundMerchant.name,
  refundIntermediary: refundMerchant.isIntermediary,
  refundColor: refundMerchant.color,
  refundLogoSha: logoShaOf(refundMerchant.id),
};

/** A part's merchant, as `refundLook` reads it. */
type RefundRead = {
  readonly refundId: string | null;
  readonly refundName: string | null;
  readonly refundIntermediary: boolean | null;
  readonly refundColor: string | null;
  readonly refundLogoSha: string | null;
};

/**
 * Who paid back a refund (#560): the merchant its line's own entry had before the link took it,
 * kept on its part; undefined for none, or for an intermediary, as an entry's merchant is read.
 */
function refundMerchantOf(part: RefundRead): NamedMerchant | undefined {
  return part.refundId === null || part.refundName === null || part.refundIntermediary !== false
    ? undefined
    : {
        id: part.refundId,
        name: part.refundName,
        look: lookOf(part.refundColor, part.refundLogoSha),
      };
}

/** What a line's merchant is read from; undefined for no line of the user's. */
async function factsOf(
  transaction: UserTransaction,
  lineId: string,
  lock: boolean,
): Promise<LineFacts | undefined> {
  if (!isId(lineId)) {
    return undefined;
  }

  const [line] = await transaction
    .select({
      id: statementLine.id,
      label: statementLine.label,
      counterpartyName: statementLine.counterpartyName,
      state: statementLine.state,
    })
    .from(statementLine)
    .where(eq(statementLine.id, lineId));

  if (line === undefined) {
    return undefined;
  }

  const key = merchantKey(line.label, line.counterpartyName);

  const [found] =
    key === null
      ? []
      : await transaction
          .select({
            id: merchant.id,
            name: merchant.name,
            intermediary: merchant.isIntermediary,
            ...lookColumns,
          })
          .from(merchantAlias)
          .innerJoin(merchant, eq(merchant.id, merchantAlias.merchantId))
          .where(eq(merchantAlias.alias, key));

  const named =
    found === undefined
      ? undefined
      : {
          id: found.id,
          name: found.name,
          intermediary: found.intermediary,
          look: lookOf(found.color, found.logoSha),
        };

  const query = transaction
    .select({
      id: entry.id,
      kind: entry.kind,
      categoryId: entry.categoryId,
      merchantId: entry.merchantId,
      merchantName: entryMerchant.name,
      merchantIntermediary: entryMerchant.isIntermediary,
      ...entryLook,
      ...refundLook,
      classifiedBy: entry.classifiedBy,
      ruleId: entry.ruleId,
      role: entryPart.role,
      parts:
        sql<number>`(select count(*) from ${entryPart} o where o.entry_id = ${entry.id})`.mapWith(
          Number,
        ),
    })
    .from(entryPart)
    .innerJoin(entry, eq(entry.id, entryPart.entryId))
    .leftJoin(entryMerchant, eq(entryMerchant.id, entry.merchantId))
    .leftJoin(refundMerchant, eq(refundMerchant.id, entryPart.merchantId))
    .where(eq(entryPart.lineId, line.id));

  const entries = lock ? await query.for("update", { of: entry }) : await query;
  const [only] = entries;
  const one = entries.length === 1 ? only : undefined;

  return {
    labelMerchant: named,
    entryMerchant:
      one === undefined
        ? null
        : (refundMerchantOf(one) ??
          (one.merchantId === null ||
          one.merchantName === null ||
          one.merchantIntermediary !== false
            ? null
            : {
                id: one.merchantId,
                name: one.merchantName,
                look: lookOf(one.merchantColor, one.merchantLogoSha),
              })),
    whole:
      line.state === "counted" && one !== undefined && one.parts === 1 && one.role === "payment"
        ? one
        : undefined,
    restOf: (await restsOf(transaction, [line.id])).get(line.id),
  };
}

function merchantOf(facts: LineFacts): LineMerchant {
  const named = facts.labelMerchant;

  const intermediary =
    named?.intermediary === true ? { id: named.id, name: named.name, look: named.look } : null;

  // A top-up's issuer stands between, as an intermediary does (#417): who was paid is the purchase's.
  const paid =
    facts.entryMerchant ??
    (facts.restOf === undefined
      ? named === undefined || named.intermediary
        ? null
        : { id: named.id, name: named.name, look: named.look }
      : facts.restOf.merchant);

  return {
    merchant: paid,
    intermediary,
    asks: intermediary !== null && paid === null && facts.whole !== undefined,
  };
}

/** A line as `merchantsOfLines` reads it. */
type NamingLine = {
  readonly id: string;
  readonly label: string;
  readonly counterpartyName: string | null;
};

/** Who lines paid, and the purchases some paid the rest of, by line. */
export type LinesNamed = {
  /** A line whose merchant is none known is left out. */
  readonly merchants: ReadonlyMap<string, NamedMerchant>;
  /** The meal card top-ups' purchases (#417); other lines are left out. */
  readonly rests: ReadonlyMap<string, RestOf>;
};

/**
 * Who each line paid, as `LineMerchant.merchant` says it, with its look (#204), and the purchase a
 * top-up paid the rest of (#417): for a page of the operations list, in a few queries whatever its
 * length.
 */
export async function merchantsOfLines(
  transaction: UserTransaction,
  lines: ReadonlyArray<NamingLine>,
): Promise<LinesNamed> {
  if (lines.length === 0) {
    return { merchants: new Map(), rests: new Map() };
  }

  const rests = await restsOf(
    transaction,
    lines.map((line) => line.id),
  );

  const keyOf = new Map(
    lines.map((line) => [line.id, merchantKey(line.label, line.counterpartyName)]),
  );

  const keys = [...new Set([...keyOf.values()].flatMap((key) => (key === null ? [] : [key])))];

  const named =
    keys.length === 0
      ? []
      : await transaction
          .select({
            alias: merchantAlias.alias,
            id: merchant.id,
            name: merchant.name,
            intermediary: merchant.isIntermediary,
            ...lookColumns,
          })
          .from(merchantAlias)
          .innerJoin(merchant, eq(merchant.id, merchantAlias.merchantId))
          .where(inArray(merchantAlias.alias, keys));

  const byAlias = new Map(named.map((row) => [row.alias, row]));

  const parts = await transaction
    .selectDistinct({
      lineId: entryPart.lineId,
      entryId: entry.id,
      merchantId: entryMerchant.id,
      merchantName: entryMerchant.name,
      merchantIntermediary: entryMerchant.isIntermediary,
      ...entryLook,
      ...refundLook,
    })
    .from(entryPart)
    .innerJoin(entry, eq(entry.id, entryPart.entryId))
    .leftJoin(entryMerchant, eq(entryMerchant.id, entry.merchantId))
    .leftJoin(refundMerchant, eq(refundMerchant.id, entryPart.merchantId))
    .where(
      inArray(
        entryPart.lineId,
        lines.map((line) => line.id),
      ),
    );

  const entriesOf = new Map<string, Array<(typeof parts)[number]>>();

  for (const part of parts) {
    const known = entriesOf.get(part.lineId);

    if (known === undefined) {
      entriesOf.set(part.lineId, [part]);
    } else {
      known.push(part);
    }
  }

  const merchants = new Map<string, NamedMerchant>();

  for (const line of lines) {
    const [only, ...others] = entriesOf.get(line.id) ?? [];
    const key = keyOf.get(line.id);
    const label = key === null || key === undefined ? undefined : byAlias.get(key);

    // Who paid back its refund (#560), else its one entry's merchant, when it is no intermediary, as
    // `factsOf` reads it.
    const own =
      only === undefined || others.length > 0
        ? undefined
        : (refundMerchantOf(only) ??
          (only.merchantId === null ||
          only.merchantName === null ||
          only.merchantIntermediary !== false
            ? undefined
            : {
                id: only.merchantId,
                name: only.merchantName,
                look: lookOf(only.merchantColor, only.merchantLogoSha),
              }));

    const rest = rests.get(line.id);

    // A top-up's issuer stands between, as an intermediary does (#417), as `merchantOf` reads it.
    const paid =
      own ??
      (rest === undefined
        ? label === undefined || label.intermediary
          ? undefined
          : { id: label.id, name: label.name, look: lookOf(label.color, label.logoSha) }
        : (rest.merchant ?? undefined));

    if (paid !== undefined) {
      merchants.set(line.id, paid);
    }
  }

  return { merchants, rests };
}

/** A line's raw labels, as `merchantKey` reads them. */
type RawLabels = { readonly label: string; readonly counterpartyName: string | null };

/** Whether the line's cleaned label is one of `keys`. */
export function hasKeyIn(line: RawLabels, keys: ReadonlySet<string>): boolean {
  const key = merchantKey(line.label, line.counterpartyName);

  return key !== null && keys.has(key);
}

/**
 * The labels among the distinct raw ones whose cleaned label is one of `keys`: every line that
 * has such a cleaned label has one of these labels, so reading the lines by them finds all.
 */
export function labelsOfKeys(
  distinct: ReadonlyArray<RawLabels>,
  keys: ReadonlySet<string>,
): ReadonlyArray<string> {
  return [...new Set(distinct.flatMap((row) => (hasKeyIn(row, keys) ? [row.label] : [])))];
}

/** How many lines `merchantsOfLines` is asked about at once. */
const NAMING_CHUNK = 5000;

/**
 * The lines, counted or held, that paid the merchant `merchantId`, as `merchantsOfLines` reads
 * them, so that the operations list shows a line under the merchant it was filtered by (#415).
 * A line's merchant is not stored, a cleaned label being read from its raw label: the lines whose
 * cleaned label is one of the merchant's, those whose entry was given it and the top-ups of its
 * purchases are read again as the list reads them, the merchant that comes out being the one
 * asked for. An id that is no merchant of the user's gives no line.
 */
export async function linesOfMerchant(
  transaction: UserTransaction,
  merchantId: string,
): Promise<ReadonlyArray<string>> {
  const [found] = await transaction
    .select({ id: merchant.id })
    .from(merchant)
    .where(eq(merchant.id, merchantId));

  if (found === undefined) {
    return [];
  }

  const aliases = await transaction
    .select({ alias: merchantAlias.alias })
    .from(merchantAlias)
    .where(eq(merchantAlias.merchantId, merchantId));

  const names = new Set(aliases.map((row) => row.alias));

  // Those whose entry was given it, and the refunds it paid back (#560).
  const given = await transaction
    .selectDistinct({ lineId: entryPart.lineId })
    .from(entry)
    .innerJoin(entryPart, eq(entryPart.entryId, entry.id))
    .where(or(eq(entry.merchantId, merchantId), eq(entryPart.merchantId, merchantId)));

  // A line's cleaned label is not stored: the distinct raw labels are read (a few thousand, however
  // many lines), and only the lines of those whose key is one of the merchant's are read again.
  const labels = await transaction
    .select({
      label: statementLine.label,
      counterpartyName: statementLine.counterpartyName,
    })
    .from(statementLine)
    .groupBy(statementLine.label, statementLine.counterpartyName);

  const labelsNamed = labelsOfKeys(labels, names);

  const byLabel =
    labelsNamed.length === 0
      ? []
      : await transaction
          .select({
            id: statementLine.id,
            state: statementLine.state,
            label: statementLine.label,
            counterpartyName: statementLine.counterpartyName,
          })
          .from(statementLine)
          .where(inArray(statementLine.label, labelsNamed));

  const ofLabels = byLabel.filter((line) => hasKeyIn(line, names));

  // The top-ups of the merchant's purchases only: a purchase is a line of one of its labels.
  const rests = await restLinesOf(
    transaction,
    names,
    ofLabels.map((line) => line.id),
  );

  const chosen = [...new Set([...given.map((row) => row.lineId), ...rests])];

  const chosenLines =
    chosen.length === 0
      ? []
      : await transaction
          .select({
            id: statementLine.id,
            label: statementLine.label,
            counterpartyName: statementLine.counterpartyName,
          })
          .from(statementLine)
          .where(and(inArray(statementLine.id, chosen), ne(statementLine.state, "discarded")));

  const byId = new Map(
    [...ofLabels.filter((line) => line.state !== "discarded"), ...chosenLines].map((line) => [
      line.id,
      line,
    ]),
  );

  const candidates = [...byId.values()];

  const own: Array<string> = [];

  for (let from = 0; from < candidates.length; from += NAMING_CHUNK) {
    const named = await merchantsOfLines(transaction, candidates.slice(from, from + NAMING_CHUNK));

    for (const [lineId, paid] of named.merchants) {
      if (paid.id === merchantId) {
        own.push(lineId);
      }
    }
  }

  return own;
}

/** The line's merchant and intermediary, in `owner`'s transaction; undefined for no such line. */
export async function lineMerchantIn(
  transaction: UserTransaction,
  lineId: string,
): Promise<LineMerchant | undefined> {
  const facts = await factsOf(transaction, lineId, false);

  return facts === undefined ? undefined : merchantOf(facts);
}

const parentCategory = alias(category, "parent");

/** The merchant's default category, when it is one the entry can go in: its kind, not archived. */
async function defaultCategoryFor(
  transaction: UserTransaction,
  merchantId: string,
  whole: WholeEntry,
): Promise<LineCategory | null> {
  const [row] = await transaction
    .select({
      id: category.id,
      name: category.name,
      parentName: parentCategory.name,
      kind: category.kind,
      icon: category.icon,
      color: category.color,
      parentColor: parentCategory.color,
      archivedAt: category.archivedAt,
    })
    .from(merchant)
    .innerJoin(category, eq(category.id, merchant.defaultCategoryId))
    .leftJoin(parentCategory, eq(parentCategory.id, category.parentId))
    .where(eq(merchant.id, merchantId));

  if (row === undefined) {
    return null;
  }

  // A merchant alone brings its default category as a rule's does (`targetOf`).
  const target = targetOf({ setMerchantId: merchantId, setCategoryId: null }, whole, {
    categories: new Map([[row.id, { kind: row.kind, archived: row.archivedAt !== null }]]),
    defaults: new Map([[merchantId, row.id]]),
  });

  return target?.categoryId === row.id && row.id !== whole.categoryId ? lineCategoryOf(row) : null;
}

type Refusal = LineNotFound | LineMerchantRefused;

/**
 * Sets who was paid on an intermediary's line, in `owner`'s transaction: the merchant named `name`
 * (any case, trimmed already), made when none has it. The entry is then the user's (`classified_by = user`, no
 * rule), and goes in the merchant's default category when it was not classified yet.
 */
export async function assignLineMerchantIn(
  transaction: UserTransaction,
  owner: string,
  lineId: string,
  name: string,
): Promise<Result.Result<LineMerchantAssigned, Refusal>> {
  // A default category read here stays as it is until this commits.
  await takeCategoryTurn(transaction, owner);

  const facts = await factsOf(transaction, lineId, true);

  if (facts === undefined) {
    return Result.fail(new LineNotFound({ lineId }));
  }

  if (facts.labelMerchant?.intermediary !== true) {
    return Result.fail(new LineMerchantRefused({ lineId, reason: "not_intermediary" }));
  }

  const whole = facts.whole;

  if (whole === undefined) {
    return Result.fail(new LineMerchantRefused({ lineId, reason: "not_one_entry" }));
  }

  const byName = () =>
    transaction
      .select({
        id: merchant.id,
        name: merchant.name,
        intermediary: merchant.isIntermediary,
        ...lookColumns,
      })
      .from(merchant)
      .where(sql`lower(${merchant.name}) = lower(${name})`)
      .limit(1);

  const [existing] = await byName();

  if (existing?.intermediary === true) {
    return Result.fail(new LineMerchantRefused({ lineId, reason: "intermediary_chosen" }));
  }

  const inserted =
    existing === undefined
      ? await transaction
          .insert(merchant)
          // Who was paid, named by the user (#403): never forgotten for having no line.
          .values({ userId: owner, name, madeByHand: true })
          .onConflictDoNothing({ target: [merchant.userId, merchant.name] })
          .returning({ id: merchant.id, name: merchant.name, ...lookColumns })
      : [];

  // A merchant of that name another transaction made meanwhile is found again.
  const [made] = inserted;
  const paid = existing ?? made ?? (await byName())[0];

  if (paid === undefined) {
    throw new Error("The merchant just made could not be read back.");
  }

  const moved =
    whole.classifiedBy === "default" ? await defaultCategoryFor(transaction, paid.id, whole) : null;

  await transaction
    .update(entry)
    .set({
      merchantId: paid.id,
      classifiedBy: "user",
      ruleId: null,
      categoryId: moved?.id ?? whole.categoryId,
    })
    .where(eq(entry.id, whole.id));

  return Result.succeed({
    merchant: { id: paid.id, name: paid.name, look: lookOf(paid.color, paid.logoSha) },
    created: made !== undefined,
    category: moved,
  });
}
