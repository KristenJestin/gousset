import { Effect, Layer } from "effect";

import type { MemoryImport, MemoryLine, MemoryRows } from "./account-store-memory";
import type { LineCategory } from "./category-store";
import type { ImportFormat } from "./imports/summary";
import { byKey, byLineOrder, keyOf } from "./line-order";
import type { LineCashMove, LineTrade, LineTransferSide } from "./investments/line-trades";
import { LineStore } from "./line-store";
import type { FoundLine, FoundLineDetail, LineQuery } from "./line-store";
import type { LineBank } from "./merchants/bank-lines";
import type { NamedMerchant } from "./merchants/line-merchant";
import type { LinePlanned } from "./planned/paying";
import { isValueMovement } from "./value-entries";
import { subtreeOf } from "./subjects/counting";
import type { SubjectName, SubjectNode } from "./subjects/counting";
import { candidateFinder } from "./transfers/pairing";

// An in-memory `LineStore`, for tests: the same reads as the database's, on the rows an in-memory
// `AccountStore` takes (`MemoryRows`), with what a line's detail adds. A restart forgets them.

/** A line of the memory store, with its detail: manual and with no detail unless said otherwise. */
export type MemoryLineDetail = MemoryLine & {
  readonly source?: FoundLineDetail["source"];
  readonly importId?: string;
  readonly originalAmountMinor?: number;
  readonly originalCurrency?: string;
  readonly counterpartyIban?: string;
  readonly duplicateOfLineId?: string;
  readonly expiresOn?: string;
  /** The category of its one entry. */
  readonly category?: LineCategory;
  /** The categories of every entry of a split line, which `category` leaves out; as the database's. */
  readonly splitCategoryIds?: ReadonlyArray<string>;
  /** Who it paid, as the database reads it (#204). */
  readonly merchant?: NamedMerchant;
  /** The bank a line that names no one went to (#418). */
  readonly bank?: LineBank;
  /** Who put its entry in its category; `default`, the import, waits for the user. */
  readonly classifiedBy?: "default" | "rule" | "user";
  /** Its part in its entry: `refund` when linked to an expense, whose entry it then follows. */
  readonly role?: "payment" | "refund";
  /** Its entries' subjects (#37). */
  readonly subjects?: ReadonlyArray<SubjectName>;
  /** Maybe a refund the user has not answered (#208): the database computes it on read. */
  readonly maybeRefund?: boolean;
  /** It pays a loan's instalment (#286): its entry is split by the schedule, not to review. */
  readonly paysInstalment?: boolean;
  /** The lines proposed with it as refunds of one expense (#207), as the database reads them. */
  readonly refundsWith?: ReadonlyArray<string>;
  /** The planned payment's occurrence it paid (#279), as the database reads it. */
  readonly planned?: LinePlanned;
  /** The trade it is the cash of (#455), as the database reads it. */
  readonly trade?: LineTrade;
  /** The deposit or withdrawal it is the cash of (#482), as the database reads it. */
  readonly cashMove?: LineCashMove;
  /** The other side of the transfer it is paired in (#557), as the database reads it. */
  readonly transfer?: LineTransferSide;
  /** The user's note on it (#457). */
  readonly note?: string;
};

/** An import of the memory store, as a line's detail names it. */
export type MemoryLineImport = MemoryImport & {
  readonly id: string;
  readonly fileName: string;
  readonly format: ImportFormat;
  /** ISO 8601. */
  readonly importedAt: string;
  readonly periodFrom: string | null;
};

/** One user's rows: those of `MemoryRows`, lines and imports with their detail. */
export type MemoryLineRows = Omit<MemoryRows, "lines" | "imports"> & {
  readonly lines?: ReadonlyArray<MemoryLineDetail>;
  readonly imports?: ReadonlyArray<MemoryLineImport>;
  /** The user's subjects, whose tree a search by subject reads (#37). */
  readonly subjects?: ReadonlyArray<SubjectNode>;
  /** The user's categories and their parents, whose tree a search by category reads (#415). */
  readonly categories?: ReadonlyArray<{ readonly id: string; readonly parentId: string | null }>;
};

