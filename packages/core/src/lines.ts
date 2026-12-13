import { minorDigits } from "@gousset/import";
import { Effect, Result } from "effect";

import type { Receipt } from "./attachments/attachments";
import type { LineCategory } from "./category-store";
import type { LineBank } from "./merchants/bank-lines";
import type { NamedMerchant, RestOf } from "./merchants/line-merchant";
import { LineNotFound, LineSearchRefused, NoteTooLong } from "./errors";
import type { LineCashMove, LineTrade, LineTransferSide } from "./investments/line-trades";
import { MAX_NOTE, noteLength, noteOf } from "./line-note";
import type { LineKey } from "./line-order";
import { LineStore } from "./line-store";
import type { AmountBounds, FoundLine, LineQuery } from "./line-store";
import type { LineInstalment } from "./loans/loans";
import type { LinePlanned } from "./planned/paying";
import type { Money } from "./month";
import type { SubjectName } from "./subjects/counting";
import type { LinePurchase } from "./subscriptions/purchases";
import { today } from "./today";

// Every line of every account, searched and read for the operations page and the MCP door alike
// (#21). What a search means, and what a note may be (#457), is decided here; the store only reads
// and writes.

/** What a search of the lines asks for; every field may be left out. */
export type LineSearch = {
  /**
   * A piece of the label, memo, counterparty's name or the user's note (#457), any case; `%`, `_`
   * and `\` are themselves. Blank for none.
   */
  readonly text?: string;
  /** One account's lines; an id that names none of the user's accounts gives no line. */
  readonly accountId?: string;
  /**
   * The lines of the expenses attached to this subject or to any of its descendants (#37); an id
   * that names none of the user's subjects gives no line.
   */
  readonly subjectId?: string;
  /**
   * The lines that paid this merchant, as a line's merchant is read (`./merchants/line-merchant`):
   * whatever cleaned label the bank wrote (#415); an id that names none of the user's merchants gives
   * no line.
   */
  readonly merchantId?: string;
  /**
   * The lines with an entry in this category or in one of its children (#415); an id that names
   * none of the user's categories gives no line.
   */
  readonly categoryId?: string;
  /** Booked on or after this day, `YYYY-MM-DD`. */
  readonly from?: string;
  /** Booked on or before this day, `YYYY-MM-DD`. */
  readonly to?: string;
  /**
   * The least amount, a decimal in major units ("12.5"), against the line's absolute amount in its
   * account's currency; rounded up to that currency's minor units.
   */
  readonly amountMin?: string;
  /** The greatest amount, the same way; rounded down. */
  readonly amountMax?: string;
  /**
   * True: the lines to review only: held as near duplicates, counted lines that wait for the user to
   * choose their transfer's other side among several (#26), and counted lines whose entry is still
   * where the import put it, in its kind's fallback (#23). Otherwise the counted ones. Discarded
   * lines never.
   */
  readonly toReview?: boolean;
  /** The `next` of the page before. */
  readonly after?: string;
  /** How many lines: 100 by default, 1 to 500. */
  readonly limit?: number;
};

export type LineAccount = {
  readonly id: string;
  readonly name: string;
  readonly institution: string | null;
};

