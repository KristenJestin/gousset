import { AccountId, Day } from "@gousset/core/account-values";
import type { FilterTarget } from "@gousset/ui/lib/filter-links";
import { MAX_FILTER_TEXT } from "@gousset/ui/lib/operations";
import type { OperationsFilterValues } from "@gousset/ui/lib/operations";
import { Effect, Match, Option, Schema, SchemaGetter } from "effect";

import type { LineFilters } from "@/queries/line-keys";

import { Month } from "./month";

/** A line's id, as the database makes them. */
export const LineId = Schema.String.check(
  Schema.isUUID(undefined, { message: "A line is named by its id, a UUID." }),
);

/**
 * A value of the address read with `schema`, or dropped when it cannot be: anyone may type an
 * address, and a wrong piece of it opens the page without that filter rather than failing it.
 */
const forgiving = <S extends Schema.Top>(schema: S) =>
  Schema.optional(
    Schema.UndefinedOr(schema).pipe(
      Schema.catchDecoding(() => Effect.succeed(Option.some(undefined))),
    ),
  );

/** Text cut to what the server reads: a longer address opens the page with its first part. */
const Cut = Schema.String.pipe(
  Schema.decode({
    decode: SchemaGetter.transform((text: string) => text.slice(0, MAX_FILTER_TEXT)),
    encode: SchemaGetter.transform((text: string) => text),
  }),
);

/**
 * Words and amounts as the address gives them back: the router reads `?min=12.5` as a number and
 * `?q=lunch` as a string; both are the text the user typed.
 */
const Typed = Schema.Union([Cut, Schema.Finite]);

/** A subject's id, as the database makes them. */
const SubjectId = Schema.String.check(
  Schema.isUUID(undefined, { message: "A subject is named by its id, a UUID." }),
);

/** A merchant's id, as the database makes them. */
const MerchantId = Schema.String.check(
  Schema.isUUID(undefined, { message: "A merchant is named by its id, a UUID." }),
);

/** A category's id, as the database makes them. */
const CategoryId = Schema.String.check(
  Schema.isUUID(undefined, { message: "A category is named by its id, a UUID." }),
);

/**
 * The operations page's address: its filters, and the open line, so that an address opens the
 * same list and the same line. `month` is the older address of a month's operations
 * (`?month=2026-10`, which the review links to), read as that month's first to last day.
 * `subject` keeps one subject's expenses, its descendants' with them (#37): a subject's page and the
 * review's "by subject" link to it. `merchant` keeps the lines that paid one merchant, whatever
 * label the bank wrote, and `category` one category's, its children's with them (#415): what a
 * line shows, its merchant, category, account and subjects, links to them.
 */
export const OperationsSearch = Schema.Struct({
  subject: forgiving(SubjectId),
  merchant: forgiving(MerchantId),
  category: forgiving(CategoryId),
  q: forgiving(Typed),
  account: forgiving(AccountId),
  from: forgiving(Day),
  to: forgiving(Day),
  min: forgiving(Typed),
  max: forgiving(Typed),
  review: forgiving(Schema.Boolean),
  line: forgiving(LineId),
  month: forgiving(Month),
});

export type OperationsSearch = typeof OperationsSearch.Type;

const textOf = (value: string | number | undefined) => (value === undefined ? "" : String(value));

/** The last day of a month (`2025-02` gives `2025-02-28`). */
function lastDayOf(month: string): string {
  const year = Number(month.slice(0, 4));
  const number = Number(month.slice(5, 7));
  // Day 0 of the next month is this month's last.
  const days = new Date(Date.UTC(year, number, 0)).getUTCDate();

  return `${month}-${String(days).padStart(2, "0")}`;
}

/** The filters an address sets, as the filter bar shows them. */
export function filtersOf(search: OperationsSearch): OperationsFilterValues {
  // The older address names a month only, and only when it names no day of its own.
  const month = search.from === undefined && search.to === undefined ? search.month : undefined;

  return {
    search: textOf(search.q),
    accountId: search.account ?? null,
    subjectId: search.subject ?? null,
    merchantId: search.merchant ?? null,
    categoryId: search.category ?? null,
    from: search.from ?? (month === undefined ? null : `${month}-01`),
    to: search.to ?? (month === undefined ? null : lastDayOf(month)),
    min: textOf(search.min),
    max: textOf(search.max),
    toReview: search.review === true,
  };
}

const blankAsNone = (text: string) => (text.trim() === "" ? undefined : text);

/**
 * An amount for the address: the router quotes a string that looks like a number
 * (`?min=%22100%22`), so one that reads back the same as a number goes in as that number.
 */
function amountOf(text: string): string | number | undefined {
  const typed = blankAsNone(text);

  if (typed === undefined) {
    return undefined;
  }

  const number = Number(typed);

  return Number.isFinite(number) && String(number) === typed ? number : typed;
}

/** The address of the filters, with the line `line` open; what is not set is left out. */
export function searchOf(
  values: OperationsFilterValues,
  line: string | undefined,
): OperationsSearch {
  return {
    subject: values.subjectId ?? undefined,
    merchant: values.merchantId ?? undefined,
    category: values.categoryId ?? undefined,
    q: blankAsNone(values.search),
    account: values.accountId ?? undefined,
    from: values.from ?? undefined,
    to: values.to ?? undefined,
    min: amountOf(values.min),
    max: amountOf(values.max),
    review: values.toReview ? true : undefined,
    line,
  };
}

/** The search the server runs for the filters. */
export function lineFiltersOf(values: OperationsFilterValues): LineFilters {
  return {
    text: blankAsNone(values.search),
    accountId: values.accountId ?? undefined,
    subjectId: values.subjectId ?? undefined,
    merchantId: values.merchantId ?? undefined,
    categoryId: values.categoryId ?? undefined,
    from: values.from ?? undefined,
    to: values.to ?? undefined,
    amountMin: blankAsNone(values.min),
    amountMax: blankAsNone(values.max),
    toReview: values.toReview ? true : undefined,
  };
}

/** One text for a set of filters, the same for the same filters whatever made them. */
export function filtersKey(values: OperationsFilterValues): string {
  return JSON.stringify([
    values.search,
    values.accountId,
    values.subjectId,
    values.merchantId,
    values.categoryId,
    values.from,
    values.to,
    values.min,
    values.max,
    values.toReview,
  ]);
}

/**
 * The address of the same list with the filter `target` added to those set, the open line closed:
 * what a line's merchant, category, account or subject links to (#415). A filter of that kind
 * already set is replaced.
 */
export function withFilter(search: OperationsSearch, target: FilterTarget): OperationsSearch {
  const { line: _closed, ...kept } = search;

  return Match.value(target.kind).pipe(
    Match.when("merchant", () => ({ ...kept, merchant: target.id })),
    Match.when("category", () => ({ ...kept, category: target.id })),
    Match.when("account", () => ({ ...kept, account: target.id })),
    Match.when("subject", () => ({ ...kept, subject: target.id })),
    Match.exhaustive,
  );
}
