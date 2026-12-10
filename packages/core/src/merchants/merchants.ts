import { createHash } from "node:crypto";

import {
  account,
  category,
  entry,
  entryPart,
  merchant,
  merchantAlias,
  merchantLogo,
  rule,
  statementLine,
} from "@gousset/db/schema/ledger";
import { plannedPayment } from "@gousset/db/schema/planned";
import { UserData } from "@gousset/db/user-data";
import type { QueryFailed, UserTransaction } from "@gousset/db/user-data";
import { and, asc, count, eq, exists, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { alias as aliasOf } from "drizzle-orm/pg-core";
import { Context, Effect, Layer, Result, Schema } from "effect";

import { lineCategoryOf } from "../category-store";
import type { LineCategory } from "../category-store";
import { takeCategoryTurn } from "../category-turn";
import { CategoryNotFound, CategoryRefused, LineNotFound } from "../errors";
import { isId } from "../imports/rows";
import { institutionNameOf } from "../institutions/columns";
import { notOperationCash } from "../investments/cash";
import { NEWEST_FIRST } from "../line-order";
import { LogoMediaType, checkLogo, logoVersion, lookOf } from "../look";
import type { Look, LookColor } from "../look";
import { moveMerchantConditionsIn } from "../rules/rules";
import { classifyByMerchants } from "./default-classification";
import { isKnownIntermediary } from "./intermediaries";
import { giveKnownDefaultsIn } from "./known-merchants";
import { assignLineMerchantIn, lineMerchantIn, restLinesOf } from "./line-merchant";
import type { LineMerchant, LineMerchantAssigned } from "./line-merchant";
import type { Money } from "../month";
import { today } from "../today";
import type { LineMerchantRefused, RuleNamed } from "./errors";
import {
  MerchantAliasNotFound,
  MerchantLabelRefused,
  MerchantLabelTaken,
  MerchantLogoNotFound,
  MerchantLogoRefused,
  MerchantMergeRefused,
  MerchantNameRefused,
  MerchantNameTaken,
  MerchantNameUnknown,
  MerchantNamedByRules,
  MerchantNotFound,
} from "./errors";
import { MAX_KEY_LENGTH, assignMerchants, compactOf, merchantKey, nameKey } from "./labels";
import { logoShaOf } from "./look-columns";
import type { KnownKey } from "./labels";
import { linelessMerchantsIn } from "./lineless";
import { ownLabels } from "./own-labels";
import { shopsOfLines } from "./towns";

// The merchants (#24): who was paid, recognised from the lines' raw labels (`./labels`), each
// user's own, renamed, merged and split by the user. A line is a merchant's when its label cleans
// to one of the merchant's aliases; the line itself is never changed (docs/data-model.md, v0.3).
// A merchant may have a default category (#23), which a merge of categories moves and archiving
// keeps (`../categories`, `setMerchantDefaultCategory` sets it).

/**
 * The longest name a merchant may have, once trimmed: the longest a key may be, so that a merchant
 * recognised from a long label can be renamed as it is, and named as a move's target.
 */
export const MAX_MERCHANT_NAME = MAX_KEY_LENGTH;

/** How many merchants a page lists when none is asked for, and the most. */
export const DEFAULT_MERCHANTS_LISTED = 100;
export const MAX_MERCHANTS_LISTED = 500;

/**
 * How many of the newest lines a merchant's page reads to find its own, and how many it shows. A
 * line's merchant is read from its label, cleaned in code, not stored: the page reads the latest
 * lines and keeps the merchant's.
 */
export const MERCHANT_LINES_SCANNED = 5000;
export const MERCHANT_LINES_SHOWN = 20;

/** A merchant as a list gives it. */
export type MerchantSummary = {
  readonly id: string;
  readonly name: string;
  /** How many cleaned labels name it. */
  readonly aliases: number;
  /** A payment intermediary (#30): its lines' labels hide who was paid. */
  readonly intermediary: boolean;
  /** How it is shown (#204): its logo, or its initials on a colour. */
  readonly look: Look;
};

/** A merchant the user makes by hand (#204). */
export type MerchantInput = {
  readonly name: string;
  /** The category its entries go in by default; null for none. */
  readonly defaultCategoryId: string | null;
  readonly intermediary: boolean;
  /** A colour of the palette; null for the automatic one. */
  readonly color: LookColor | null;
  /** Labels that name it, each cleaned as a bank's (`merchantKey`); repeated ones count once. */
  readonly aliases: ReadonlyArray<string>;
};

/** What an edit of a merchant changes (#204); a field left out stays as it is. */
export type MerchantEdit = {
  readonly name?: string;
  /** Null clears it. */
  readonly defaultCategoryId?: string | null;
  readonly intermediary?: boolean;
  /** Null gives back the automatic one. */
  readonly color?: LookColor | null;
  /** Labels that name it from now on, as `MerchantInput.aliases`; one never comes off here. */
  readonly addAliases?: ReadonlyArray<string>;
};

/** A merchant's logo, as served. */
export type MerchantLogo = {
  readonly mediaType: LogoMediaType;
  readonly content: Uint8Array<ArrayBuffer>;
  /** What `Look.logo` says of it. */
  readonly version: string;
};

/** What a list of the merchants asks for; every field may be left out. */
export type MerchantSearch = {
  /** A piece of the name or of a cleaned label, any case, accents aside. Blank for none. */
  readonly text?: string;
  /** The `next` of the page before. */
  readonly after?: string;
  /** How many merchants: 100 by default, 1 to 500. */
  readonly limit?: number;
  /** Only the merchants no line names (#403), for the user to tidy up. */
  readonly lineless?: boolean;
};

/** A merchant as a list gives it, with whether any line names it. */
export type ListedMerchant = MerchantSummary & {
  /**
   * No line names it (#403), as its page counts them (`MerchantDetail.lineCount`): one recognition
   * made goes at the next import or boot unless the user set something on it.
   */
  readonly lineless: boolean;
};

/** A page of merchants, by name. */
export type MerchantPage = {
  readonly merchants: ReadonlyArray<ListedMerchant>;
  /** Give it as `after` for the next page; null on the last one. */
  readonly next: string | null;
  /** How many merchants match in all, whatever the page. */
  readonly total: number;
};

/** A line paid to (or by) a merchant. */
export type MerchantLine = {
  readonly id: string;
  readonly bookedOn: string;
  readonly label: string;
  readonly amount: Money;
  readonly account: {
    readonly id: string;
    readonly name: string;
    readonly institution: string | null;
  };
};

/** A merchant's default category, archived or not: it keeps one archived after it was chosen. */
export type MerchantDefaultCategory = LineCategory & { readonly archived: boolean };

/** A merchant with all that names it, and its latest lines. */
export type MerchantDetail = {
  readonly id: string;
  readonly name: string;
  /** A payment intermediary (#30): its lines' labels hide who was paid. */
  readonly intermediary: boolean;
  /** How it is shown (#204). */
  readonly look: Look;
  /** The user said its payments are no subscription (#34): none is proposed for it. */
  readonly subscriptionDismissed: boolean;
  /** The category its entries go in by default; null for none. */
  readonly defaultCategory: MerchantDefaultCategory | null;
  /** The cleaned labels that name it, in alphabetical order. */
  readonly aliases: ReadonlyArray<string>;
  /**
   * How many lines are its own in all, discarded ones aside: those its cleaned labels name, and
   * those whose entry a rule or the user gave it (#30). What its deletion leaves without one.
   */
  readonly lineCount: number;
  /** Its latest counted lines, newest first, among the `MERCHANT_LINES_SCANNED` newest lines. */
  readonly lines: ReadonlyArray<MerchantLine>;
};

/** What a recognition added. */
export type Recognised = { readonly merchants: number; readonly aliases: number };

/** A cleaned label moved to another merchant: the one it left, the one it went to. */
export type AliasMoved = {
  readonly alias: string;
  readonly from: MerchantSummary;
  readonly to: MerchantSummary;
  /** The merchant it went to was made for it. */
  readonly created: boolean;
};

/** A merchant deleted (#333): its name, how many cleaned labels went with it, and its lines. */
export type MerchantDeleted = {
  readonly name: string;
  readonly aliases: number;
  /** Its lines, as `MerchantDetail.lineCount` counts them: they have no merchant now. */
  readonly lines: number;
};

/** A merge done: the merchant kept, with what it took over. */
export type Merged = {
  readonly into: MerchantSummary;
  readonly merged: string;
  readonly aliasesMoved: number;
};

type Failure = QueryFailed;

/** Why a merchant made or edited by hand is refused (#204). */
export type MerchantWriteRefusal =
  | MerchantNameRefused
  | MerchantNameTaken
  | MerchantLabelRefused
  | MerchantLabelTaken
  | CategoryNotFound
  | CategoryRefused;

/** The merchants, for the user `owner` of each call. */
export class Merchants extends Context.Service<
  Merchants,
  {
    /**
     * The merchants by name, those whose name or a cleaned label contains `text` when given, only
     * those no line names when `lineless`.
     */
    readonly list: (
      owner: string,
      query: {
        readonly text: string | null;
        readonly after: string | null;
        readonly limit: number;
        readonly lineless: boolean;
      },
    ) => Effect.Effect<MerchantPage, Failure>;
    /** One merchant, its cleaned labels and its latest lines booked on or before `day`. */
    readonly show: (
      owner: string,
      merchantId: string,
      day: string,
    ) => Effect.Effect<MerchantDetail, MerchantNotFound | Failure>;
    /** The merchant of that name, in any case. */
    readonly named: (
      owner: string,
      name: string,
    ) => Effect.Effect<MerchantSummary, MerchantNameUnknown | Failure>;
    /** Renames it; refused when another merchant has the name. */
    readonly rename: (
      owner: string,
      merchantId: string,
      name: string,
    ) => Effect.Effect<
      MerchantSummary,
      MerchantNotFound | MerchantNameRefused | MerchantNameTaken | Failure
    >;
    /**
     * Moves a cleaned label of the merchant `merchantId` to the merchant named `to` (any case),
     * made when none has that name: how a merchant that joined two shops is split. Refused for a
     * cleaned label that is not that merchant's.
     */
    readonly moveAlias: (
      owner: string,
      merchantId: string,
      alias: string,
      to: string,
    ) => Effect.Effect<
      AliasMoved,
      MerchantNotFound | MerchantAliasNotFound | MerchantNameRefused | Failure
    >;
    /** Merges `merchantId` into `intoId`: its cleaned labels move, then it is deleted. */
    readonly merge: (
      owner: string,
      merchantId: string,
      intoId: string,
    ) => Effect.Effect<Merged, MerchantNotFound | MerchantMergeRefused | Failure>;
    /**
     * Deletes a merchant (#333), with its cleaned labels and its logo. Its lines keep their category
     * and have no merchant; those its labels named are marked as naming no one (`names_no_one`),
     * so that no recognition makes a merchant of those labels again, a new line of them included:
     * the user makes one by hand. Refused while a rule names it.
     */
    readonly delete: (
      owner: string,
      merchantId: string,
    ) => Effect.Effect<MerchantDeleted, MerchantNotFound | MerchantNamedByRules | Failure>;
    /** Recognises the merchants of every line whose cleaned label names none yet. */
    readonly recognise: (owner: string) => Effect.Effect<Recognised, Failure>;
    /**
     * Makes a merchant by hand (#204), with its default category, its mark, its colour and the
     * labels that name it, in one transaction: refused for a name taken or refused, a category
     * gone or archived, a label that cleans to nothing or names another merchant.
     */
    readonly create: (
      owner: string,
      input: MerchantInput,
    ) => Effect.Effect<MerchantSummary, MerchantWriteRefusal | Failure>;
    /** Changes what `edit` gives of a merchant, in one transaction, refused as `create` is. */
    readonly edit: (
      owner: string,
      merchantId: string,
      edit: MerchantEdit,
    ) => Effect.Effect<MerchantSummary, MerchantNotFound | MerchantWriteRefusal | Failure>;
    /** Sets its logo (#204), replacing the one it had; refused for no byte, too many, or a type. */
    readonly setLogo: (
      owner: string,
      merchantId: string,
      content: Uint8Array,
    ) => Effect.Effect<Look, MerchantNotFound | MerchantLogoRefused | Failure>;
    /** Removes its logo, when it has one: its avatar is shown again. */
    readonly removeLogo: (
      owner: string,
      merchantId: string,
    ) => Effect.Effect<Look, MerchantNotFound | Failure>;
    /** Its logo, to serve. */
    readonly logo: (
      owner: string,
      merchantId: string,
    ) => Effect.Effect<MerchantLogo, MerchantNotFound | MerchantLogoNotFound | Failure>;
    /** Marks it a payment intermediary, or not (#30). */
    readonly markIntermediary: (
      owner: string,
      merchantId: string,
      intermediary: boolean,
    ) => Effect.Effect<MerchantSummary, MerchantNotFound | Failure>;
    /**
     * Says its payments are no subscription (`dismissed`), so that none of them is proposed again,
     * or takes it back (#34).
     */
    readonly markSubscription: (
      owner: string,
      merchantId: string,
      dismissed: boolean,
    ) => Effect.Effect<MerchantSummary, MerchantNotFound | Failure>;
    /** Who a line paid, through which intermediary, and whether the user is asked who (#30). */
    readonly ofLine: (
      owner: string,
      lineId: string,
    ) => Effect.Effect<LineMerchant, LineNotFound | Failure>;
    /**
     * Sets who was paid on an intermediary's line: the merchant named `name` (any case), made when
     * none has it. Refused for a line whose label names no intermediary, one that is not one entry
     * of the whole line, or an intermediary named as who was paid.
     */
    readonly assignLine: (
      owner: string,
      lineId: string,
      name: string,
    ) => Effect.Effect<
      LineMerchantAssigned,
      LineNotFound | LineMerchantRefused | MerchantNameRefused | Failure
    >;
  }
>()("@gousset/core/Merchants") {}

/** How many rows one insert writes. */
const CHUNK = 500;

/** `%`, `_` and `\` are themselves in a search, not `like`'s wildcards. */
const substring = (text: string) => `%${text.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`;

/** A text as cleaned labels are written: upper case, accents removed, spaces collapsed. */
const asAlias = (text: string) =>
  text.normalize("NFKD").replaceAll(/\p{M}/gu, "").toUpperCase().replaceAll(/\s+/g, " ").trim();

const aliasCount = sql<number>`(select count(*)::int from ${merchantAlias} where ${merchantAlias.merchantId} = ${merchant.id})`;

const summaryColumns = {
  id: merchant.id,
  name: merchant.name,
  aliases: aliasCount,
  intermediary: merchant.isIntermediary,
  color: merchant.color,
  logoSha: logoShaOf(merchant.id),
};

type SummaryRow = {
  readonly id: string;
  readonly name: string;
  readonly aliases: number;
  readonly intermediary: boolean;
  readonly color: string | null;
  readonly logoSha: string | null;
};

const summaryOf = ({ color, logoSha, ...row }: SummaryRow): MerchantSummary => ({
  ...row,
  look: lookOf(color, logoSha),
});

/**
 * Recognises, in a transaction of `owner`'s, the merchant of every line (counted or held) whose
 * cleaned label names none yet, but a purchase's, sale's, dividend's or fee's cash, which pays no
 * merchant (v0.6): an existing merchant when the label matches one of its names, a
 * new one otherwise (`assignMerchants`). A cleaned label already known is never moved: what the
 * user split or merged stays. The entries of the lines it gave a merchant then go in that
 * merchant's default category (`./default-classification`). Safe to run at once in two
 * transactions, and again: a row the other added first is kept. It takes the user's turn first
 * (`../category-turn`), so that a default set meanwhile waits for it, or it for the default. A line
 * whose label names no one (`names_no_one`, PayPal's deposits and conversions, #290) makes none, and
 * neither does any line of the same cleaned label: once a merchant was deleted, its labels' lines
 * are marked so (#333), and its labels name no one until the user makes a merchant of them. A
 * cleaned label that names the user (`name`, their profile's: their name, alone or followed by one
 * of their accounts' or banks' names, #403, `./own-labels`) makes none either: it names no one they
 * paid.
 */
export async function recogniseIn(
  transaction: UserTransaction,
  owner: string,
  name: string | null,
): Promise<Recognised> {
  await takeCategoryTurn(transaction, owner);

  const accounts = await transaction
    .select({ name: account.name, institution: institutionNameOf(account.institutionId) })
    .from(account);

  const own = ownLabels({
    name,
    accounts: accounts.flatMap((row) =>
      row.institution === null ? [row.name] : [row.name, row.institution],
    ),
  });

  const read = await transaction
    .selectDistinct({
      label: statementLine.label,
      counterpartyName: statementLine.counterpartyName,
      namesNoOne: statementLine.namesNoOne,
      discarded: sql<boolean>`${statementLine.state} = 'discarded'`,
    })
    .from(statementLine)
    // A discarded line is read too: its label may say it names no one.
    .where(notOperationCash);

  const aliases = await transaction
    .select({ alias: merchantAlias.alias, merchantId: merchantAlias.merchantId })
    .from(merchantAlias);

  // The cleaned labels a line says name no one, whatever its state: no line of them makes one.
  const silenced = new Set<string>();
  const labels: Array<RawLabel> = [];

  for (const row of read) {
    const key = merchantKey(row.label, row.counterpartyName);

    if (row.namesNoOne && key !== null) {
      silenced.add(key);
    } else if (!row.namesNoOne && !row.discarded) {
      labels.push({ label: row.label, counterpartyName: row.counterpartyName });
    }
  }

  const aliased = new Set(aliases.map((row) => row.alias));
  const keys = new Set<string>();

  for (const row of labels) {
    const key = merchantKey(row.label, row.counterpartyName);

    if (key !== null && !aliased.has(key) && !silenced.has(key) && !own(key)) {
      keys.add(key);
    }
  }

  // With no new cleaned label the entries are still classified: an operation's mark (#194), set
  // by a migration, moves an entry of no merchant.
  if (keys.size === 0) {
    await classifyByMerchants(transaction, { every: true });

    return { merchants: 0, aliases: 0 };
  }

  const merchants = await transaction
    .select({ id: merchant.id, name: merchant.name, intermediary: merchant.isIntermediary })
    .from(merchant);

  // An intermediary's keys match only exactly (#30): `LYDIA MARTIN` is not paid through Lydia.
  const marked = new Set(merchants.flatMap((row) => (row.intermediary ? [row.id] : [])));

  const known: Array<KnownKey> = aliases.map((row) => ({
    key: row.alias,
    merchantId: row.merchantId,
    intermediary: marked.has(row.merchantId),
  }));

  // A card label's town is no part of its merchant (#193, `./towns`): each merchant's shops, its
  // cleaned labels without their town.
  const shops = shopsOfLines(labels);
  const shopsOfMerchant = new Map<string, Set<string>>();

  for (const row of aliases) {
    const shop = shops.get(row.alias);

    if (shop !== undefined) {
      const own = shopsOfMerchant.get(row.merchantId) ?? new Set<string>();

      own.add(compactOf(shop));
      shopsOfMerchant.set(row.merchantId, own);
    }
  }

  for (const row of merchants) {
    const key = nameKey(row.name);

    if (key !== "") {
      known.push({
        key,
        merchantId: row.id,
        intermediary: row.intermediary,
        // A name that is the shop of its own labels compares only whole: "Boulangerie", of
        // `BOULANGERIE RIVERTON`, takes no `BOULANGERIE DUPONT`.
        whole: shopsOfMerchant.get(row.id)?.has(compactOf(key)) === true,
      });
    }
  }

  const assigned = assignMerchants([...keys], known, isKnownIntermediary, (key) => shops.get(key));
  const names = new Set<string>();
  // A merchant made from a known intermediary's cleaned label is one (#30).
  const intermediaries = new Set<string>();

  for (const assignment of assigned) {
    if ("name" in assignment.merchant) {
      names.add(assignment.merchant.name);

      if (isKnownIntermediary(assignment.alias)) {
        intermediaries.add(assignment.merchant.name);
      }
    }
  }

  const newNames = [...names];
  const idOfName = new Map<string, string>();
  let made = 0;

  for (let start = 0; start < newNames.length; start += CHUNK) {
    const chunk = newNames.slice(start, start + CHUNK);

    const inserted = await transaction
      .insert(merchant)
      .values(
        chunk.map((name) => ({ userId: owner, name, isIntermediary: intermediaries.has(name) })),
      )
      .onConflictDoNothing({ target: [merchant.userId, merchant.name] })
      .returning({ id: merchant.id });

    made += inserted.length;

    // A name another transaction made meanwhile is found again, and its merchant used.
    const named = await transaction
      .select({ id: merchant.id, name: merchant.name })
      .from(merchant)
      .where(inArray(merchant.name, chunk));

    for (const row of named) {
      idOfName.set(row.name, row.id);
    }
  }

  const rows = assigned.flatMap((assignment) => {
    const merchantId =
      "id" in assignment.merchant ? assignment.merchant.id : idOfName.get(assignment.merchant.name);

    return merchantId === undefined ? [] : [{ userId: owner, merchantId, alias: assignment.alias }];
  });

  let added = 0;

  for (let start = 0; start < rows.length; start += CHUNK) {
    const inserted = await transaction
      .insert(merchantAlias)
      .values(rows.slice(start, start + CHUNK))
      .onConflictDoNothing({ target: [merchantAlias.userId, merchantAlias.alias] })
      .returning({ id: merchantAlias.id });

    added += inserted.length;
  }

  // A merchant just made of a well-known name gets the default set's category (#196), which its
  // entries then go in.
  await giveKnownDefaultsIn(transaction, shops, new Set(idOfName.values()));
  await classifyByMerchants(transaction, { every: true });

  return { merchants: made, aliases: added };
}

async function summaryById(
  transaction: UserTransaction,
  merchantId: string,
): Promise<MerchantSummary | undefined> {
  if (!isId(merchantId)) {
    return undefined;
  }

  const [row] = await transaction
    .select(summaryColumns)
    .from(merchant)
    .where(eq(merchant.id, merchantId));

  return row === undefined ? undefined : summaryOf(row);
}

/** The merchant whose name is `name` in any case, but `except`. */
async function summaryByName(
  transaction: UserTransaction,
  name: string,
  except?: string,
): Promise<MerchantSummary | undefined> {
  const [row] = await transaction
    .select(summaryColumns)
    .from(merchant)
    .where(
      and(
        sql`lower(${merchant.name}) = lower(${name})`,
        except === undefined ? undefined : ne(merchant.id, except),
      ),
    )
    .limit(1);

  return row === undefined ? undefined : summaryOf(row);
}

async function list(
  transaction: UserTransaction,
  query: {
    readonly text: string | null;
    readonly after: string | null;
    readonly limit: number;
    readonly lineless: boolean;
  },
): Promise<MerchantPage> {
  const text = query.text;
  // Every line's label is read once: a line's merchant is read from it, never stored.
  const lineless = await linelessMerchantsIn(transaction);

  const matches =
    text === null
      ? undefined
      : or(
          sql`${merchant.name} ilike ${substring(text)}`,
          exists(
            transaction
              .select({ one: sql`1` })
              .from(merchantAlias)
              .where(
                and(
                  eq(merchantAlias.merchantId, merchant.id),
                  sql`${merchantAlias.alias} ilike ${substring(asAlias(text))}`,
                ),
              ),
          ),
        );

  const only = query.lineless
    ? sql`${merchant.id} = any(${sql.param([...lineless])}::uuid[])`
    : undefined;

  const rows = await transaction
    .select(summaryColumns)
    .from(merchant)
    .where(and(matches, only, query.after === null ? undefined : gt(merchant.name, query.after)))
    .orderBy(asc(merchant.name))
    .limit(query.limit + 1);

  const [counted] = await transaction
    .select({ total: count() })
    .from(merchant)
    .where(and(matches, only));

  const page = rows.slice(0, query.limit);
  const last = page.at(-1);

  return {
    merchants: page.map((row) => ({ ...summaryOf(row), lineless: lineless.has(row.id) })),
    next: rows.length > query.limit && last !== undefined ? last.name : null,
    total: counted?.total ?? 0,
  };
}

/** How many lines of a group are not discarded. */
const kept = sql<number>`(count(*) filter (where ${statementLine.state} <> 'discarded'))::int`;

/** A raw label and its counterparty's name, as recognition reads a line to clean it. */
type RawLabel = { readonly label: string; readonly counterpartyName: string | null };

/**
 * A merchant's lines: the raw labels its cleaned labels name, of lines in any state, and how many
 * lines are its own, discarded ones aside.
 */
type MerchantLines = { readonly labels: ReadonlyArray<RawLabel>; readonly count: number };

/**
 * The lines of the merchant `merchantId`, discarded ones aside, as a line's merchant is read
 * (`./line-merchant`): those whose cleaned label is one of `aliases`, and those whose entry a rule
 * or the user gave it, each once. A line's merchant is not stored: every raw label is read.
 */
async function linesOf(
  transaction: UserTransaction,
  merchantId: string,
  aliases: ReadonlySet<string>,
): Promise<MerchantLines> {
  const grouped =
    aliases.size === 0
      ? []
      : await transaction
          .select({
            label: statementLine.label,
            counterpartyName: statementLine.counterpartyName,
            lines: kept,
          })
          .from(statementLine)
          .groupBy(statementLine.label, statementLine.counterpartyName);

  const labels: Array<RawLabel> = [];
  let named = 0;

  for (const row of grouped) {
    const key = merchantKey(row.label, row.counterpartyName);

    if (key !== null && aliases.has(key)) {
      labels.push({ label: row.label, counterpartyName: row.counterpartyName });
      named += row.lines;
    }
  }

  const given = await transaction
    .selectDistinct({
      id: statementLine.id,
      label: statementLine.label,
      counterpartyName: statementLine.counterpartyName,
    })
    .from(entry)
    .innerJoin(entryPart, eq(entryPart.entryId, entry.id))
    .innerJoin(statementLine, eq(statementLine.id, entryPart.lineId))
    .where(
      and(
        // A refund it paid back is its own too (#560), whatever expense it joined; a part naming
        // another merchant is that one's, not the entry's, as the lines list reads it.
        or(
          and(
            eq(entry.merchantId, merchantId),
            or(isNull(entryPart.merchantId), eq(entryPart.merchantId, merchantId)),
          ),
          eq(entryPart.merchantId, merchantId),
        ),
        ne(statementLine.state, "discarded"),
      ),
    );

  // The top-ups of its purchases (#417) are its own too, read as paid to it.
  const rests = await restLinesOf(transaction, aliases);
  let others = 0;

  for (const row of given) {
    const key = merchantKey(row.label, row.counterpartyName);

    if ((key === null || !aliases.has(key)) && !rests.has(row.id)) {
      others += 1;
    }
  }

  return { labels, count: named + others + rests.size };
}

async function show(
  transaction: UserTransaction,
  merchantId: string,
  day: string,
): Promise<MerchantDetail | undefined> {
  const found = await summaryById(transaction, merchantId);

  if (found === undefined) {
    return undefined;
  }

  const aliases = await transaction
    .select({ alias: merchantAlias.alias })
    .from(merchantAlias)
    .where(eq(merchantAlias.merchantId, found.id))
    .orderBy(asc(merchantAlias.alias));

  const names = new Set(aliases.map((row) => row.alias));
  const defaultCategory = await defaultCategoryOf(transaction, found.id);

  const [marks] = await transaction
    .select({ subscriptionDismissed: merchant.subscriptionDismissed })
    .from(merchant)
    .where(eq(merchant.id, found.id));

  const scanned =
    names.size === 0
      ? []
      : await transaction
          .select({
            id: statementLine.id,
            bookedOn: statementLine.bookedOn,
            label: statementLine.label,
            counterpartyName: statementLine.counterpartyName,
            amountMinor: statementLine.amountMinor,
            accountId: statementLine.accountId,
          })
          .from(statementLine)
          .where(and(eq(statementLine.state, "counted"), lte(statementLine.bookedOn, day)))
          .orderBy(...NEWEST_FIRST)
          .limit(MERCHANT_LINES_SCANNED);

  // The rest of a purchase of its, paid by a meal card's issuer on the bank card, is its (#417).
  const rests = await restLinesOf(transaction, names);
  const own: Array<(typeof scanned)[number]> = [];

  for (const line of scanned) {
    const key = merchantKey(line.label, line.counterpartyName);

    if ((key !== null && names.has(key)) || rests.has(line.id)) {
      own.push(line);
    }

    if (own.length === MERCHANT_LINES_SHOWN) {
      break;
    }
  }

  const accounts =
    own.length === 0
      ? []
      : await transaction
          .select({
            id: account.id,
            name: account.name,
            institution: institutionNameOf(account.institutionId),
            currency: account.currency,
          })
          .from(account);

  const accountOf = new Map(accounts.map((row) => [row.id, row]));

  // Every line's account is the user's (a composite foreign key) and so among those just read.
  const lines = own.flatMap((line): Array<MerchantLine> => {
    const owned = accountOf.get(line.accountId);

    return owned === undefined
      ? []
      : [
          {
            id: line.id,
            bookedOn: line.bookedOn,
            label: line.label,
            amount: { minor: line.amountMinor, currency: owned.currency },
            account: { id: owned.id, name: owned.name, institution: owned.institution },
          },
        ];
  });

  return {
    id: found.id,
    name: found.name,
    intermediary: found.intermediary,
    look: found.look,
    subscriptionDismissed: marks?.subscriptionDismissed === true,
    defaultCategory,
    aliases: [...names],
    lineCount: (await linesOf(transaction, found.id, names)).count,
    lines,
  };
}

const parentCategory = aliasOf(category, "parent");

/** The merchant's default category, with its parent's name; null for none. */
async function defaultCategoryOf(
  transaction: UserTransaction,
  merchantId: string,
): Promise<MerchantDefaultCategory | null> {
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

  return { ...lineCategoryOf(row), archived: row.archivedAt !== null };
}

/** A name as the user gave it, trimmed, or why it is refused. */
function nameOf(name: string): Result.Result<string, MerchantNameRefused> {
  const trimmed = name.trim().replaceAll(/\s+/g, " ");

  if (trimmed === "") {
    return Result.fail(new MerchantNameRefused({ reason: "blank" }));
  }

  return trimmed.length > MAX_MERCHANT_NAME
    ? Result.fail(new MerchantNameRefused({ reason: "too_long" }))
    : Result.succeed(trimmed);
}

type CleanedLabel = { readonly label: string; readonly key: string };

/** The labels given, each cleaned as a bank's label is, once each; or the first that gives none. */
function cleanedLabels(
  labels: ReadonlyArray<string>,
): Result.Result<ReadonlyArray<CleanedLabel>, MerchantLabelRefused> {
  const keys = new Map<string, string>();

  for (const label of labels) {
    const key = merchantKey(label, null);

    if (key === null) {
      return Result.fail(new MerchantLabelRefused({ label }));
    }

    if (!keys.has(key)) {
      keys.set(key, label);
    }
  }

  return Result.succeed([...keys].map(([key, label]) => ({ key, label })));
}

/** The category chosen as a default: one of the user's, not archived. */
async function chosenDefault(
  transaction: UserTransaction,
  categoryId: string,
): Promise<Result.Result<string, CategoryNotFound | CategoryRefused>> {
  const [row] = isId(categoryId)
    ? await transaction
        .select({ id: category.id, archivedAt: category.archivedAt })
        .from(category)
        .where(eq(category.id, categoryId))
    : [];

  if (row === undefined) {
    return Result.fail(new CategoryNotFound({ categoryId }));
  }

  return row.archivedAt === null
    ? Result.succeed(row.id)
    : Result.fail(new CategoryRefused({ reason: "archived" }));
}

/**
 * The cleaned labels that do not name the merchant `merchantId` yet (null: one being made), or the
 * first that names another merchant: one cleaned label names one merchant.
 */
async function newAliases(
  transaction: UserTransaction,
  labels: ReadonlyArray<CleanedLabel>,
  merchantId: string | null,
): Promise<Result.Result<ReadonlyArray<string>, MerchantLabelTaken>> {
  if (labels.length === 0) {
    return Result.succeed([]);
  }

  const known = await transaction
    .select({ alias: merchantAlias.alias, merchantId: merchant.id, name: merchant.name })
    .from(merchantAlias)
    .innerJoin(merchant, eq(merchant.id, merchantAlias.merchantId))
    .where(
      inArray(
        merchantAlias.alias,
        labels.map((each) => each.key),
      ),
    );

  const owners = new Map(known.map((row) => [row.alias, row]));
  const added: Array<string> = [];

  for (const { label, key } of labels) {
    const owner = owners.get(key);

    if (owner === undefined) {
      added.push(key);
    } else if (owner.merchantId !== merchantId) {
      return Result.fail(new MerchantLabelTaken({ label, alias: key, name: owner.name }));
    }
  }

  return Result.succeed(added);
}

/** The merchant just written, read back: it is the user's, in their own transaction. */
async function written(transaction: UserTransaction, merchantId: string) {
  const found = await summaryById(transaction, merchantId);

  if (found === undefined) {
    throw new Error("The merchant just written could not be read back.");
  }

  return found;
}

/**
 * Adds the cleaned labels to the merchant, then puts its entries still classified by default where
 * its default category says (`./default-classification`): its new lines' among them.
 */
async function settle(
  transaction: UserTransaction,
  owner: string,
  merchantId: string,
  aliases: ReadonlyArray<string>,
  defaultChanged: boolean,
) {
  if (aliases.length > 0) {
    await transaction
      .insert(merchantAlias)
      .values(aliases.map((alias) => ({ userId: owner, merchantId, alias })));
  }

  if (aliases.length > 0 || defaultChanged) {
    await classifyByMerchants(transaction, { merchantId });
  }
}

/**
 * Makes a merchant in `owner`'s transaction (#204), after every check, so that a refusal writes
 * nothing. It takes the user's turn first (`../category-turn`): no recognition, merge or move adds
 * a cleaned label, and no category is archived, meanwhile.
 */
async function createIn(
  transaction: UserTransaction,
  owner: string,
  input: MerchantInput,
  name: string,
  labels: ReadonlyArray<CleanedLabel>,
): Promise<Result.Result<MerchantSummary, Exclude<MerchantWriteRefusal, MerchantNameRefused>>> {
  await takeCategoryTurn(transaction, owner);

  const taken = await summaryByName(transaction, name);

  if (taken !== undefined) {
    return Result.fail(new MerchantNameTaken({ name: taken.name }));
  }

  if (input.defaultCategoryId !== null) {
    const chosen = await chosenDefault(transaction, input.defaultCategoryId);

    if (Result.isFailure(chosen)) {
      return Result.fail(chosen.failure);
    }
  }

  const aliases = await newAliases(transaction, labels, null);

  if (Result.isFailure(aliases)) {
    return Result.fail(aliases.failure);
  }

  const [made] = await transaction
    .insert(merchant)
    .values({
      userId: owner,
      name,
      defaultCategoryId: input.defaultCategoryId,
      isIntermediary: input.intermediary,
      color: input.color,
      madeByHand: true,
    })
    .onConflictDoNothing({ target: [merchant.userId, merchant.name] })
    .returning({ id: merchant.id });

  // Made meanwhile by another transaction (a recognition, a move): nothing written here.
  if (made === undefined) {
    return Result.fail(new MerchantNameTaken({ name }));
  }

  await settle(transaction, owner, made.id, aliases.success, input.defaultCategoryId !== null);

  return Result.succeed(await written(transaction, made.id));
}

/** Edits a merchant in `owner`'s transaction (#204), after every check, as `createIn` does. */
async function editIn(
  transaction: UserTransaction,
  owner: string,
  merchantId: string,
  edit: MerchantEdit,
  name: string | undefined,
  labels: ReadonlyArray<CleanedLabel>,
): Promise<
  Result.Result<
    MerchantSummary,
    MerchantNotFound | Exclude<MerchantWriteRefusal, MerchantNameRefused>
  >
> {
  await takeCategoryTurn(transaction, owner);

  const found = await summaryById(transaction, merchantId);

  if (found === undefined) {
    return Result.fail(new MerchantNotFound({ merchantId }));
  }

  const other = name === undefined ? undefined : await summaryByName(transaction, name, found.id);

  if (other !== undefined) {
    return Result.fail(new MerchantNameTaken({ name: other.name }));
  }

  const categoryId = edit.defaultCategoryId;

  if (categoryId !== undefined && categoryId !== null) {
    const chosen = await chosenDefault(transaction, categoryId);

    if (Result.isFailure(chosen)) {
      return Result.fail(chosen.failure);
    }
  }

  const aliases = await newAliases(transaction, labels, found.id);

  if (Result.isFailure(aliases)) {
    return Result.fail(aliases.failure);
  }

  const changes = {
    name,
    defaultCategoryId: categoryId,
    isIntermediary: edit.intermediary,
    color: edit.color,
  };

  // Drizzle leaves out what is undefined; an edit of labels alone updates no column.
  if (Object.values(changes).some((value) => value !== undefined)) {
    await transaction.update(merchant).set(changes).where(eq(merchant.id, found.id));
  }

  await settle(transaction, owner, found.id, aliases.success, categoryId !== undefined);

  return Result.succeed(await written(transaction, found.id));
}

/**
 * The rules that name the merchant `merchantId`, in a condition ("merchant is") or as the merchant
 * they set, with their place in the order rules are tried. A user has a few rules (`MAX_RULES`):
 * every one is read, for the places.
 */
async function rulesNaming(
  transaction: UserTransaction,
  merchantId: string,
): Promise<ReadonlyArray<RuleNamed>> {
  const naming = JSON.stringify({ children: [{ field: "merchant", value: merchantId }] });

  const rows = await transaction
    .select({
      id: rule.id,
      names: sql<boolean>`coalesce(${rule.setMerchantId} = ${merchantId}, false) or ${rule.conditions} @> ${naming}::jsonb`,
    })
    .from(rule)
    .orderBy(asc(rule.position), asc(rule.id));

  return rows.flatMap((row, index) => (row.names ? [{ id: row.id, place: index + 1 }] : []));
}

/** How many raw labels one update names. */
const LABELS_CHUNK = 200;

/**
 * Deletes a merchant in `owner`'s transaction (#333), after every check, so that a refusal writes
 * nothing. It takes the user's turn first (`../category-turn`): no recognition adds a cleaned label
 * to it, nor makes it again, meanwhile. The lines its cleaned labels name, in any state, are marked
 * as naming no one (`names_no_one`, as PayPal's deposits are, #290), so that recognition, at every
 * import and boot, never makes a merchant of those labels again, a new line of them included
 * (`recogniseIn`): the user makes one by hand. Its entries keep their category: no default
 * classifies them again. Its cleaned labels and logo go with it, and the entries a rule or the user
 * gave it lose their merchant (the keys' `on delete`).
 */
async function deleteIn(
  transaction: UserTransaction,
  owner: string,
  merchantId: string,
): Promise<Result.Result<MerchantDeleted, MerchantNotFound | MerchantNamedByRules>> {
  await takeCategoryTurn(transaction, owner);

  const found = await summaryById(transaction, merchantId);

  if (found === undefined) {
    return Result.fail(new MerchantNotFound({ merchantId }));
  }

  // A rule about to name it holds its row (`for share`, `../rules/rules`): one waits for the other,
  // and the rules read below are those committed, or none names it afterwards.
  await transaction
    .select({ id: merchant.id })
    .from(merchant)
    .where(eq(merchant.id, found.id))
    .for("update");

  const naming = await rulesNaming(transaction, found.id);

  if (naming.length > 0) {
    return Result.fail(
      new MerchantNamedByRules({ merchantId: found.id, name: found.name, rules: naming }),
    );
  }

  const aliases = await transaction
    .select({ alias: merchantAlias.alias })
    .from(merchantAlias)
    .where(eq(merchantAlias.merchantId, found.id));

  const lines = await linesOf(transaction, found.id, new Set(aliases.map((row) => row.alias)));

  for (let start = 0; start < lines.labels.length; start += LABELS_CHUNK) {
    const chunk = lines.labels.slice(start, start + LABELS_CHUNK);

    await transaction
      .update(statementLine)
      .set({ namesNoOne: true })
      .where(
        or(
          ...chunk.map((raw) =>
            and(
              eq(statementLine.label, raw.label),
              raw.counterpartyName === null
                ? isNull(statementLine.counterpartyName)
                : eq(statementLine.counterpartyName, raw.counterpartyName),
            ),
          ),
        ),
      );
  }

  await transaction.delete(merchant).where(eq(merchant.id, found.id));

  return Result.succeed({ name: found.name, aliases: aliases.length, lines: lines.count });
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const isLogoMediaType = Schema.is(LogoMediaType);

/** `Merchants` on the database, through `UserData`. */
export const merchantsLayer = Layer.effect(
  Merchants,
  Effect.gen(function* () {
    const userData = yield* UserData;

    const inTransaction = <A>(owner: string, work: (transaction: UserTransaction) => Promise<A>) =>
      userData.transaction(owner, work);

    return {
      list: (owner, query) => inTransaction(owner, (transaction) => list(transaction, query)),

      show: (owner, merchantId, day) =>
        inTransaction(owner, (transaction) => show(transaction, merchantId, day)).pipe(
          Effect.flatMap((found) =>
            found === undefined
              ? Effect.fail(new MerchantNotFound({ merchantId }))
              : Effect.succeed(found),
          ),
        ),

      named: (owner, name) =>
        inTransaction(owner, async (transaction) => {
          const found = await summaryByName(transaction, name.trim());

          if (found !== undefined) {
            return found;
          }

          const close = await transaction
            .select({ name: merchant.name })
            .from(merchant)
            .where(sql`${merchant.name} ilike ${substring(name.trim())}`)
            .orderBy(asc(merchant.name))
            .limit(5);

          return close.map((row) => row.name);
        }).pipe(
          Effect.flatMap((found) =>
            Array.isArray(found)
              ? Effect.fail(new MerchantNameUnknown({ name, close: found }))
              : Effect.succeed(found),
          ),
        ),

      rename: (owner, merchantId, name) =>
        Effect.gen(function* () {
          const wanted = yield* Effect.fromResult(nameOf(name));

          const renamed = yield* inTransaction(
            owner,
            async (
              transaction,
            ): Promise<Result.Result<MerchantSummary, MerchantNotFound | MerchantNameTaken>> => {
              const found = await summaryById(transaction, merchantId);

              if (found === undefined) {
                return Result.fail(new MerchantNotFound({ merchantId }));
              }

              const other = await summaryByName(transaction, wanted, found.id);

              if (other !== undefined) {
                return Result.fail(new MerchantNameTaken({ name: other.name }));
              }

              await transaction
                .update(merchant)
                .set({ name: wanted })
                .where(eq(merchant.id, found.id));

              return Result.succeed({ ...found, name: wanted });
            },
          );

          return yield* Effect.fromResult(renamed);
        }),

      moveAlias: (owner, merchantId, alias, to) =>
        Effect.gen(function* () {
          const wanted = yield* Effect.fromResult(nameOf(to));
          const cleaned = asAlias(alias);

          const moved = yield* inTransaction(
            owner,
            async (
              transaction,
            ): Promise<Result.Result<AliasMoved, MerchantNotFound | MerchantAliasNotFound>> => {
              // Its entries follow the defaults as they are: a default set meanwhile waits.
              await takeCategoryTurn(transaction, owner);

              const from = await summaryById(transaction, merchantId);

              if (from === undefined) {
                return Result.fail(new MerchantNotFound({ merchantId }));
              }

              const [row] = await transaction
                .select({ id: merchantAlias.id })
                .from(merchantAlias)
                .where(and(eq(merchantAlias.alias, cleaned), eq(merchantAlias.merchantId, from.id)))
                .for("update");

              if (row === undefined) {
                return Result.fail(new MerchantAliasNotFound({ alias: cleaned }));
              }

              const existing = await summaryByName(transaction, wanted);

              const target =
                existing ??
                (
                  await transaction
                    .insert(merchant)
                    // Named by the user, for a split (#403): never forgotten for having no line.
                    .values({ userId: owner, name: wanted, madeByHand: true })
                    .returning({
                      id: merchant.id,
                      name: merchant.name,
                      intermediary: merchant.isIntermediary,
                    })
                ).map((made) => ({ ...made, aliases: 0, look: lookOf(null, null) }))[0];

              if (target === undefined || target.id === from.id) {
                return Result.succeed({ alias: cleaned, from, to: from, created: false });
              }

              await transaction
                .update(merchantAlias)
                .set({ merchantId: target.id })
                .where(eq(merchantAlias.id, row.id));

              // A split is the user's: both merchants are marked as changed (`updated_at`), so that
              // no boot job ever takes them back together (#193, `./town-merge`).
              await transaction
                .update(merchant)
                .set({ updatedAt: sql`clock_timestamp()` })
                .where(inArray(merchant.id, [from.id, target.id]));

              // Its lines' entries follow their new merchant's default category.
              await classifyByMerchants(transaction, { every: true });

              return Result.succeed({
                alias: cleaned,
                from: { ...from, aliases: from.aliases - 1 },
                to: { ...target, aliases: target.aliases + 1 },
                created: existing === undefined,
              });
            },
          );

          return yield* Effect.fromResult(moved);
        }),

      merge: (owner, merchantId, intoId) =>
        Effect.gen(function* () {
          const merged = yield* inTransaction(
            owner,
            async (
              transaction,
            ): Promise<Result.Result<Merged, MerchantNotFound | MerchantMergeRefused>> => {
              // The defaults it reads and moves stay as they are until it commits.
              await takeCategoryTurn(transaction, owner);

              const from = await summaryById(transaction, merchantId);
              const into = await summaryById(transaction, intoId);

              if (from === undefined) {
                return Result.fail(new MerchantNotFound({ merchantId }));
              }

              if (into === undefined) {
                return Result.fail(new MerchantNotFound({ merchantId: intoId }));
              }

              if (from.id === into.id) {
                return Result.fail(new MerchantMergeRefused({ merchantId }));
              }

              const moved = await transaction
                .update(merchantAlias)
                .set({ merchantId: into.id })
                .where(eq(merchantAlias.merchantId, from.id))
                .returning({ id: merchantAlias.id });

              // The merchant kept keeps its default category, and takes the merged one's when it
              // has none; it is an intermediary when either was (#30). Its look the same way
              // (#204): its colour, else the merged one's; its logo, else the merged one's, copied
              // before the merged one's deletion takes it away.
              await transaction
                .update(merchant)
                .set({
                  defaultCategoryId: sql`coalesce(${merchant.defaultCategoryId}, (select m.default_category_id from ${merchant} m where m.id = ${from.id}))`,
                  isIntermediary: from.intermediary || into.intermediary,
                  color: sql`coalesce(${merchant.color}, (select m.color from ${merchant} m where m.id = ${from.id}))`,
                })
                .where(eq(merchant.id, into.id));

              // Decided as it is written, not from what was read above: a logo is set without the
              // user's turn (an upload waits for no import), so the kept one may have gained one
              // meanwhile, and moving the merged one's onto it would break the one logo per
              // merchant. The conflict waits for such an upload and, once it is in, keeps it.
              await transaction
                .insert(merchantLogo)
                .select(
                  transaction
                    .select({
                      merchantId: sql<string>`${into.id}::uuid`.as("merchant_id"),
                      userId: merchantLogo.userId,
                      mediaType: merchantLogo.mediaType,
                      content: merchantLogo.content,
                      sha256: merchantLogo.sha256,
                      createdAt: merchantLogo.createdAt,
                    })
                    .from(merchantLogo)
                    .where(eq(merchantLogo.merchantId, from.id)),
                )
                .onConflictDoNothing({ target: merchantLogo.merchantId });

              const kept = await summaryById(transaction, into.id);

              // The rules that set the merged one, and the entries they gave it, go to the one kept
              // (#25): its deletion would clear them. So do the conditions that name it (#37).
              await transaction
                .update(rule)
                .set({ setMerchantId: into.id })
                .where(eq(rule.setMerchantId, from.id));

              await moveMerchantConditionsIn(transaction, from.id, into.id);

              await transaction
                .update(entry)
                .set({ merchantId: into.id })
                .where(eq(entry.merchantId, from.id));

              // So do the refunds it paid back (#560).
              await transaction
                .update(entryPart)
                .set({ merchantId: into.id })
                .where(eq(entryPart.merchantId, from.id));

              // A planned payment's merchant too (#278): its deletion would clear it.
              await transaction
                .update(plannedPayment)
                .set({ merchantId: into.id })
                .where(eq(plannedPayment.merchantId, from.id));

              await transaction.delete(merchant).where(eq(merchant.id, from.id));

              // The merged one's entries follow the kept one's default category.
              await classifyByMerchants(transaction, { every: true });

              return Result.succeed({
                into: kept ?? {
                  ...into,
                  aliases: into.aliases + moved.length,
                  intermediary: from.intermediary || into.intermediary,
                },
                merged: from.name,
                aliasesMoved: moved.length,
              });
            },
          );

          return yield* Effect.fromResult(merged);
        }),

      delete: (owner, merchantId) =>
        Effect.gen(function* () {
          const deleted = yield* inTransaction(owner, (transaction) =>
            deleteIn(transaction, owner, merchantId),
          );

          return yield* Effect.fromResult(deleted);
        }),

      recognise: (owner) =>
        Effect.gen(function* () {
          const name = yield* userData.nameOf(owner);

          return yield* inTransaction(owner, (transaction) =>
            recogniseIn(transaction, owner, name),
          );
        }),

      create: (owner, input) =>
        Effect.gen(function* () {
          const name = yield* Effect.fromResult(nameOf(input.name));
          const labels = yield* Effect.fromResult(cleanedLabels(input.aliases));

          const made = yield* inTransaction(owner, (transaction) =>
            createIn(transaction, owner, input, name, labels),
          );

          return yield* Effect.fromResult(made);
        }),

      edit: (owner, merchantId, edit) =>
        Effect.gen(function* () {
          const name =
            edit.name === undefined ? undefined : yield* Effect.fromResult(nameOf(edit.name));

          const labels = yield* Effect.fromResult(cleanedLabels(edit.addAliases ?? []));

          const edited = yield* inTransaction(owner, (transaction) =>
            editIn(transaction, owner, merchantId, edit, name, labels),
          );

          return yield* Effect.fromResult(edited);
        }),

      setLogo: (owner, merchantId, content) =>
        Effect.gen(function* () {
          const mediaType = yield* Effect.fromResult(checkLogo(content)).pipe(
            Effect.mapError((reason) => new MerchantLogoRefused({ reason })),
          );

          const hash = sha256(content);

          const set = yield* inTransaction(owner, async (transaction) => {
            const found = await summaryById(transaction, merchantId);

            if (found === undefined) {
              return undefined;
            }

            const row = { mediaType, content: Buffer.from(content), sha256: hash };

            // A new logo replaces the one it had: one per merchant.
            await transaction
              .insert(merchantLogo)
              .values({ ...row, merchantId: found.id, userId: owner })
              .onConflictDoUpdate({
                target: merchantLogo.merchantId,
                set: { ...row, createdAt: sql`now()` },
              });

            const look: Look = { color: found.look.color, logo: logoVersion(hash) };

            return look;
          });

          return set === undefined ? yield* new MerchantNotFound({ merchantId }) : set;
        }),

      removeLogo: (owner, merchantId) =>
        inTransaction(owner, async (transaction) => {
          const found = await summaryById(transaction, merchantId);

          if (found === undefined) {
            return undefined;
          }

          await transaction.delete(merchantLogo).where(eq(merchantLogo.merchantId, found.id));

          const look: Look = { color: found.look.color, logo: null };

          return look;
        }).pipe(
          Effect.flatMap((look) =>
            look === undefined
              ? Effect.fail(new MerchantNotFound({ merchantId }))
              : Effect.succeed(look),
          ),
        ),

      logo: (owner, merchantId) =>
        inTransaction(
          owner,
          async (
            transaction,
          ): Promise<Result.Result<MerchantLogo, MerchantNotFound | MerchantLogoNotFound>> => {
            const found = await summaryById(transaction, merchantId);

            if (found === undefined) {
              return Result.fail(new MerchantNotFound({ merchantId }));
            }

            const [row] = await transaction
              .select({
                mediaType: merchantLogo.mediaType,
                content: merchantLogo.content,
                sha256: merchantLogo.sha256,
              })
              .from(merchantLogo)
              .where(eq(merchantLogo.merchantId, found.id));

            // The database checks the type is one of the three; one it does not is no logo served.
            if (row === undefined || !isLogoMediaType(row.mediaType)) {
              return Result.fail(new MerchantLogoNotFound({ merchantId }));
            }

            return Result.succeed({
              mediaType: row.mediaType,
              content: new Uint8Array(row.content),
              version: logoVersion(row.sha256),
            });
          },
        ).pipe(Effect.flatMap(Effect.fromResult)),

      markIntermediary: (owner, merchantId, intermediary) =>
        inTransaction(owner, async (transaction) => {
          const found = await summaryById(transaction, merchantId);

          if (found === undefined) {
            return undefined;
          }

          await transaction
            .update(merchant)
            .set({ isIntermediary: intermediary })
            .where(eq(merchant.id, found.id));

          return { ...found, intermediary };
        }).pipe(
          Effect.flatMap((marked) =>
            marked === undefined
              ? Effect.fail(new MerchantNotFound({ merchantId }))
              : Effect.succeed(marked),
          ),
        ),

      markSubscription: (owner, merchantId, dismissed) =>
        inTransaction(owner, async (transaction) => {
          const found = await summaryById(transaction, merchantId);

          if (found === undefined) {
            return undefined;
          }

          await transaction
            .update(merchant)
            .set({ subscriptionDismissed: dismissed })
            .where(eq(merchant.id, found.id));

          return found;
        }).pipe(
          Effect.flatMap((marked) =>
            marked === undefined
              ? Effect.fail(new MerchantNotFound({ merchantId }))
              : Effect.succeed(marked),
          ),
        ),

      ofLine: (owner, lineId) =>
        inTransaction(owner, (transaction) => lineMerchantIn(transaction, lineId)).pipe(
          Effect.flatMap((found) =>
            found === undefined ? Effect.fail(new LineNotFound({ lineId })) : Effect.succeed(found),
          ),
        ),

      assignLine: (owner, lineId, name) =>
        Effect.gen(function* () {
          const wanted = yield* Effect.fromResult(nameOf(name));

          const assigned = yield* inTransaction(owner, (transaction) =>
            assignLineMerchantIn(transaction, owner, lineId, wanted),
          );

          return yield* Effect.fromResult(assigned);
        }),
    };
  }),
);

/**
 * Recognises, for `owner`, the merchant of every line whose cleaned label names none yet: what each
 * import does at its end, and what the app does once at boot for every user, so that the lines kept
 * before merchants existed (v0.2) get theirs without waiting for an import.
 */
export const recogniseMerchants = (owner: string) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const name = yield* userData.nameOf(owner);

    return yield* userData.transaction(owner, (transaction) =>
      recogniseIn(transaction, owner, name),
    );
  });