/** The text a search reads, as the database's (`label || ' ' || coalesce(memo, '') || …`). */
const searchedOf = (line: MemoryLineDetail) =>
  `${line.label} ${line.memo ?? ""} ${line.counterpartyName ?? ""}`.toLowerCase();

/** Newest first, the order's (`./line-order`) the other way. */
const newestFirst = (a: MemoryLineDetail, b: MemoryLineDetail) => byLineOrder(b, a);

function matches(
  line: MemoryLineDetail,
  currency: string,
  query: LineQuery,
  subtree: ReadonlySet<string> | null,
  categories: ReadonlySet<string> | null,
): boolean {
  const { after } = query;
  const absolute = Math.abs(line.amountMinor);
  const bounds = query.amount === null ? undefined : query.amount(currency);

  const state = line.state ?? "counted";

  return (
    (state === query.state ||
      (query.state === "held" &&
        state === "counted" &&
        (query.alsoLineIds.includes(line.id) ||
          (line.classifiedBy === "default" &&
            (line.role ?? "payment") === "payment" &&
            line.paysInstalment !== true)))) &&
    line.bookedOn <= query.to &&
    (query.onlyLineIds === undefined || query.onlyLineIds.includes(line.id)) &&
    (query.from === null || line.bookedOn >= query.from) &&
    (query.accountId === null || line.accountId === query.accountId) &&
    (subtree === null || (line.subjects ?? []).some((each) => subtree.has(each.id))) &&
    (query.merchantId === null || line.merchant?.id === query.merchantId) &&
    // Any of its entries, as the database reads it: a split line has several.
    (categories === null ||
      [line.category?.id, ...(line.splitCategoryIds ?? [])].some(
        (each) => each !== undefined && categories.has(each),
      )) &&
    (query.text === null ||
      searchedOf(line).includes(query.text.toLowerCase()) ||
      (line.note ?? "").toLowerCase().includes(query.text.toLowerCase())) &&
    (bounds === undefined ||
      (bounds !== null &&
        (bounds.minMinor === null || absolute >= bounds.minMinor) &&
        (bounds.maxMinor === null || absolute <= bounds.maxMinor))) &&
    (after === null || byKey(keyOf(line), after) < 0)
  );
}

/** A counted or held line of `own`'s, with its account; undefined for a discarded one. */
function withAccount(own: MemoryLineRows, line: MemoryLineDetail): FoundLine | undefined {
  const owned = own.accounts?.find((each) => each.id === line.accountId);
  const state = line.state ?? "counted";

  if (owned === undefined || state === "discarded") {
    return undefined;
  }

  return {
    id: line.id,
    bookedOn: line.bookedOn,
    valueOn: line.valueOn,
    label: line.label,
    memo: line.memo,
    counterpartyName: line.counterpartyName,
    amountMinor: line.amountMinor,
    state,
    account: {
      id: owned.id,
      name: owned.name,
      institution: owned.institution,
      currency: owned.currency,
    },
    category: line.category ?? null,
    merchant: line.merchant ?? null,
    // The memory store keeps no top-ups (#417).
    restOf: null,
    bank: line.bank ?? null,
    fromBalance: sourceOf(line) === "balance",
    valueChange: isValueMovement(sourceOf(line), owned.kind),
    subjects: line.subjects ?? [],
    // The memory store keeps no subject's payback lines (#217).
    payback: null,
    maybeRefund: line.maybeRefund ?? false,
    refundsWith: line.refundsWith,
    planned: line.planned ?? null,
    trade: line.trade ?? null,
    cashMove: line.cashMove ?? null,
    transfer: line.transfer ?? null,
    note: line.note ?? null,
  };
}

function sourceOf(line: MemoryLineDetail): FoundLineDetail["source"] {
  return line.source ?? (line.importId === undefined ? "manual" : "import");
}

/**
 * The counted lines of `own` booked on or before `day` with several candidates for their transfer's
 * other side, by the same rules as the database's. The memory store keeps no transfer: every line
 * is still to review and no side of one.
 */
