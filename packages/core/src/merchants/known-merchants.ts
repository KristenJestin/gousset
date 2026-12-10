import { category, entry, merchant, merchantAlias, rule } from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import type { CategoryPreset } from "../default-categories";
import { conditionMerchantsIn } from "../rules/rules";
import { compactOf, nameKey } from "./labels";
import type { MerchantKey } from "./labels";
import { refundMerchantsIn } from "./refund-merchants";
import { isUntouched } from "./town-merge";
import type { AliasRow } from "./town-merge";

// The well-known merchants (#196; docs/data-model.md, v0.3, "Well-known merchants"): large public
// chains and services, each with the child of the default set its payments go in. Gousset ships the
// list and fetches nothing. A merchant recognition makes from one of them gets that category as its
// default, the user's own category of that preset (`category.preset`), however they renamed it: its
// entries go in it still classified by default, a guess the review lists. It is given once, to a
// merchant the user never touched and that has no default; from then on it is the user's, to change
// or clear, and never given again. A user made before gets theirs once, at the next boot.
// A new name goes in its preset's list, as a bank's label cleans it (`merchantKey`): the tests
// check that each is a key a label gives, and is listed once.

/** A well-known merchant: its cleaned label, and the child of the set it goes in. */
export type KnownMerchant = { readonly key: MerchantKey; readonly preset: CategoryPreset };

/** The well-known names, by the child of the set they go in. */
const BY_PRESET: ReadonlyArray<readonly [CategoryPreset, ReadonlyArray<MerchantKey>]> = [
  [
    "supermarket",
    [
      "CARREFOUR",
      "CARREFOUR MARKET",
      "CARREFOUR CITY",
      "CARREFOUR EXPRESS",
      "CARREFOUR CONTACT",
      "CARREFOUR DRIVE",
      "E LECLERC",
      "LECLERC",
      "INTERMARCHE",
      "INTERMARCHE SUPER",
      "AUCHAN",
      "AUCHAN SUPERMARCHE",
      "MY AUCHAN",
      "LIDL",
      "ALDI",
      "MONOPRIX",
      "MONOP",
      "FRANPRIX",
      "SUPER U",
      "HYPER U",
      "U EXPRESS",
      "NETTO",
      "GEANT CASINO",
      "PICARD",
      "BIOCOOP",
      "NATURALIA",
      "GRAND FRAIS",
      "CORA",
      "SPAR",
      "LEADER PRICE",
      "COLRUYT",
      "DELHAIZE",
      "TESCO",
      "SAINSBURY'S",
      "REWE",
      "EDEKA",
    ],
  ],
  [
    "energy",
    [
      "EDF",
      "EDF CLIENTS PARTICULIERS",
      "ENGIE",
      "EKWATEUR",
      "OHM ENERGIE",
      "MINT ENERGIE",
      "ENERCOOP",
      "VATTENFALL",
    ],
  ],
  [
    "fuel",
    ["TOTAL", "TOTAL ACCESS", "TOTALENERGIES", "ESSO", "ESSO EXPRESS", "BP", "SHELL", "AVIA"],
  ],
  [
    "public-transport",
    ["SNCF", "SNCF CONNECT", "SNCF VOYAGEURS", "OUIGO", "RATP", "IDF MOBILITES", "TRANSILIEN"],
  ],
  ["car-maintenance", ["NORAUTO", "FEU VERT", "MIDAS", "SPEEDY", "EUROMASTER", "POINT S"]],
  [
    "parking-tolls",
    ["VINCI AUTOROUTES", "APRR", "SANEF", "ESCOTA", "COFIROUTE", "BIP&GO", "ULYS", "ONEPARK"],
  ],
  [
    "takeaway",
    [
      "MCDONALD'S",
      "BURGER KING",
      "KFC",
      "SUBWAY",
      "DOMINO'S PIZZA",
      "PIZZA HUT",
      "FIVE GUYS",
      "O'TACOS",
      "UBER EATS",
      "DELIVEROO",
      "JUST EAT",
    ],
  ],
  ["sport", ["DECATHLON", "INTERSPORT", "GO SPORT", "BASIC FIT", "FITNESS PARK", "KEEP COOL"]],
  ["culture", ["UGC", "PATHE", "GAUMONT", "CGR", "KINEPOLIS", "MEGARAMA", "CULTURA"]],
  [
    "travel",
    [
      "AIRBNB",
      "BOOKING",
      "EXPEDIA",
      "AIR FRANCE",
      "EASYJET",
      "RYANAIR",
      "TRANSAVIA",
      "VOLOTEA",
      "VUELING",
      "BLABLACAR",
      "FLIXBUS",
    ],
  ],
  [
    "clothing",
    ["ZARA", "H&M", "KIABI", "UNIQLO", "PRIMARK", "CELIO", "JULES", "BERSHKA", "PULL&BEAR", "C&A"],
  ],
  ["electronics", ["FNAC", "DARTY", "BOULANGER", "LDLC", "APPLE STORE", "MEDIAMARKT"]],
  [
    "home-garden",
    [
      "IKEA",
      "LEROY MERLIN",
      "CASTORAMA",
      "BRICO DEPOT",
      "BRICOMARCHE",
      "MR BRICOLAGE",
      "BRICORAMA",
      "CONFORAMA",
      "BUT",
      "MAISONS DU MONDE",
      "JARDILAND",
      "TRUFFAUT",
      "GAMM VERT",
      "GIFI",
    ],
  ],
  [
    "phone-internet",
    [
      "ORANGE",
      "SOSH",
      "SFR",
      "RED BY SFR",
      "BOUYGUES TELECOM",
      "FREE MOBILE",
      "FREE TELECOM",
      "B&YOU",
      "VODAFONE",
      "PROXIMUS",
      "SWISSCOM",
    ],
  ],
  [
    "streaming",
    [
      "NETFLIX",
      "SPOTIFY",
      "DEEZER",
      "DISNEY PLUS",
      "CANAL PLUS",
      "PRIME VIDEO",
      "YOUTUBE PREMIUM",
      "MOLOTOV",
      "CRUNCHYROLL",
      "DAZN",
      "PARAMOUNT PLUS",
      "QOBUZ",
    ],
  ],
];

