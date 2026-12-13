import { Effect, Layer } from "effect";
import { describe, expect, test } from "vite-plus/test";

import type { Receipt } from "../attachments/attachments";
import type { LineDetail, LineRow } from "../lines";
import { Today } from "../today";
import { meetsAMarkedSeries } from "./charges";
import { instalmentNumberOf } from "./instalments";
import type { InstalmentCharge, InstalmentMark } from "./instalments";
import { purchaseOfLine, purchasesOf, withLinePurchase, withPurchases } from "./purchases";
import { recurringOf } from "./instalments";
import { Subscriptions } from "./subscriptions";

// A purchase paid in instalments (#576): the plan the user marked, its instalments numbered by
// their lines, its note its first line's and its receipts all its lines'. The issue's invented
// series: 41.30 to NordTech on the 15th, March to May 2026. Every name and amount is invented.

const OWNER = "ada";

/** An instalment of 41.30 to NordTech, paid by `line-<month>`; the first holds the user's mark. */
function nordtech(month: string, label = "CARTE NORDTECH.COM", mark: InstalmentMark | null = null) {
  const numbered = instalmentNumberOf(label);

  const charge: InstalmentCharge = {
    id: `entry-${month}`,
    merchantId: "nordtech",
    merchant: "NordTech",
    look: { color: null, logo: null },
    day: `${month}-15`,
    amountMinor: 4130,
    currency: "EUR",
    lineIds: [`line-${month}`],
    instalment:
      numbered === null && mark === null
        ? undefined
        : { numbered, viaCredit: false, marked: mark, refused: false },
  };

  return charge;
}

const SERIES = [
  nordtech("2026-03", "CARTE NORDTECH.COM", "unknown"),
  nordtech("2026-04"),
  nordtech("2026-05"),
];

describe("purchasesOf", () => {
  test("makes each marked plan a purchase, its instalments numbered by their lines", () => {
    const [purchase] = purchasesOf(recurringOf(SERIES, "2026-06-10"));

    expect(purchase).toMatchObject({
      id: "entry-2026-03",
      merchant: "NordTech",
      count: null,
      paid: 3,
      totalMinor: 12_390,
      instalments: [
        { number: 1, lineIds: ["line-2026-03"] },
        { number: 2, lineIds: ["line-2026-04"] },
        { number: 3, lineIds: ["line-2026-05"] },
      ],
    });
  });

  test("leaves out a plan only proposed", () => {
    const numbered = ["2026-03", "2026-04"].map((month, index) =>
      nordtech(month, `NORDTECH ${index + 1}/3`),
    );

    expect(recurringOf(numbered, "2026-04-20").instalments).toHaveLength(1);
    expect(purchasesOf(recurringOf(numbered, "2026-04-20"))).toEqual([]);
  });

  test("numbers from the newest label's number when the import starts late", () => {
    const late = [nordtech("2026-03", "NORDTECH 3/4", 4), nordtech("2026-04", "NORDTECH 4/4")];

    const [purchase] = purchasesOf(recurringOf(late, "2026-04-20"));

    expect(purchase?.instalments.map((each) => each.number)).toEqual([3, 4]);
  });
});

describe("purchaseOfLine", () => {
  test("says which instalment a line pays, of how many, and the total so far", () => {
    const purchases = purchasesOf(recurringOf(SERIES, "2026-06-10"));

    expect(purchaseOfLine(purchases, "line-2026-04")?.line).toEqual({
      merchantId: "nordtech",
      merchant: "NordTech",
      number: 2,
      count: null,
      paid: 3,
      total: { minor: 12_390, currency: "EUR" },
      firstOn: "2026-03-15",
      lastOn: "2026-05-15",
      nextOn: "2026-06-15",
      endsOn: null,
    });
    expect(purchaseOfLine(purchases, "line-elsewhere")).toBeUndefined();
  });
});

const receipt = (lineId: string, id: string): Receipt => ({
  id,
  lineId,
  fileName: `${id}.pdf`,
  mediaType: "application/pdf",
  size: 1000,
  createdAt: "2026-06-01T10:00:00.000Z",
});

/** The invoice on April's line, a ticket on May's, and the purchase's note on March's. */
const KEPT = {
  notes: new Map([
    ["line-2026-03", "27-inch monitor"],
    ["line-2026-05", "May's own words"],
  ]),
  receipts: [receipt("line-2026-04", "invoice"), receipt("line-2026-05", "ticket")],
};