function severalCandidatesOf(own: MemoryLineRows, day: string): ReadonlyArray<string> {
  const pool = (own.lines ?? []).flatMap((line) => {
    const shown = withAccount(own, line);
    const owned = own.accounts?.find((each) => each.id === line.accountId);

    return shown === undefined ||
      owned === undefined ||
      shown.state !== "counted" ||
      sourceOf(line) === "balance" ||
      line.amountMinor === 0 ||
      line.bookedOn > day
      ? []
      : [{ ...line, accountKind: owned.kind, currency: shown.account.currency }];
  });

  const candidates = candidateFinder(pool);

  return pool.flatMap((line) => (candidates(line).length > 1 ? [line.id] : []));
}

/** A `LineStore` holding each user's rows in memory, `rows` by owner. */
export function memoryLineStore(rows: ReadonlyMap<string, MemoryLineRows> = new Map()) {
  // The notes written since, by line, over the rows given.
  const notes = new Map<string, string | null>();

  const of = (owner: string): MemoryLineRows => {
    const own = rows.get(owner) ?? {};

    return {
      ...own,
      lines: own.lines?.map((line) => {
        const note = notes.get(line.id);

        return note === undefined ? line : { ...line, note: note ?? undefined };
      }),
    };
  };

  return Layer.sync(LineStore, () => ({
    search: (owner, query) =>
      Effect.sync(() => {
        const own = of(owner);

        const subtree =
          query.subjectId === null ? null : subtreeOf(own.subjects ?? [], query.subjectId);

        // A category and its children, as the database reads the tree: two levels.
        const categories =
          query.categoryId === null
            ? null
            : new Set(
                (own.categories ?? []).flatMap((each) =>
                  each.id === query.categoryId || each.parentId === query.categoryId
                    ? [each.id]
                    : [],
                ),
              );

        const everyMatch = (own.lines ?? [])
          .flatMap((line) => {
            const shown = withAccount(own, line);

            return shown !== undefined &&
              matches(line, shown.account.currency, { ...query, after: null }, subtree, categories)
              ? [{ line, shown }]
              : [];
          })
          .sort((a, b) => newestFirst(a.line, b.line));

        const page = everyMatch
          .filter(({ line, shown }) =>
            matches(line, shown.account.currency, query, subtree, categories),
          )
          .slice(0, query.limit)
          .map(({ shown }) => shown);

        return { lines: page, total: everyMatch.length };
      }),

    show: (owner, lineId, day) =>
      Effect.sync((): FoundLineDetail | undefined => {
        const own = of(owner);
        const line = own.lines?.find((each) => each.id === lineId);
        const shown = line === undefined ? undefined : withAccount(own, line);

        if (line === undefined || shown === undefined || line.bookedOn > day) {
          return undefined;
        }

        const original = own.lines?.find((each) => each.id === line.duplicateOfLineId);

        const originalAccount = own.accounts?.find((each) => each.id === original?.accountId);

        const read = own.imports?.find((each) => each.id === line.importId);

        return {
          ...shown,
          source: sourceOf(line),
          originalAmountMinor: line.originalAmountMinor ?? null,
          originalCurrency: line.originalCurrency ?? null,
          counterpartyIban: line.counterpartyIban ?? null,
          expiresOn: line.expiresOn ?? null,
          // The memory store keeps no receipt (#217): their files are on disk.
          receipts: [],
          duplicateOf:
            original === undefined
              ? null
              : {
                  id: original.id,
                  bookedOn: original.bookedOn,
                  label: original.label,
                  amountMinor: original.amountMinor,
                  currency: originalAccount?.currency ?? shown.account.currency,
                },
          import:
            read === undefined
              ? null
              : {
                  id: read.id,
                  fileName: read.fileName,
                  format: read.format,
                  importedAt: read.importedAt,
                  periodFrom: read.periodFrom,
                  periodTo: read.periodTo,
                },
        };
      }),

    writeNote: (owner, lineId, note) =>
      Effect.sync(() => {
        const line = of(owner).lines?.find((each) => each.id === lineId);

        if (line === undefined || line.state === "discarded") {
          return;
        }

        notes.set(lineId, note);

        return { before: line.note ?? null };
      }),

    severalCandidates: (owner, day) => Effect.sync(() => severalCandidatesOf(of(owner), day)),
  }));
}