/** A line as the operations page lists it. */
export type LineRow = {
  readonly id: string;
  readonly bookedOn: string;
  readonly valueOn: string | null;
  readonly label: string;
  readonly memo: string | null;
  readonly counterpartyName: string | null;
  readonly amount: Money;
  readonly account: LineAccount;
  /**
   * Held as a near duplicate; or, in a search of the lines to review, any line it gives (a
   * transfer's side to choose among several, a line not classified yet): waiting for the user.
   */
  readonly toReview: boolean;
  /**
   * The category of its one entry (with its parent's name, for a child); null for a line with none
   * (held, of no amount) or split across several, and for a change in value.
   */
  readonly category: LineCategory | null;
  /**
   * Who it paid, with its look (#204): its one entry's merchant, else its cleaned label's, when
   * that is no payment intermediary; null for none known.
   */
  readonly merchant: NamedMerchant | null;
  /**
   * The purchase it paid the rest of (#417): a meal card's top-up on the bank card, read as paid to
   * the purchase's merchant; null for every other line.
   */
  readonly restOf: RestOf | null;
  /**
   * Who a line that names no one went to (#418: a loan's instalment, a bank fee, interest): the
   * account's bank, with its look, and the loan an instalment pays. It is no merchant, so `merchant`
   * stays null and the line counts in no merchant's figures; null for every other line.
   */
  readonly bank: LineBank | null;
  /** The movement a noted balance makes (#31): it has no label, the interface names it. */
  readonly fromBalance: boolean;
  /**
   * A change in value (#411): the movement of a noted balance on an investment account or a loan
   * (#270, #285). It is neither income nor expense, so it has no `category` here, though its entry
   * keeps the one it was made in; the interface says "change in value" and draws its amount
   * as money neither in nor out.
   */
  readonly valueChange: boolean;
  /** Its entries' subjects (#37), each once, by name: none for most lines. */
  readonly subjects: ReadonlyArray<SubjectName>;
  /**
   * The subject it pays back (#217): such a line is classified by it, as a transfer's side is by its
   * transfer, and has no category; null for most lines.
   */
  readonly payback: SubjectName | null;
  /**
   * Maybe a refund (#208): a line coming back that may cancel an expense, still classified by
   * default, that the user has not answered. It counts as no income until answered: confirmed, it
   * is linked as a refund; refused, it is an ordinary income.
   */
  readonly maybeRefund: boolean;
  /**
   * Among the lines to review, how many other lines coming back are proposed with it as refunds of
   * one purchase (#207), listed once with it; left out when the store did not read it.
   */
  readonly refundsWith?: number;
  /** The planned payment's occurrence it paid (#279, #454): null for most lines. */
  readonly planned?: LinePlanned | null;
  /**
   * The purchase, sale, dividend or fee it is the cash of (#455): none of the month's, it reads as
   * that operation at its broker, so `merchant` and `bank` are null; null for every other line.
   */
  readonly trade?: LineTrade | null;
  /**
   * The deposit or withdrawal it is the cash of (#482): it reads as that operation at its broker,
   * with the other account of its transfer, and stays an ordinary line otherwise; null for every
   * other line.
   */
  readonly cashMove?: LineCashMove | null;
  /**
   * The transfer it is a side of, paired (#557), on any account but an investment's deposit or
   * withdrawal (`cashMove` says that one): the other account and which way the money went, so that
   * the interface says "to Stock savings plan" in place of a category; null for every other line,
   * one proposed as a transfer and not paired yet included.
   */
  readonly transfer?: LineTransferSide | null;
  /**
   * The user's own words on this line (#457); null for most. On an instalment of a purchase (#576),
   * the purchase's: its first line's.
   */
  readonly note?: string | null;
  /**
   * The purchase paid in instalments it pays one of (#576): which one, of how many, and the
   * purchase's total so far; null or left out for most lines.
   */
  readonly purchase?: LinePurchase | null;
};

export type LinePage = {
  /** Newest first, in the order of `./line-order`. */
  readonly lines: ReadonlyArray<LineRow>;
  /** Give it as `after` for the next page; null on the last one. */
  readonly next: string | null;
  /** How many lines match in all, whatever the page. */
  readonly total: number;
};

/** A line with all that is known of it. */
export type LineDetail = LineRow & {
  /** What was paid in another currency, when the bank says so. */
  readonly originalAmount: Money | null;
  readonly counterpartyIban: string | null;
  /** A benefit account's credit: the day it expires. */
  readonly expiresOn: string | null;
  /**
   * Its receipts (#217), the first attached first: none for most lines. On an instalment of a
   * purchase (#576), those of all the purchase's lines.
   */
  readonly receipts: ReadonlyArray<Receipt>;
  /**
   * The loan's instalment it pays (#286): its schedule splits it, interest and insurance its
   * expense, the capital the debt going down; null or left out for most lines.
   */
  readonly instalment?: LineInstalment | null;
  readonly source: "import" | "manual" | "balance" | "counterpart";
  /** A held line: the line it looks like. */
  readonly duplicateOf: {
    readonly id: string;
    readonly bookedOn: string;
    readonly label: string;
    readonly amount: Money;
  } | null;
  /** The import that read it. */
  readonly import: {
    readonly id: string;
    readonly fileName: string;
    readonly format: string;
    /** When the file was dropped, ISO 8601. */
    readonly importedAt: string;
    readonly periodFrom: string | null;
    readonly periodTo: string | null;
  } | null;
};