/** A blank text searches nothing; a limit outside 1 to 500 is brought within. */
function queryOf(search: MerchantSearch) {
  const text = search.text?.trim() ?? "";
  const after = search.after ?? "";
  const limit = search.limit;

  return {
    text: text === "" ? null : text,
    after: after === "" ? null : after,
    lineless: search.lineless === true,
    limit:
      limit === undefined || !Number.isFinite(limit)
        ? DEFAULT_MERCHANTS_LISTED
        : Math.min(Math.max(Math.trunc(limit), 1), MAX_MERCHANTS_LISTED),
  };
}

/**
 * The user's merchants by name, a page at a time, those matching `search.text` when given, only
 * those no line names when `search.lineless`.
 */
export const listMerchants = (owner: string, search: MerchantSearch = {}) =>
  Effect.gen(function* () {
    const merchants = yield* Merchants;

    return yield* merchants.list(owner, queryOf(search));
  });

/** Marks one of the user's merchants a payment intermediary, or not (#30). */
export const markIntermediary = (owner: string, merchantId: string, intermediary: boolean) =>
  Effect.gen(function* () {
    const merchants = yield* Merchants;

    return yield* merchants.markIntermediary(owner, merchantId, intermediary);
  });

/**
 * Says the payments of one of the user's merchants are no subscription (`dismissed` true), so that
 * none is proposed again, or takes it back (#34). A merge keeps the kept merchant's own answer.
 */
