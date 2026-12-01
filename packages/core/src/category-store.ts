import type { QueryFailed } from "@gousset/db/user-data";
import { Context } from "effect";
import type { Effect, Result } from "effect";

import { shownColor, shownIcon } from "./category-looks";
import type { CategoryColorKey, CategoryIconKey } from "./category-looks";
import type { CategoryOperation } from "./default-categories";
import type { CategoryNotFound, LineNotFound } from "./errors";
import type { MerchantNotFound } from "./merchants/errors";

/** An entry's kind, and its category's: money out or money in. */
export type EntryKind = "expense" | "income";

/** What a category is compared with: the six-month average, a fixed amount, or nothing. */
export type Benchmark =
  | { readonly mode: "automatic" }
  /** A fixed amount, in minor units of the user's currency. */
  | { readonly mode: "fixed"; readonly minor: number }
  | { readonly mode: "none" };

/** A category's row, as the logic reads it. */
export type CategoryRecord = {
  readonly id: string;
  /** Null for a top-level category. */
  readonly parentId: string | null;
  readonly kind: EntryKind;
  readonly name: string;
  /** A key of `CATEGORY_ICONS` (`./category-looks`); null for none. */
  readonly icon: string | null;
  /** A key of `CATEGORY_COLORS`; null for its parent's, or none at the top. */
  readonly color: string | null;
  readonly position: number;
  /** When it was archived, ISO 8601; null while in use. */
  readonly archivedAt: string | null;
  readonly benchmark: Benchmark;
  /** Its kind's fallback, "Other": where an entry goes until it is classified. */
  readonly fallback: boolean;
  /**
   * The operation whose lines of its kind it takes (#194, #197): a loan's instalments, the bank's
   * fees, interest; null for none. One category per kind and operation.
   */
  readonly operation: CategoryOperation | null;
};

/** A new category: every setting but its id, made by the database. */
export type NewCategory = Omit<CategoryRecord, "id" | "archivedAt">;

/** What an update sets on a category; the rest stays. */
export type CategoryPatch = Partial<
  Pick<
    CategoryRecord,
    "name" | "parentId" | "icon" | "color" | "position" | "archivedAt" | "benchmark" | "operation"
  >
>;

/**
 * One step of a change to the categories, applied in order in one transaction: a category made, a
 * category's columns set, every entry of one category moved to another, every merchant's default
 * category moved from one to another, a category deleted (once no entry uses it: the database
 * refuses it otherwise, at commit; a merchant's default on it is cleared, as its key does), the
 * entries of an operation following its mark (`MarkFollowed`).
 */
export type CategoryStep =
  | { readonly step: "insert"; readonly category: NewCategory }
  | { readonly step: "update"; readonly id: string; readonly patch: CategoryPatch }
  | { readonly step: "move_entries"; readonly from: string; readonly into: string }
  | { readonly step: "move_defaults"; readonly from: string; readonly into: string }
  | { readonly step: "delete"; readonly id: string }
  | { readonly step: "follow_mark"; readonly mark: MarkFollowed };

/**
 * The entries a mark moved or cleared takes with it (#197): those of `kind` still classified by
 * default whose line is of `operation` (its label's prefix, and for a loan, a line that pays an
 * instalment of a schedule, #286) go to `into`; all of them when `from` is null (a mark set or
 * moved), only those in `from` otherwise (a mark cleared, `into` then the kind's fallback).
 */
export type MarkFollowed = {
  readonly kind: EntryKind;
  readonly operation: CategoryOperation;
  readonly from: string | null;
  readonly into: string;
};

/**
 * The categories as a change left them, the ids of those it made, in its steps' order, and how
 * many entries followed a mark.
 */
export type CategoryChange = {
  readonly categories: ReadonlyArray<CategoryRecord>;
  readonly inserted: ReadonlyArray<string>;
  readonly followed: number;
};

/** How much a category is used: its entries, and their net amount per currency over days. */
export type CategoryUse = {
  readonly categoryId: string;
  /** Every entry of the category's own, whenever it happened. */
  readonly entries: number;
  /**
   * The net amount of its own entries that happened in the range, per currency of their lines'
   * accounts: payments less refunds, in minor units, positive the entry's way. The money of a
   * line coming back that may be a refund, which the user has not answered, is no income until
   * then (#208, `maybeRefundsAmong`): it is left out, its entry still counted in `entries`.
   */
  readonly net: ReadonlyArray<{ readonly currency: string; readonly minor: number }>;
};

/** What a category's own expenses cost in one month, in one currency (#33). */
export type MonthlySpending = {
  readonly categoryId: string;
  /** `YYYY-MM`, by the day each expense happened. */
  readonly month: string;
  /** The currency of their lines' accounts. */
  readonly currency: string;
  /** Payments less refunds, in minor units: an expense at its net cost. */
  readonly minor: number;
};

