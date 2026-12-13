import { Effect } from "effect";

import type { LineDetail, LinePage } from "../lines";
import { noteLine } from "../lines";
import type { Look } from "../look";
import type { Money } from "../month";
import { today } from "../today";
import type { Recurring } from "./instalments";
import { Subscriptions, chargeRange, detectedAsOf } from "./subscriptions";

// A purchase paid in instalments (#576; docs/data-model.md, v0.4): to the user, one purchase paid
// in several times, with one merchant, one note, its receipts and its total so far. It is the plan
// the user marked (`instalment_plan`), read on detection as any plan is (`./instalments`), and
// nothing more is stored: each instalment's line keeps its own expense, so that each stays spent in
// its own month and no row is written again when the mark is set or taken back.
//
// - Its note is its first instalment's line's (`statement_line.note`): written from any of its
//   lines, shown on all of them; taken back, the first line keeps it and the others show their own
//   again.
// - Its receipts are those of all its lines: one attached from a line stays on that line's row, so
//   that taking the mark back leaves each where it was attached, never lost nor doubled.

/** One instalment of a purchase: its number, its day, and the lines that paid it. */
export type PurchaseInstalment = {
  readonly number: number;
  readonly day: string;
  readonly amountMinor: number;
  readonly lineIds: ReadonlyArray<string>;
};

/** A purchase paid in instalments, as its marked plan stands today. */
export type Purchase = {
  /** Its first payment's expense, which holds the user's mark. */
  readonly id: string;
  readonly merchantId: string;
  readonly merchant: string;
  readonly look: Look;
  readonly currency: string;
  /** How many instalments pay it; null when the user does not know. */
  readonly count: number | null;
  readonly paid: number;
  readonly totalMinor: number;
  readonly firstOn: string;
  readonly lastOn: string;
  /** The next instalment's day; null once the last is paid. */
  readonly nextOn: string | null;
  /** The last instalment's day; null when the count is unknown. */
  readonly endsOn: string | null;
  /** Oldest first. */
  readonly instalments: ReadonlyArray<PurchaseInstalment>;
};

/** What a line says of the purchase it is an instalment of: "Instalment 2 of 3 · NordTech". */
export type LinePurchase = {
  readonly merchantId: string;
  readonly merchant: string;
  /** Which instalment the line pays. */
  readonly number: number;
  readonly count: number | null;
  readonly paid: number;
  /** What its instalments paid so far. */
  readonly total: Money;
  readonly firstOn: string;
  readonly lastOn: string;
  readonly nextOn: string | null;
  readonly endsOn: string | null;
};

/**
 * The purchases among what recurs: the plans the user marked, each instalment numbered (from the
 * newest's number when its labels number it past what was read: an import that starts late).
 */
export function purchasesOf(recurring: Recurring): ReadonlyArray<Purchase> {
  return recurring.instalments.flatMap((plan): ReadonlyArray<Purchase> => {
    const first = plan.charges[0];

    if (!plan.confirmed || first === undefined) {
      return [];
    }

    const skipped = plan.paid - plan.charges.length;

    return [
      {
        id: first.id,
        merchantId: plan.merchantId,
        merchant: plan.merchant,
        look: plan.look,
        currency: plan.currency,
        count: plan.count,
        paid: plan.paid,
        totalMinor: plan.totalMinor,
        firstOn: plan.firstOn,
        lastOn: plan.lastOn,
        nextOn: plan.nextOn,
        endsOn: plan.endsOn,
        instalments: plan.charges.map((charge, index) => ({
          number: skipped + index + 1,
          day: charge.day,
          amountMinor: charge.amountMinor,
          lineIds: charge.lineIds ?? [],
        })),
      },
    ];
  });
}