export const markSubscription = (owner: string, merchantId: string, dismissed: boolean) =>
  Effect.gen(function* () {
    const merchants = yield* Merchants;

    return yield* merchants.markSubscription(owner, merchantId, dismissed);
  });

/**
 * Who a line of the user's paid (its entry's merchant, else its label's), the intermediary its label
 * names, and whether who was paid is asked of the user (#30).
 */
export const lineMerchant = (owner: string, lineId: string) =>
  Effect.gen(function* () {
    const merchants = yield* Merchants;

    return yield* merchants.ofLine(owner, lineId);
  });

/**
 * Sets who was paid on an intermediary's line of the user's: the merchant named `name` (any case,
 * trimmed), made when none has it (#30). The entry is then the user's choice, and goes in the
 * merchant's default category when it was not classified yet.
 */
export const assignLineMerchant = (owner: string, lineId: string, name: string) =>
  Effect.gen(function* () {
    const merchants = yield* Merchants;

    return yield* merchants.assignLine(owner, lineId, name);
  });

/** One merchant of the user's, its cleaned labels and its latest lines up to today. */
export const showMerchant = (owner: string, merchantId: string) =>
  Effect.gen(function* () {
    const merchants = yield* Merchants;
    const day = yield* today;

    return yield* merchants.show(owner, merchantId, day);
  });
