import { m } from "@gousset/i18n/messages";
import { formatCount } from "@gousset/ui/lib/count";

// The merchants pages' counts, worded in the page's language with the plural it takes.

/** Which plural form a count takes, per language: built once, since building one is slow. */
const plurals = new Map<string, Intl.PluralRules>();

function isOne(count: number, locale: string): boolean {
  const known = plurals.get(locale) ?? new Intl.PluralRules(locale);

  plurals.set(locale, known);

  return known.select(count) === "one";
}

/** "12 merchants", "1 merchant": how many match a search. */
export function merchantsCount(count: number, locale: string): string {
  const written = formatCount(count, locale);

  return isOne(count, locale)
    ? m.merchantsCountOne({ count: written })
    : m.merchantsCountOther({ count: written });
}

/** What a merchant's deletion leaves (#333): how many lines it holds, and that they keep going. */
export function deletionLines(count: number, locale: string): string {
  if (count === 0) {
    return m.merchantDeleteLinesNone();
  }

  const written = formatCount(count, locale);

  return isOne(count, locale)
    ? m.merchantDeleteLinesOne({ count: written })
    : m.merchantDeleteLinesOther({ count: written });
}

/** A deletion refused while rules name the merchant (#333): which ones, by place. */
export function rulesRefusal(places: ReadonlyArray<number>, locale: string): string {
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  const rules = list.format(places.map((place) => formatCount(place, locale)));

  return places.length === 1
    ? m.merchantRefusalInRulesOne({ rules })
    : m.merchantRefusalInRulesOther({ rules });
}

/** "3 labels", "1 label": how many cleaned labels name a merchant. */
export function labelsCount(count: number, locale: string): string {
  const written = formatCount(count, locale);

  return isOne(count, locale)
    ? m.merchantsLabelsOne({ count: written })
    : m.merchantsLabelsOther({ count: written });
}