/** The purchase `lineId` pays an instalment of, and which; undefined for none. */
export function purchaseOfLine(
  purchases: ReadonlyArray<Purchase>,
  lineId: string,
): { readonly purchase: Purchase; readonly line: LinePurchase } | undefined {
  for (const purchase of purchases) {
    const instalment = purchase.instalments.find((each) => each.lineIds.includes(lineId));

    if (instalment !== undefined) {
      return {
        purchase,
        line: {
          merchantId: purchase.merchantId,
          merchant: purchase.merchant,
          number: instalment.number,
          count: purchase.count,
          paid: purchase.paid,
          total: { minor: purchase.totalMinor, currency: purchase.currency },
          firstOn: purchase.firstOn,
          lastOn: purchase.lastOn,
          nextOn: purchase.nextOn,
          endsOn: purchase.endsOn,
        },
      };
    }
  }

  return undefined;
}

/** The line that holds a purchase's note: its first instalment's. */
export const noteLineOf = (purchase: Purchase): string | undefined =>
  purchase.instalments[0]?.lineIds[0];

/**
 * The user's purchases as of today that the lines `lineIds` may pay instalments of: none read, nor
 * any detection run, when none of them pays an expense of a marked series' merchant and currency
 * (`marksAPlanFor`), as for most lists of lines. A purchase ended is still read: its lines still say
 * which instalment each paid.
 */
export const userPurchases = (owner: string, lineIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const store = yield* Subscriptions;
    const asOf = yield* today;

    if (!(yield* store.marksAPlanFor(owner, chargeRange(asOf), lineIds))) {
      return [];
    }

    return purchasesOf(yield* detectedAsOf(owner, asOf));
  });

/**
 * A page of lines with what each instalment says of its purchase (#576): which one it is, and the
 * purchase's note in place of its own.
 */
export const withPurchases = (owner: string, page: LinePage) =>
  Effect.gen(function* () {
    const purchases = yield* userPurchases(
      owner,
      page.lines.map((row) => row.id),
    );

    const found = page.lines.flatMap((row) => {
      const of = purchaseOfLine(purchases, row.id);

      return of === undefined ? [] : [{ row: row.id, ...of }];
    });

    if (found.length === 0) {
      return page;
    }

    const store = yield* Subscriptions;
    const noteLines = found.flatMap(({ purchase }) => noteLineOf(purchase) ?? []);
    const { notes } = yield* store.purchaseFacts(owner, [...new Set(noteLines)]);
    const byRow = new Map(found.map((each) => [each.row, each]));

    const lines = page.lines.map((row) => {
      const of = byRow.get(row.id);

      if (of === undefined) {
        return row;
      }

      return {
        ...row,
        purchase: of.line,
        note: notes.get(noteLineOf(of.purchase) ?? "") ?? null,
      };
    });

    const read: LinePage = { ...page, lines };

    return read;
  });

/**
 * A line's detail with its purchase (#576), when it pays an instalment of one: the purchase's note
 * and the receipts of all its lines in place of its own.
 */
export const withLinePurchase = (owner: string, detail: LineDetail) =>
  Effect.gen(function* () {
    const of = purchaseOfLine(yield* userPurchases(owner, [detail.id]), detail.id);

    if (of === undefined) {
      return detail;
    }

    const store = yield* Subscriptions;
    const lineIds = of.purchase.instalments.flatMap((each) => each.lineIds);
    const { notes, receipts } = yield* store.purchaseFacts(owner, lineIds);

    const read: LineDetail = {
      ...detail,
      purchase: of.line,
      note: notes.get(noteLineOf(of.purchase) ?? "") ?? null,
      receipts,
    };

    return read;
  });

/**
 * Writes the user's own words on a line (`noteLine`), or, on an instalment of a purchase (#576),
 * on the purchase: its first line's note, which all its lines show. What it wrote, what it
 * replaced, and the purchase's merchant when it went there.
 */
export const notePurchaseOrLine = (owner: string, lineId: string, typed: string) =>
  Effect.gen(function* () {
    const of = purchaseOfLine(yield* userPurchases(owner, [lineId]), lineId);
    const target = of === undefined ? lineId : (noteLineOf(of.purchase) ?? lineId);
    const written = yield* noteLine(owner, target, typed);

    return { ...written, purchase: of?.line ?? null };
  });