/** The lines that pay the series' expenses: those `marksAPlanFor` finds of a marked series. */
const SERIES_LINES = new Set(SERIES.flatMap((each) => each.lineIds ?? []));

/** How many times the charges were read, by the last layer made: each read is a detection. */
let reads = 0;

function layerOf(marked: boolean) {
  reads = 0;

  return Layer.mergeAll(
    Layer.mock(Subscriptions, {
      charges: () =>
        Effect.sync(() => {
          reads += 1;

          return SERIES;
        }),
      marksAPlanFor: (_owner, _range, lineIds) =>
        Effect.succeed(marked && lineIds.some((id) => SERIES_LINES.has(id))),
      purchaseFacts: (_owner, lineIds) =>
        Effect.succeed({
          notes: new Map([...KEPT.notes].filter(([id]) => lineIds.includes(id))),
          receipts: KEPT.receipts.filter((each) => lineIds.includes(each.lineId)),
        }),
    }),
    Layer.succeed(Today, { day: Effect.succeed("2026-06-10") }),
  );
}

function run<A, E>(
  effect: Effect.Effect<A, E, Layer.Success<ReturnType<typeof layerOf>>>,
  marked = true,
) {
  return Effect.runPromise(effect.pipe(Effect.provide(layerOf(marked))));
}

/** A line of the list, as the store gives it before its purchase is read. */
function row(id: string, note: string | null): LineRow {
  return {
    id,
    bookedOn: "2026-05-15",
    valueOn: null,
    label: "CARTE NORDTECH.COM",
    memo: null,
    counterpartyName: null,
    amount: { minor: -4130, currency: "EUR" },
    account: { id: "everyday", name: "Everyday account", institution: null },
    toReview: false,
    category: null,
    merchant: null,
    restOf: null,
    bank: null,
    fromBalance: false,
    valueChange: false,
    subjects: [],
    payback: null,
    maybeRefund: false,
    note,
  };
}

describe("withPurchases", () => {
  test("each instalment says its purchase and shows the purchase's note; others stay", async () => {
    const page = await run(
      withPurchases(OWNER, {
        lines: [row("line-2026-05", "May's own words"), row("line-other", "other")],
        next: null,
        total: 2,
      }),
    );

    expect(page.lines[0]).toMatchObject({
      purchase: { merchant: "NordTech", number: 3, count: null },
      note: "27-inch monitor",
    });
    expect(page.lines[1]).toEqual(row("line-other", "other"));
  });

  test("reads no plan when the user marked none", async () => {
    const page = { lines: [row("line-2026-05", null)], next: null, total: 1 };

    expect(await run(withPurchases(OWNER, page), false)).toEqual(page);
    expect(reads).toBe(0);
  });

  test("runs no detection for a page with no line of a marked series' merchant", async () => {
    const page = { lines: [row("line-other", "other")], next: null, total: 1 };

    expect(await run(withPurchases(OWNER, page))).toEqual(page);
    expect(reads).toBe(0);
  });
});

describe("meetsAMarkedSeries", () => {
  const marked = [SERIES[0] ?? nordtech("2026-03")];

  test("a charge of the merchant and currency of a marked series meets it", () => {
    expect(meetsAMarkedSeries(marked, [nordtech("2026-05")])).toBe(true);
  });

  test("one of another merchant, or of another currency, does not", () => {
    const other = { ...nordtech("2026-05"), merchantId: "bigshop" };
    const dollars = { ...nordtech("2026-05"), currency: "USD" };

    expect(meetsAMarkedSeries(marked, [other, dollars])).toBe(false);
    expect(meetsAMarkedSeries([], [nordtech("2026-05")])).toBe(false);
  });
});

describe("withLinePurchase", () => {
  test("an instalment shows the purchase's note and the receipts of all its lines", async () => {
    const detail: LineDetail = {
      ...row("line-2026-04", null),
      originalAmount: null,
      counterpartyIban: null,
      expiresOn: null,
      receipts: [receipt("line-2026-04", "invoice")],
      source: "import",
      duplicateOf: null,
      import: null,
    };

    const read = await run(withLinePurchase(OWNER, detail));

    expect(read.purchase).toMatchObject({ number: 2, paid: 3, total: { minor: 12_390 } });
    expect(read.note).toBe("27-inch monitor");
    expect(read.receipts.map((each) => each.id)).toEqual(["invoice", "ticket"]);
  });
});