export const DEFAULT_SEARCH_LINES = 100;
export const MAX_SEARCH_LINES = 500;

/** Beyond 11 digits of units, a bound in minor units of four digits would pass 2⁵³. */
const DECIMAL = /^[+-]?(\d{1,11})(?:[.,](\d+))?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** The day, whether the line takes money out, and its id (`./line-order`'s key). */
const CURSOR = /^(\d{4}-\d{2}-\d{2})_(in|out)_(.+)$/;

/** An exact decimal: `value` × 10^-`scale`. */
type Decimal = { readonly value: bigint; readonly scale: number };

/** A decimal in major units, its sign dropped: the bounds are against the absolute amount. */
function decimalOf(text: string): Decimal | undefined {
  const match = DECIMAL.exec(text.trim());

  if (match === null) {
    return undefined;
  }

  const units = match[1] ?? "0";
  const fraction = match[2] ?? "";

  return { value: BigInt(units + fraction), scale: fraction.length };
}

const TEN = BigInt(10);

const above = (a: Decimal, b: Decimal) =>
  a.value * TEN ** BigInt(b.scale) > b.value * TEN ** BigInt(a.scale);

/** A decimal in minor units of `digits`, rounded up or down to a whole one. */
function minorOf(decimal: Decimal, digits: number, rounding: "up" | "down"): number {
  if (decimal.scale <= digits) {
    return Number(decimal.value * TEN ** BigInt(digits - decimal.scale));
  }

  const divisor = TEN ** BigInt(decimal.scale - digits);
  const whole = decimal.value / divisor;
  const rest = decimal.value % divisor;

  return Number(rounding === "up" && rest > BigInt(0) ? whole + BigInt(1) : whole);
}

/** The bounds in each currency: none it can meet when its rounding leaves the minimum above. */
function boundsOf(min: Decimal | undefined, max: Decimal | undefined) {
  return (currency: string): AmountBounds | null => {
    const digits = minorDigits(currency);
    const minMinor = min === undefined ? null : minorOf(min, digits, "up");
    const maxMinor = max === undefined ? null : minorOf(max, digits, "down");

    return minMinor !== null && maxMinor !== null && minMinor > maxMinor
      ? null
      : { minMinor, maxMinor };
  };
}

function isDay(text: string): boolean {
  if (!DAY.test(text)) {
    return false;
  }

  const date = new Date(`${text}T00:00:00Z`);

  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

const cursorOf = (line: FoundLine) =>
  `${line.bookedOn}_${line.amountMinor < 0 ? "out" : "in"}_${line.id}`;

function afterOf(cursor: string): LineKey | undefined {
  const match = CURSOR.exec(cursor);
  const bookedOn = match?.[1];
  const id = match?.[3];

  return bookedOn === undefined || id === undefined || !isDay(bookedOn) || !UUID.test(id)
    ? undefined
    : { bookedOn, outgoing: match?.[2] === "out", id };
}

const refused = (reason: LineSearchRefused["reason"]) =>
  Result.fail(new LineSearchRefused({ reason }));

const blank = (text: string | undefined) => text === undefined || text.trim() === "";

function amountOf(search: LineSearch): Result.Result<LineQuery["amount"], LineSearchRefused> {
  const min = blank(search.amountMin) ? undefined : decimalOf(search.amountMin ?? "");
  const max = blank(search.amountMax) ? undefined : decimalOf(search.amountMax ?? "");

  if (
    (!blank(search.amountMin) && min === undefined) ||
    (!blank(search.amountMax) && max === undefined)
  ) {
    return refused("amount");
  }

  if (min !== undefined && max !== undefined && above(min, max)) {
    return refused("amount");
  }

  return Result.succeed(min === undefined && max === undefined ? null : boundsOf(min, max));
}

function limitOf(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_SEARCH_LINES;
  }

  return Math.min(Math.max(Math.trunc(limit), 1), MAX_SEARCH_LINES);
}

/** The query a search asks the store, as of `day`, or why it cannot be read. */
function queryOf(search: LineSearch, day: string): Result.Result<LineQuery, LineSearchRefused> {
  const { from, to } = search;

  if ((from !== undefined && !isDay(from)) || (to !== undefined && !isDay(to))) {
    return refused("period");
  }

  if (from !== undefined && to !== undefined && from > to) {
    return refused("period");
  }

  const after =
    search.after === undefined || search.after.trim() === "" ? null : afterOf(search.after);

  if (after === undefined) {
    return refused("cursor");
  }

  const amount = amountOf(search);

  if (Result.isFailure(amount)) {
    return Result.fail(amount.failure);
  }

  const text = search.text?.trim() ?? "";

  return Result.succeed({
    text: text === "" ? null : text,
    accountId: search.accountId ?? null,
    subjectId: search.subjectId ?? null,
    merchantId: search.merchantId ?? null,
    categoryId: search.categoryId ?? null,
    from: from ?? null,
    // As on the account page, a line booked after today is not shown: it is not counted in any
    // balance yet either (./accounts, `showAccount`).
    to: to === undefined || to > day ? day : to,
    amount: amount.success,
    state: search.toReview === true ? "held" : "counted",
    alsoLineIds: [],
    after,
    limit: limitOf(search.limit),
  });
}

const money = (minor: number, currency: string): Money => ({ minor, currency });

/** A line as a search gives it: to review when it is held, or among the lines to review. */
export function rowOf(line: FoundLine, reviewing = false): LineRow {
  return {
    id: line.id,
    bookedOn: line.bookedOn,
    valueOn: line.valueOn,
    label: line.label,
    memo: line.memo,
    counterpartyName: line.counterpartyName,
    amount: money(line.amountMinor, line.account.currency),
    account: {
      id: line.account.id,
      name: line.account.name,
      institution: line.account.institution,
    },
    toReview: line.state === "held" || reviewing,
    category: line.valueChange ? null : line.category,
    merchant: line.merchant,
    restOf: line.restOf,
    bank: line.bank,
    fromBalance: line.fromBalance,
    valueChange: line.valueChange,
    subjects: line.subjects,
    payback: line.payback,
    maybeRefund: line.maybeRefund,
    refundsWith: line.refundsWith?.length,
    planned: line.planned ?? null,
    trade: line.trade ?? null,
    cashMove: line.cashMove ?? null,
    transfer: line.transfer ?? null,
    note: line.note ?? null,
  };
}

/**
 * Every line of the user's that matches `search`, across accounts, newest first, a page at a time
 * (keyset on booked on and id: a line added meanwhile never shifts a page), with how many match in
 * all. Fails with `LineSearchRefused` for an amount, a period or a cursor that cannot be read.
 */
export const searchLines = (owner: string, search: LineSearch = {}) =>
  Effect.map(findLines(owner, search), (found) => {
    const page: LinePage = {
      lines: found.lines.map((line) => rowOf(line, search.toReview === true)),
      next: found.next,
      total: found.total,
    };

    return page;
  });

/**
 * The lines to review with each group of refunds of one purchase proposed together listed once
 * (#207): a line is left out when a line listed after it on the page (older) is proposed with it,
 * and it with that one, whose review links them all. The page's cursor stays its last line's.
 */
export function onceEachGroup(lines: ReadonlyArray<FoundLine>): ReadonlyArray<FoundLine> {
  const at = new Map(lines.map((line, index) => [line.id, index]));
  const withOf = new Map(lines.map((line) => [line.id, line.refundsWith ?? []]));
  const listedLater = (lineId: string, index: number) => (at.get(lineId) ?? -1) > index;

  return lines.filter((line, index) => {
    const group = line.refundsWith ?? [];

    return !group.some(
      (other) => listedLater(other, index) && (withOf.get(other) ?? []).includes(line.id),
    );
  });
}

/**
 * A page of `searchLines`, its lines as the store found them, with those among them that wait for
 * the user to choose their transfer's other side (`toChoose`): what the review proposes reads it
 * (`./review-queue`, #35), so that the queue and the filter "to review" are one definition.
 */
export const findLines = (owner: string, search: LineSearch = {}) =>
  Effect.gen(function* () {
    const store = yield* LineStore;
    const day = yield* today;
    const query = yield* Effect.fromResult(queryOf(search, day));

    // To review: the lines held, those whose transfer's other side the user must choose, and those
    // not classified yet (the store's).
    const reviewing = query.state === "held";
    const toChoose = reviewing ? yield* store.severalCandidates(owner, day) : [];

    const found = yield* store.search(owner, {
      ...query,
      alsoLineIds: toChoose,
      limit: query.limit + 1,
    });

    const lines = found.lines.slice(0, query.limit);
    const last = lines.at(-1);

    return {
      lines: reviewing ? onceEachGroup(lines) : lines,
      next: found.lines.length > query.limit && last !== undefined ? cursorOf(last) : null,
      total: found.total,
      toChoose: new Set(toChoose),
    };
  });

/**
 * One line of the user's as the lines to review give it, by the same definition as
 * `searchLines` with `toReview` (#35); undefined when it is none of them (classified, paired,
 * discarded, booked after today, or no line of the user's). `waitsForTransfer`: its transfer's
 * other side is the user's to choose.
 */
export const lineToReview = (owner: string, lineId: string) =>
  Effect.gen(function* () {
    const store = yield* LineStore;
    const day = yield* today;
    const toChoose = yield* store.severalCandidates(owner, day);

    const found = yield* store.search(owner, {
      text: null,
      accountId: null,
      subjectId: null,
      merchantId: null,
      categoryId: null,
      from: null,
      to: day,
      amount: null,
      state: "held",
      alsoLineIds: toChoose,
      onlyLineIds: [lineId],
      after: null,
      limit: 1,
    });

    const [line] = found.lines;

    return line === undefined ? undefined : { line, waitsForTransfer: toChoose.includes(lineId) };
  });

/**
 * One line of the user's, counted or held, with its detail: the amount in another currency, the
 * line a held one looks like, the import that read it. A line booked after today, or discarded,
 * is not shown. Fails with `LineNotFound`.
 */
export const showLine = (owner: string, lineId: string) =>
  Effect.gen(function* () {
    const store = yield* LineStore;
    const day = yield* today;
    const line = yield* store.show(owner, lineId, day);

    if (line === undefined) {
      return yield* new LineNotFound({ lineId });
    }

    const detail: LineDetail = {
      ...rowOf(line),
      originalAmount:
        line.originalAmountMinor === null || line.originalCurrency === null
          ? null
          : money(line.originalAmountMinor, line.originalCurrency),
      counterpartyIban: line.counterpartyIban,
      expiresOn: line.expiresOn,
      receipts: line.receipts,
      instalment: line.instalment ?? null,
      source: line.source,
      duplicateOf:
        line.duplicateOf === null
          ? null
          : {
              id: line.duplicateOf.id,
              bookedOn: line.duplicateOf.bookedOn,
              label: line.duplicateOf.label,
              amount: money(line.duplicateOf.amountMinor, line.duplicateOf.currency),
            },
      import: line.import,
    };

    return detail;
  });

/**
 * Writes the user's own words on a line (#457), trimmed, in place of those it had; nothing but space
 * removes them. Any line takes one but a line thrown away, which no list shows: `LineNotFound`, as
 * for another user's. What it wrote, and what it replaced.
 */
export const noteLine = (owner: string, lineId: string, typed: string) =>
  Effect.gen(function* () {
    const store = yield* LineStore;
    const note = noteOf(typed);

    if (note !== null && noteLength(note) > MAX_NOTE) {
      return yield* new NoteTooLong({ lineId });
    }

    const written = yield* store.writeNote(owner, lineId, note);

    if (written === undefined) {
      return yield* new LineNotFound({ lineId });
    }

    return { note, before: written.before };
  });