function listed(): ReadonlyArray<KnownMerchant> {
  return BY_PRESET.flatMap(([preset, keys]) => keys.map((key) => ({ key, preset })));
}

/** The well-known merchants, each with the child of the set it goes in. */
export const KNOWN_MERCHANTS: ReadonlyArray<KnownMerchant> = listed();

const PRESET_OF: ReadonlyMap<string, CategoryPreset> = new Map(
  KNOWN_MERCHANTS.map(({ key, preset }) => [compactOf(key), preset]),
);

/**
 * The child of the set a cleaned label's well-known merchant goes in: its letters and digits are
 * exactly one listed name's (`MC DONALDS` is `MCDONALD'S`), never a prefix of a longer name, which
 * may be anyone's (`CARREFOUR DES ARTS`). None for any other.
 */
export function knownPresetOf(key: MerchantKey): CategoryPreset | undefined {
  return PRESET_OF.get(compactOf(key));
}

/** A merchant as the well-known defaults read it. */
export type HeldMerchant = {
  readonly id: string;
  /**
   * Its cleaned labels, each also without its town (#193), and its name read as one: recognition
   * names a merchant after its shop.
   */
  readonly keys: ReadonlyArray<MerchantKey>;
  /** Recognition made it and the user never changed it (`isUntouched`). */
  readonly untouched: boolean;
  readonly defaultCategoryId: string | null;
};

/** A merchant's new default category. */
export type KnownDefault = { readonly merchantId: string; readonly categoryId: string };

/**
 * The default category each well-known merchant gets: one the user never touched and that has no
 * default, whose keys name exactly one preset, gets the user's category of that preset when they
 * have one (`categoryOf`). The user's own default is never overwritten, and a merchant they changed
 * gets none.
 */
export function knownDefaults(
  merchants: ReadonlyArray<HeldMerchant>,
  categoryOf: ReadonlyMap<CategoryPreset, string>,
): ReadonlyArray<KnownDefault> {
  return merchants.flatMap((each): ReadonlyArray<KnownDefault> => {
    if (!each.untouched || each.defaultCategoryId !== null) {
      return [];
    }

    const presets = new Set(each.keys.flatMap((key) => knownPresetOf(key) ?? []));
    const [preset] = presets;

    if (presets.size !== 1 || preset === undefined) {
      return [];
    }

    const categoryId = categoryOf.get(preset);

    return categoryId === undefined ? [] : [{ merchantId: each.id, categoryId }];
  });
}

