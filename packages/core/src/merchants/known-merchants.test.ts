import { describe, expect, test } from "vite-plus/test";

import { DEFAULT_CATEGORIES } from "../default-categories";
import type { CategoryPreset } from "../default-categories";
import { isKnownIntermediary } from "./intermediaries";
import { KNOWN_MERCHANTS, knownDefaults, knownPresetOf } from "./known-merchants";
import type { HeldMerchant } from "./known-merchants";
import { compactOf, merchantKey } from "./labels";

// The well-known merchants Gousset ships with a default category (#196): a merchant recognised from
// one of them gets the category of the default set it names, still classified by default and still
// to review; the user's own choice is never overwritten. Every label below is invented; the names
// are those of large public chains.

/** The key a bank's label cleans to, then the category of the set the list gives it. */
const presetOfLabel = (label: string) => {
  const key = merchantKey(label, null);

  return key === null ? undefined : knownPresetOf(key);
};

describe("an invented label of a listed merchant gets its category", () => {
  test.each([
    ["CB CARREFOUR 2110 RIVERTON", "supermarket"],
    ["CARTE X1234 21/10 CARREFOUR MARKET", "supermarket"],
    ["PAIEMENT PAR CARTE E.LECLERC 21/10", "supermarket"],
    ["PRLV SEPA EDF CLIENTS PARTICULIERS", "energy"],
    ["PRLV SEPA ENGIE", "energy"],
    ["PRLV SEPA FREE MOBILE", "phone-internet"],
    ["PRLV SEPA BOUYGUES TELECOM", "phone-internet"],
    ["CB NETFLIX.COM 0311", "streaming"],
    ["CB SPOTIFY 0411", "streaming"],
    ["CB TOTALENERGIES 1910 LAKESIDE", "fuel"],
    ["CB SNCF CONNECT 0211", "public-transport"],
    ["CB MC DONALD'S 1410 RIVERTON", "takeaway"],
    ["CB LEROY MERLIN 0909", "home-garden"],
    ["CB DECATHLON 1209", "sport"],
  ] as const)("%s → %s", (label, preset) => {
    expect(presetOfLabel(label)).toBe(preset);
  });

  test("compared letters and digits only, never as a prefix of another name", () => {
    expect(knownPresetOf("MC DONALDS")).toBe("takeaway");
    expect(knownPresetOf("MCDONALD'S")).toBe("takeaway");
    // A shop of the user's whose name starts with a listed one is not that chain.
    expect(knownPresetOf("CARREFOUR DES ARTS")).toBeUndefined();
    expect(knownPresetOf("GREENMARKET")).toBeUndefined();
  });

  test("each listed key is a key a label gives, no intermediary's, and listed once", () => {
    const compacts = KNOWN_MERCHANTS.map(({ key }) => compactOf(key));

    for (const { key } of KNOWN_MERCHANTS) {
      expect(compactOf(merchantKey(key, null) ?? ""), key).toBe(compactOf(key));
      expect(isKnownIntermediary(key), key).toBe(false);
    }

    expect(new Set(compacts).size).toBe(compacts.length);
  });

  test("each category it names is a child of the default set marked with that preset", () => {
    const presets = new Set<CategoryPreset>(
      [...DEFAULT_CATEGORIES.expense, ...DEFAULT_CATEGORIES.income].flatMap((top) =>
        top.children.flatMap((child) => (child.preset === undefined ? [] : [child.preset])),
      ),
    );

    for (const { key, preset } of KNOWN_MERCHANTS) {
      expect(presets.has(preset), key).toBe(true);
    }
  });
});

const CATEGORIES: ReadonlyMap<CategoryPreset, string> = new Map<CategoryPreset, string>([
  ["supermarket", "groceries-supermarket"],
  ["streaming", "subscriptions-streaming"],
]);

const held = (change: Partial<HeldMerchant> = {}): HeldMerchant => ({
  id: "carrefour",
  keys: ["CARREFOUR"],
  untouched: true,
  defaultCategoryId: null,
  ...change,
});

describe("a listed merchant's default category", () => {
  test("an untouched merchant of a listed key gets the category of its preset", () => {
    expect(
      knownDefaults(
        [
          held(),
          // Its town kept in its cleaned label: its name, the shop's, is the listed key.
          held({ id: "netflix", keys: ["NETFLIX RIVERTON", "NETFLIX"] }),
          held({ id: "greenmarket", keys: ["GREENMARKET"] }),
        ],
        CATEGORIES,
      ),
    ).toEqual([
      { merchantId: "carrefour", categoryId: "groceries-supermarket" },
      { merchantId: "netflix", categoryId: "subscriptions-streaming" },
    ]);
  });

  test("the user's own default on it is never overwritten", () => {
    expect(knownDefaults([held({ defaultCategoryId: "bakery" })], CATEGORIES)).toEqual([]);
  });

  test("a merchant the user changed gets none, even with no default", () => {
    expect(knownDefaults([held({ untouched: false })], CATEGORIES)).toEqual([]);
  });

  test("none when the user has no category of that preset, or its keys name two", () => {
    expect(knownDefaults([held({ keys: ["ENGIE"] })], CATEGORIES)).toEqual([]);
    expect(knownDefaults([held({ keys: ["CARREFOUR", "NETFLIX"] })], CATEGORIES)).toEqual([]);
  });
});