/** A line's category, as a search or a line's detail gives it; null for a line with no entry. */
export type LineCategory = {
  readonly id: string;
  readonly name: string;
  /** Its parent's name, for a child. */
  readonly parentName: string | null;
  readonly kind: EntryKind;
  /** Its icon; null for none. */
  readonly icon: CategoryIconKey | null;
  /** The colour it is shown in: its own, else its parent's (#205); null for none. */
  readonly color: CategoryColorKey | null;
};

/**
 * The days a read of the categories' spending counts, both included; `today`, the day a paid-back
 * subject's figures are read as of (#217): its expenses count at the share left to the user.
 */
export type SpendingRange = {
  readonly from: string;
  readonly to: string;
  readonly today: string;
};

/** A category and its parent's name and colour, as the database or a list reads them. */
export type ShownCategoryFacts = {
  readonly id: string;
  readonly name: string;
  readonly kind: EntryKind;
  readonly icon: string | null;
  readonly color: string | null;
  readonly parentName: string | null;
  readonly parentColor: string | null;
};

/** A category as a line shows it: its icon, and its own colour or its parent's. */
export function lineCategoryOf(facts: ShownCategoryFacts): LineCategory {
  return {
    id: facts.id,
    name: facts.name,
    parentName: facts.parentName,
    kind: facts.kind,
    icon: shownIcon(facts.icon),
    color: shownColor(facts.color, facts.parentColor),
  };
}

/** What a line's classification is decided from, read in the transaction that writes it. */
export type LineEntries = {
  readonly lineId: string;
  readonly amountMinor: number;
  /** The entries the line is a part of. */
  readonly entries: ReadonlyArray<{ readonly id: string; readonly kind: EntryKind }>;
  /** A side of a transfer (#26): it is the transfer, and has no entry. */
  readonly paired: boolean;
  /** A line that pays back a subject (#217): its subject classifies it, and it has no entry. */
  readonly paidBack: boolean;
  readonly categories: ReadonlyArray<CategoryRecord>;
};

/**
 * Where the categories are read and written. The live layer (`DatabaseCategoryStore`) goes through
 * `UserData`; tests give an in-memory one (`memoryCategoryStore`). What a change may do is decided
 * by the logic (`./categories`), whose `decide` each write calls inside its transaction, on what
 * that transaction read.
 */
export class CategoryStore extends Context.Service<
  CategoryStore,
  {
    /** Every category of the user's, archived ones included. */
    readonly list: (owner: string) => Effect.Effect<ReadonlyArray<CategoryRecord>, QueryFailed>;
    /**
     * Each category's entries, and the net amount of those that happened from `from` to `to`,
     * both included; a category with no entry is left out.
     */
    readonly use: (
      owner: string,
      range: SpendingRange,
    ) => Effect.Effect<ReadonlyArray<CategoryUse>, QueryFailed>;
    /**
     * The user's expenses that happened from `from` to `to` (both included), at their net cost,
     * summed by category, month and currency; one row per category, month and currency with any.
     */
    readonly spending: (
      owner: string,
      range: SpendingRange,
    ) => Effect.Effect<ReadonlyArray<MonthlySpending>, QueryFailed>;
    /**
     * The day the user's first entry happened, expense or income: where their data starts, and
     * the first month an average counts. Null with no entry.
     */
    readonly firstEntry: (owner: string) => Effect.Effect<string | null, QueryFailed>;
    /** Applies the steps `decide` gives from the user's categories, in one transaction. */
    readonly change: <E>(
      owner: string,
      decide: (
        categories: ReadonlyArray<CategoryRecord>,
      ) => Result.Result<ReadonlyArray<CategoryStep>, E>,
    ) => Effect.Effect<CategoryChange, E | QueryFailed>;
    /**
     * Puts the one entry of a line in the category `decide` gives, as the user's choice
     * (`classified_by = user`), in one transaction. Fails with `LineNotFound` for no line of the
     * user's.
     */
    readonly classifyLine: <E>(
      owner: string,
      lineId: string,
      decide: (
        facts: LineEntries,
      ) => Result.Result<{ readonly entryId: string; readonly categoryId: string }, E>,
    ) => Effect.Effect<LineCategory, E | LineNotFound | CategoryNotFound | QueryFailed>;
    /**
     * Sets a merchant's default category to the one `decide` gives from the user's categories, or
     * clears it (null), in one transaction that takes its turn with the changes of the categories.
     * Gives the category set, null when cleared. Fails with `MerchantNotFound` for no merchant of
     * the user's.
     */
    readonly setMerchantDefault: <E>(
      owner: string,
      merchantId: string,
      decide: (categories: ReadonlyArray<CategoryRecord>) => Result.Result<string | null, E>,
    ) => Effect.Effect<LineCategory | null, E | MerchantNotFound | QueryFailed>;
  }
>()("@gousset/core/CategoryStore") {}