const PRESETS: ReadonlySet<string> = new Set(KNOWN_MERCHANTS.map(({ preset }) => preset));

function isPreset(value: string): value is CategoryPreset {
  return PRESETS.has(value);
}

/** How many merchant ids one update names. */
const CHUNK = 500;

/**
 * Gives, in `owner`'s transaction, the well-known merchants their default category
 * (`knownDefaults`): every merchant of the user's, or only those of `only` (the ones recognition
 * just made). `shops` gives a card label's shop, its town dropped (#193, `./towns`): what an
 * untouched merchant is named after. The merchant's `updated_at` stays: Gousset gave it, the user
 * changed nothing. Gives how many got one; the caller classifies their entries.
 */
export async function giveKnownDefaultsIn(
  transaction: UserTransaction,
  shops: ReadonlyMap<MerchantKey, MerchantKey>,
  only?: ReadonlySet<string>,
): Promise<number> {
  const presetRows = await transaction
    .select({ id: category.id, preset: category.preset })
    .from(category)
    .where(and(isNotNull(category.preset), isNull(category.archivedAt)));

  const categoryOf = new Map<CategoryPreset, string>();

  for (const row of presetRows) {
    if (row.preset !== null && isPreset(row.preset)) {
      categoryOf.set(row.preset, row.id);
    }
  }

  if (categoryOf.size === 0 || only?.size === 0) {
    return 0;
  }

  // Those recognition just made, by their ids: one parameter each, far below Postgres's limit.
  const ids = only === undefined ? undefined : [...only];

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
    .where(
      and(
        isNull(merchant.defaultCategoryId),
        ids === undefined ? undefined : inArray(merchant.id, ids),
      ),
    )
    .for("update");

  if (merchants.length === 0) {
    return 0;
  }

  const aliases = await transaction
    .select({
      alias: merchantAlias.alias,
      merchantId: merchantAlias.merchantId,
      createdAt: merchantAlias.createdAt,
    })
    .from(merchantAlias)
    .where(ids === undefined ? undefined : inArray(merchantAlias.merchantId, ids));

  const ruled = await transaction
    .selectDistinct({ id: rule.setMerchantId })
    .from(rule)
    .where(isNotNull(rule.setMerchantId));

  const paid = await transaction
    .selectDistinct({ id: entry.merchantId })
    .from(entry)
    .where(isNotNull(entry.merchantId));

  const named = new Set([
    ...[...ruled, ...paid].flatMap((row) => (row.id === null ? [] : [row.id])),
    ...(await conditionMerchantsIn(transaction)),
    ...(await refundMerchantsIn(transaction, ids)),
  ]);

  const aliasesOf = new Map<string, Array<AliasRow>>();

  for (const row of aliases) {
    const own = aliasesOf.get(row.merchantId) ?? [];

    own.push({ alias: row.alias, createdAt: row.createdAt });
    aliasesOf.set(row.merchantId, own);
  }

  const held = merchants.map((row): HeldMerchant => {
    const own = aliasesOf.get(row.id) ?? [];

    return {
      id: row.id,
      keys: [...own.flatMap(({ alias }) => [alias, shops.get(alias) ?? alias]), nameKey(row.name)],
      untouched: isUntouched(row, own, shops, named.has(row.id)),
      defaultCategoryId: row.defaultCategoryId,
    };
  });

  const byCategory = new Map<string, Array<string>>();

  for (const each of knownDefaults(held, categoryOf)) {
    const ids = byCategory.get(each.categoryId) ?? [];

    ids.push(each.merchantId);
    byCategory.set(each.categoryId, ids);
  }

  let given = 0;

  for (const [categoryId, ids] of byCategory) {
    for (let start = 0; start < ids.length; start += CHUNK) {
      const updated = await transaction
        .update(merchant)
        .set({ defaultCategoryId: categoryId, updatedAt: sql`${merchant.updatedAt}` })
        .where(
          and(
            inArray(merchant.id, ids.slice(start, start + CHUNK)),
            isNull(merchant.defaultCategoryId),
          ),
        )
        .returning({ id: merchant.id });

      given += updated.length;
    }
  }

  return given;
}
