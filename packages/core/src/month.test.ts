import { Effect, Layer } from "effect";
import { describe, expect, test } from "vite-plus/test";

import type { AccountRecord } from "./account-store";
import type { AccountKind } from "./account-values";
import type { CategoryRecord } from "./category-store";
import { memoryCategory } from "./category-store-memory";
import { Expenses } from "./expenses/expenses";
import type { LineStore } from "./line-store";
import { memoryLineStore } from "./line-store-memory";
import type { MemoryLineRows } from "./line-store-memory";
import type { Look } from "./look";
import { merchantKey } from "./merchants/labels";
import { Merchants } from "./merchants/merchants";
import {
  MonthFacts,
  monthFlags,
  monthImportState,
  monthMovements,
  monthReview,
  monthSpending,
  monthSubjectSpending,
  monthSummary,
  spendingDays,
} from "./month";
import type {
  BenefitLine,
  MonthAccount,
  MonthLoanCapital,
  Money,
  MonthMerchant,
  MonthPart,
  MonthPayback,
  MonthScope,
  MonthSubject,
  MonthTransfer,
  MonthValueLine,
  StatementReach,
} from "./month";
import type { PaidBackSubject } from "./subjects/payback-share";
import type { Charge } from "./subscriptions/detection";
import { Today } from "./today";
import { Transfers } from "./transfers/transfers";

// The month read (#32): every figure computed from made-up rows, as `MonthFacts` would read them.
// Today is 2026-11-24; most tests read October, a month gone by.

const TODAY = "2026-11-24";

type Draft = {
  accounts: Array<MonthAccount>;
  categories: Array<CategoryRecord>;
  parts: Array<MonthPart>;
  transfers: Array<MonthTransfer>;
  merchants: Array<MonthMerchant>;
  aliases: Array<{ readonly alias: string; readonly merchantId: string }>;
  firstDay: string | null;
  benefitLines: Array<BenefitLine>;
  reach: Array<StatementReach>;
  subjects: Array<MonthSubject>;
  entrySubjects: Array<{ readonly entryId: string; readonly subjectId: string }>;
  charges: Array<Charge>;
  paidBack: Array<PaidBackSubject>;
  paybacks: Array<MonthPayback>;
  maybeRefunds: Array<string>;
  valueLines: Array<MonthValueLine>;
  loanCapital?: Array<MonthLoanCapital>;
};

let made = 0;

const nextId = (prefix: string) => {
  made += 1;

  return `${prefix}-${made}`;
};

function draft(): Draft {
  return {
    accounts: [],
    categories: [],
    parts: [],
    transfers: [],
    merchants: [],
    aliases: [],
    firstDay: "2025-01-05",
    benefitLines: [],
    reach: [],
    subjects: [],
    entrySubjects: [],
    charges: [],
    paidBack: [],
    paybacks: [],
    maybeRefunds: [],
    valueLines: [],
  };
}

function account(
  rows: Draft,
  name: string,
  kind: AccountKind,
  change: Partial<MonthAccount> = {},
): MonthAccount {
  const opened: MonthAccount = {
    id: nextId("account"),
    name,
    institution: null,
    kind,
    currency: "EUR",
    mode: "lines",
    openingBalanceMinor: 0,
    openedOn: null,
    closedOn: null,
    creditOrder: "oldest_first",
    ...change,
  };

  rows.accounts.push(opened);

  return opened;
}

function category(
  rows: Draft,
  kind: "expense" | "income",
  name: string,
  change: Partial<CategoryRecord> = {},
) {
  const created = memoryCategory(kind, name, { position: rows.categories.length, ...change });

  rows.categories.push(created);

  return created;
}

function merchant(
  rows: Draft,
  name: string,
  label: string,
  intermediary = false,
  look: Look = { color: null, logo: null },
) {
  const known: MonthMerchant = { id: nextId("merchant"), name, intermediary, look };

  rows.merchants.push(known);
  rows.aliases.push({ alias: merchantKey(label, null) ?? label, merchantId: known.id });

  return known;
}

type EntryDraft = {
  readonly kind?: "expense" | "income";
  readonly category: CategoryRecord;
  readonly account: MonthAccount;
  readonly day: string;
  readonly minor: number;
  readonly label?: string;
  readonly merchantId?: string;
  /** Refunds of it, on the same account. */
  readonly refunds?: ReadonlyArray<number>;
};

/** An entry made by `entry`, and its payment's line. */
type MadeEntry = { readonly entryId: string; readonly lineId: string };

/** An entry of one payment line, and its refunds; the entry and the payment's line. */
function entry(rows: Draft, written: EntryDraft): MadeEntry {
  const entryId = nextId("entry");

  const part = (role: "payment" | "refund", amountMinor: number): MonthPart => ({
    entryId,
    kind: written.kind ?? "expense",
    happenedOn: written.day,
    categoryId: written.category.id,
    entryMerchantId: written.merchantId ?? null,
    role,
    amountMinor,
    lineId: nextId("line"),
    label: written.label ?? "CARD PAYMENT",
    counterpartyName: null,
    accountId: written.account.id,
  });

  const payment = part("payment", written.minor);

  rows.parts.push(payment);

  for (const refund of written.refunds ?? []) {
    rows.parts.push(part("refund", refund));
  }

  return { entryId, lineId: payment.lineId };
}

function transfer(
  rows: Draft,
  from: MonthAccount,
  to: MonthAccount,
  minor: number,
  outBookedOn: string,
  inBookedOn = outBookedOn,
) {
  rows.transfers.push({
    outAccountId: from.id,
    outBookedOn,
    outMinor: -minor,
    inAccountId: to.id,
    inBookedOn,
    inMinor: minor,
  });
}

function run<A, E>(
  effect: Effect.Effect<A, E, MonthFacts | LineStore | Transfers | Expenses | Merchants>,
  rows: Draft,
  day = TODAY,
  asked: Array<MonthScope> = [],
  lines: MemoryLineRows = {},
) {
  return Effect.runPromise(
    Effect.provide(
      effect,
      Layer.mergeAll(
        Layer.succeed(MonthFacts, {
          read: (_owner, scope) =>
            Effect.sync(() => {
              asked.push(scope);

              return rows;
            }),
        }),
        Layer.succeed(Today, { day: Effect.succeed(day) }),
        memoryLineStore(new Map([["ada", lines]])),
        // The review queue's proposals: no transfer waits, nothing comes back, no merchant known.
        Layer.mock(Transfers, {}),
        Layer.mock(Expenses, {}),
        Layer.mock(Merchants, {
          ofLine: () => Effect.succeed({ merchant: null, intermediary: null, asks: false }),
        }),
      ),
    ),
  );
}

/** A user with a current account, a savings account, salary and groceries. */
function household() {
  const rows = draft();
  const current = account(rows, "Current account", "current");
  const savings = account(rows, "Savings book", "savings");
  const salary = category(rows, "income", "Salary");
  const groceries = category(rows, "expense", "Groceries");

  return { rows, current, savings, salary, groceries };
}

describe("monthSummary", () => {
  test("received, spent, set aside and left, each at its net", async () => {
    const { rows, current, savings, salary, groceries } = household();

    entry(rows, {
      kind: "income",
      category: salary,
      account: current,
      day: "2026-10-01",
      minor: 250_000,
    });

    // A refund lowers what was spent.
    entry(rows, {
      category: groceries,
      account: current,
      day: "2026-10-04",
      minor: 5000,
      refunds: [2000],
    });

    transfer(rows, current, savings, 50_000, "2026-10-05");
    transfer(rows, savings, current, 20_000, "2026-10-20");

    const summary = await run(monthSummary("ada", "2026-10", "EUR"), rows);

    expect(summary.received).toEqual({ minor: 250_000, currency: "EUR" });
    expect(summary.receivedFrom).toEqual([
      { categoryId: salary.id, name: "Salary", amount: { minor: 250_000, currency: "EUR" } },
    ]);
    expect(summary.spent).toEqual({ minor: 3000, currency: "EUR" });
    expect(summary.setAside).toEqual({ minor: 30_000, currency: "EUR" });
    expect(summary.left).toEqual({ minor: 217_000, currency: "EUR" });
    expect(summary.elsewhere).toEqual([]);
  });

  test("a line that may be a refund, not answered, is no income: it waits apart", async () => {
    const { rows, current, salary, groceries } = household();
    const other = category(rows, "income", "Other");

    entry(rows, {
      kind: "income",
      category: salary,
      account: current,
      day: "2026-10-01",
      minor: 250_000,
    });

    entry(rows, {
      category: groceries,
      account: current,
      day: "2026-10-03",
      minor: 9000,
      label: "CARD PIXELPLAY STORE",
    });

    // PIXELPLAY sends 30.00 back: maybe a refund of the purchase, which still costs it all.
    rows.maybeRefunds.push(
      entry(rows, {
        kind: "income",
        category: other,
        account: current,
        day: "2026-10-04",
        minor: 3000,
        label: "CARD PIXELPLAY STORE",
      }).lineId,
    );

    const summary = await run(monthSummary("ada", "2026-10", "EUR"), rows);

    expect(summary.received).toEqual({ minor: 250_000, currency: "EUR" });
    expect(summary.receivedFrom.map((row) => row.name)).toEqual(["Salary"]);
    expect(summary.maybeRefunds).toEqual({ count: 1, amount: { minor: 3000, currency: "EUR" } });
    expect(summary.spent).toEqual({ minor: 9000, currency: "EUR" });
    expect(summary.left).toEqual({ minor: 241_000, currency: "EUR" });

    const { movements } = await run(monthMovements("ada", "2026-10", "EUR"), rows);

    expect(movements.map((each) => [each.kind, each.amount.minor, each.note])).toEqual([
      ["income", 250_000, "Salary"],
      ["maybe-refund", 3000, null],
    ]);
  });

  test("a month that takes more back from savings than it puts in sets aside less than nothing", async () => {
    const { rows, current, savings } = household();

    transfer(rows, current, savings, 10_000, "2026-10-05");
    transfer(rows, savings, current, 40_000, "2026-10-25");

    const summary = await run(monthSummary("ada", "2026-10", "EUR"), rows);

    expect(summary.setAside.minor).toBe(-30_000);
    expect(summary.left.minor).toBe(30_000);
  });

  test("a transfer between two savings or investment accounts sets nothing aside", async () => {
    const { rows, savings } = household();
    const broker = account(rows, "Broker", "investment");

    transfer(rows, savings, broker, 100_000, "2026-10-10");

    expect((await run(monthSummary("ada", "2026-10", "EUR"), rows)).setAside.minor).toBe(0);
  });

  test("a transfer counts by the day of its side on the savings account", async () => {
    const { rows, current, savings } = household();

    // Out in October, in on the savings account at the next fortnight, in November.
    transfer(rows, current, savings, 10_000, "2026-10-30", "2026-11-01");
    // Out in September, in on the savings account in October.
    transfer(rows, current, savings, 7000, "2026-09-29", "2026-10-01");

    expect((await run(monthSummary("ada", "2026-10", "EUR"), rows)).setAside.minor).toBe(7000);
  });

  test("a works council's funding does not lower what was spent, nor is it set aside", async () => {
    const { rows, current, groceries } = household();
    const council = account(rows, "Works council", "benefit");

    entry(rows, { category: groceries, account: current, day: "2026-10-04", minor: 8000 });
    // The council's refund: a transfer that funds the expense, which keeps its cost.
    transfer(rows, council, current, 3000, "2026-10-12");

    const summary = await run(monthSummary("ada", "2026-10", "EUR"), rows);

    expect(summary.spent.minor).toBe(8000);
    expect(summary.setAside.minor).toBe(0);
  });

  test("other currencies are given apart, never converted", async () => {
    const { rows, current, salary, groceries } = household();
    const dollars = account(rows, "Travel card", "current", { currency: "USD" });

    entry(rows, {
      kind: "income",
      category: salary,
      account: current,
      day: "2026-10-01",
      minor: 100_000,
    });

    entry(rows, { category: groceries, account: current, day: "2026-10-04", minor: 4000 });
    entry(rows, { category: groceries, account: dollars, day: "2026-10-06", minor: 2500 });

    const summary = await run(monthSummary("ada", "2026-10", "EUR"), rows);

    expect(summary.spent).toEqual({ minor: 4000, currency: "EUR" });
    expect(summary.left).toEqual({ minor: 96_000, currency: "EUR" });
    expect(summary.elsewhere).toEqual([
      {
        currency: "USD",
        received: { minor: 0, currency: "USD" },
        maybeRefunds: { minor: 0, currency: "USD" },
        spent: { minor: 2500, currency: "USD" },
        setAside: { minor: 0, currency: "USD" },
        left: { minor: -2500, currency: "USD" },
      },
    ]);
  });

  test("spent against the average of the months counted and the month before", async () => {
    const { rows, current, groceries } = household();

    for (const month of ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"]) {
      entry(rows, { category: groceries, account: current, day: `${month}-10`, minor: 6000 });
    }

    entry(rows, { category: groceries, account: current, day: "2026-09-20", minor: 3000 });
    entry(rows, { category: groceries, account: current, day: "2026-10-02", minor: 1000 });

    const asked: Array<MonthScope> = [];
    const summary = await run(monthSummary("ada", "2026-10", "EUR"), rows, TODAY, asked);

    expect(summary.monthsAveraged).toBe(6);
    expect(summary.averageSpent).toEqual({ minor: 6500, currency: "EUR" });
    expect(summary.previousSpent).toEqual({ minor: 9000, currency: "EUR" });
    expect(asked).toEqual([
      {
        entries: { from: "2026-04-01", to: "2026-10-31" },
        transfers: { from: "2026-10-01", to: "2026-10-31" },
        maybeRefunds: { from: "2026-10-01", to: "2026-10-31" },
        benefitTo: TODAY,
        statementsTo: TODAY,
        charges: null,
      },
    ]);
  });

  test("a past month is held against whole months", async () => {
    const { rows, current, groceries } = household();

    entry(rows, { category: groceries, account: current, day: "2026-09-28", minor: 3000 });

    const summary = await run(monthSummary("ada", "2026-10", "EUR"), rows);

    expect(summary.partial).toBeNull();
    expect(summary.previousSpent?.minor).toBe(3000);
  });

  test("overview of the current month on its 7th: the same number of days of the average month and of the previous month", async () => {
    const { rows, current, groceries } = household();

    for (const month of ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]) {
      entry(rows, { category: groceries, account: current, day: `${month}-05`, minor: 6000 });
      entry(rows, { category: groceries, account: current, day: `${month}-07`, minor: 600 });
      entry(rows, { category: groceries, account: current, day: `${month}-08`, minor: 30_000 });
    }

    entry(rows, { category: groceries, account: current, day: "2026-12-03", minor: 1000 });

    const summary = await run(monthSummary("ada", "2026-12", "EUR"), rows, "2026-12-07");

    expect(summary.spent.minor).toBe(1000);
    expect(summary.partial).toEqual({ day: 7, days: 31 });
    expect(summary.monthsAveraged).toBe(6);
    expect(summary.averageSpent).toEqual({ minor: 6600, currency: "EUR" });
    expect(summary.previousSpent).toEqual({ minor: 6600, currency: "EUR" });
  });

  test("on the 31st, a month of 30 days counts whole", async () => {
    const { rows, current, groceries } = household();

    entry(rows, { category: groceries, account: current, day: "2026-09-30", minor: 4000 });
    entry(rows, { category: groceries, account: current, day: "2026-10-02", minor: 1000 });

    const summary = await run(monthSummary("ada", "2026-10", "EUR"), rows, "2026-10-31");

    expect(summary.partial).toEqual({ day: 31, days: 31 });
    expect(summary.previousSpent?.minor).toBe(4000);
  });

  test("a new user's average counts only the months since their first entry", async () => {
    const { rows, current, groceries } = household();

    rows.firstDay = "2026-08-14";
    entry(rows, { category: groceries, account: current, day: "2026-08-14", minor: 3000 });
    entry(rows, { category: groceries, account: current, day: "2026-09-14", minor: 5000 });

    const summary = await run(monthSummary("ada", "2026-10", "EUR"), rows);

    expect(summary.monthsAveraged).toBe(2);
    expect(summary.averageSpent?.minor).toBe(4000);

    const newcomer = await run(monthSummary("ada", "2026-10", "EUR"), {
      ...rows,
      parts: [],
      firstDay: "2026-10-03",
    });

    expect(newcomer.monthsAveraged).toBe(0);
    expect(newcomer.averageSpent).toBeNull();
    expect(newcomer.previousSpent).toBeNull();
  });

  // Issue #508, decision 4: an employer's credit to a meal card is restricted money, said apart.
  test("a credit on a benefit account is restricted, apart from received and left", async () => {
    const { rows, current, salary } = household();
    const meals = account(rows, "Meal card", "benefit");

    entry(rows, {
      kind: "income",
      category: salary,
      account: current,
      day: "2026-10-01",
      minor: 100_000,
    });

    entry(rows, {
      kind: "income",
      category: salary,
      account: meals,
      day: "2026-10-02",
      minor: 22_000,
    });

    const summary = await run(monthSummary("ada", "2026-10", "EUR"), rows);

    expect(summary.received.minor).toBe(100_000);
    expect(summary.receivedFrom.map((from) => from.amount.minor)).toEqual([100_000]);
    expect(summary.left.minor).toBe(100_000);
    expect(summary.restrictedIn).toEqual([
      { accountId: meals.id, account: "Meal card", amount: { minor: 22_000, currency: "EUR" } },
    ]);

    const { movements } = await run(monthMovements("ada", "2026-10", "EUR"), rows);

    expect(movements.map((each) => [each.kind, each.to, each.amount.minor])).toEqual([
      ["income", "Current account", 100_000],
      ["restricted", "Meal card", 22_000],
    ]);
  });

  // Issue #508, the maintainer's decision (2026-12-08): what a benefit card pays leaves spent as its
  // credit left received, said apart; left counts only free money.
  test("spending paid with a benefit card is said apart, out of spent and left", async () => {
    const { rows, current, salary, groceries } = household();
    const meals = account(rows, "MealCard", "benefit");
    const restaurants = category(rows, "expense", "Restaurants");

    entry(rows, {
      kind: "income",
      category: salary,
      account: current,
      day: "2026-10-01",
      minor: 100_000,
    });
    entry(rows, {
      kind: "income",
      category: salary,
      account: meals,
      day: "2026-10-02",
      minor: 22_000,
    });
    entry(rows, { category: restaurants, account: meals, day: "2026-10-05", minor: 20_000 });
    entry(rows, { category: groceries, account: current, day: "2026-10-06", minor: 5000 });

    const summary = await run(monthSummary("ada", "2026-10", "EUR"), rows);

    expect(summary.received.minor).toBe(100_000);
    expect(summary.spent.minor).toBe(5000);
    expect(summary.left.minor).toBe(95_000);
    expect(summary.paidWith).toEqual([
      { accountId: meals.id, account: "MealCard", amount: { minor: 20_000, currency: "EUR" } },
    ]);

    // The restaurant category still shows what the card paid.
    const read = await run(monthSpending("ada", "2026-10", "EUR", "category"), rows);
    const shown = read.by === "category" ? read.rows : [];

    expect(shown.map((row) => [row.name, row.spent.minor])).toEqual([
      ["Restaurants", 20_000],
      ["Groceries", 5000],
    ]);
  });

  test("spent is held against months spent from free money too", async () => {
    const { rows, current, groceries } = household();
    const meals = account(rows, "MealCard", "benefit");

    entry(rows, { category: groceries, account: current, day: "2026-09-04", minor: 9000 });
    entry(rows, { category: groceries, account: meals, day: "2026-09-05", minor: 4000 });
    entry(rows, { category: groceries, account: current, day: "2026-10-04", minor: 3000 });

    const summary = await run(monthSummary("ada", "2026-10", "EUR"), rows);

    expect(summary.previousSpent).toEqual({ minor: 9000, currency: "EUR" });
  });

  // Issue #508, review: a credit on a benefit account in another currency is not lost.
  test("a restricted credit in another currency is said apart in its own currency", async () => {
    const { rows, salary } = household();
    const meals = account(rows, "Meal card", "benefit");
    const abroad = account(rows, "Lunch pass", "benefit", { currency: "CHF" });

    entry(rows, {
      kind: "income",
      category: salary,
      account: meals,
      day: "2026-10-02",
      minor: 22_000,
    });
    entry(rows, {
      kind: "income",
      category: salary,
      account: abroad,
      day: "2026-10-03",
      minor: 9000,
    });

    const summary = await run(monthSummary("ada", "2026-10", "EUR"), rows);

    expect(summary.restrictedIn).toEqual([
      { accountId: meals.id, account: "Meal card", amount: { minor: 22_000, currency: "EUR" } },
      { accountId: abroad.id, account: "Lunch pass", amount: { minor: 9000, currency: "CHF" } },
    ]);
    expect(summary.elsewhere).toEqual([]);
  });

  test("a maybe refund on a benefit card is neither received nor restricted", async () => {
    const { rows, current, salary, groceries } = household();
    const meals = account(rows, "Meal card", "benefit");

    entry(rows, {
      kind: "income",
      category: salary,
      account: current,
      day: "2026-10-01",
      minor: 100_000,
    });
    entry(rows, {
      category: groceries,
      account: meals,
      day: "2026-10-03",
      minor: 3000,
      label: "CARD BISTRO EXEMPLE",
    });

    const back = entry(rows, {
      kind: "income",
      category: salary,
      account: meals,
      day: "2026-10-04",
      minor: 3000,
      label: "CARD BISTRO EXEMPLE",
    }).lineId;

    rows.maybeRefunds.push(back);

    const summary = await run(monthSummary("ada", "2026-10", "EUR"), rows);

    expect(summary.received.minor).toBe(100_000);
    expect(summary.maybeRefunds.amount.minor).toBe(3000);
    expect(summary.restrictedIn).toEqual([]);
  });

  test("a month to come is refused", async () => {
    const error = await run(Effect.flip(monthSummary("ada", "2026-12", "EUR")), draft());

    expect(error._tag).toBe("FutureMonthRefused");
  });
});

describe("monthSpending", () => {
  test("by category: top-level rows with their children, benchmarks, drifts, average and month before", async () => {
    const { rows, current, groceries } = household();
    const bakery = category(rows, "expense", "Bakery", { parentId: groceries.id });

    const leisure = category(rows, "expense", "Leisure", {
      benchmark: { mode: "fixed", minor: 5000 },
    });

    entry(rows, { category: groceries, account: current, day: "2026-09-10", minor: 12_000 });
    entry(rows, { category: groceries, account: current, day: "2026-10-10", minor: 10_000 });
    entry(rows, { category: bakery, account: current, day: "2026-10-11", minor: 3000 });
    entry(rows, { category: leisure, account: current, day: "2026-10-12", minor: 30_000 });

    const read = await run(monthSpending("ada", "2026-10", "EUR", "category"), rows);
    const [first, second] = read.by === "category" ? read.rows : [];

    expect(read.monthsAveraged).toBe(6);
    expect(first?.name).toBe("Leisure");
    expect(first?.drifts).toBe(true);
    expect(first?.benchmark).toEqual({ mode: "fixed", amount: { minor: 5000, currency: "EUR" } });
    expect(second?.name).toBe("Groceries");
    expect(second?.spent.minor).toBe(13_000);
    expect(second?.previous?.minor).toBe(12_000);
    expect(second?.average?.minor).toBe(2000);
    expect(second?.children.map((child) => [child.name, child.spent.minor])).toEqual([
      ["Bakery", 3000],
    ]);
  });

  test("by merchant: its own merchant, else its lines', an intermediary kept, none last", async () => {
    const { rows, current, groceries } = household();
    const market = merchant(rows, "Greenmarket", "GREENMARKET");
    const paypal = merchant(rows, "PayPal", "PAYPAL", true);
    const pixel = merchant(rows, "Pixelplay", "PIXELPLAY");
    const day = (date: string) => ({ category: groceries, account: current, day: date });

    // Its own merchant, behind the intermediary (#30).
    entry(rows, { ...day("2026-10-02"), minor: 1500, label: "PAYPAL", merchantId: pixel.id });
    // An intermediary of its own is no one paid: its line's merchant counts.
    entry(rows, { ...day("2026-10-03"), minor: 2000, label: "GREENMARKET", merchantId: paypal.id });
    // Only the intermediary is known.
    entry(rows, { ...day("2026-10-04"), minor: 900, label: "PAYPAL" });
    // A line no merchant's label names.
    entry(rows, { ...day("2026-10-05"), minor: 99_000, label: "UNKNOWN SHOP" });
    entry(rows, { ...day("2026-09-05"), minor: 1000, label: "GREENMARKET" });

    const read = await run(monthSpending("ada", "2026-10", "EUR", "merchant"), rows);

    expect(
      read.by === "merchant"
        ? read.rows.map((row) => [row.name, row.intermediary, row.spent.minor, row.previous?.minor])
        : [],
    ).toEqual([
      ["Greenmarket", false, 2000, 1000],
      ["Pixelplay", false, 1500, 0],
      ["PayPal", true, 900, 0],
      [null, false, 99_000, 0],
    ]);

    expect(read.rows.at(0)?.id).toBe(market.id);
  });

  test("by merchant: each row with its merchant's look, none for the row of none (#204)", async () => {
    const { rows, current, groceries } = household();
    const look: Look = { color: "teal", logo: "0123456789abcdef" };

    merchant(rows, "Greenmarket", "GREENMARKET", false, look);
    entry(rows, { category: groceries, account: current, day: "2026-10-02", minor: 1500 });
    entry(rows, {
      category: groceries,
      account: current,
      day: "2026-10-03",
      minor: 2000,
      label: "GREENMARKET",
    });

    const read = await run(monthSpending("ada", "2026-10", "EUR", "merchant"), rows);

    expect(read.by === "merchant" ? read.rows.map((row) => [row.name, row.look]) : []).toEqual([
      ["Greenmarket", look],
      [null, null],
    ]);
  });
});

/** Six whole months of groceries, €60 on the 3rd and €460 on the 20th, then €18 on December 3. */
function groceriesSoFar() {
  const { rows, current, groceries } = household();
  const market = merchant(rows, "Greenmarket", "GREENMARKET");
  const van = subject(rows, "Van");
  const bought = { category: groceries, account: current, label: "GREENMARKET" };

  rows.firstDay = "2026-06-03";

  for (const month of ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]) {
    const early = entry(rows, { ...bought, day: `${month}-03`, minor: 6000 });
    const late = entry(rows, { ...bought, day: `${month}-20`, minor: 46_000 });

    attach(rows, early.entryId, van);
    attach(rows, late.entryId, van);
  }

  const now = entry(rows, { ...bought, day: "2026-12-03", minor: 1800 });

  attach(rows, now.entryId, van);

  return { rows, groceries, market, van };
}

const heldAgainst = (row: { spent: Money; previous: Money | null; average: Money | null }) => [
  row.spent.minor,
  row.previous?.minor,
  row.average?.minor,
];

describe("the spending rows of a month under way (#499)", () => {
  test("on its 7th, a category, a merchant and a subject count only the first 7 days of the months they are compared with", async () => {
    const { rows } = groceriesSoFar();
    const day = "2026-12-07";
    const review = await run(monthReview("ada", "2026-12", "EUR"), rows, day);

    for (const read of [review.categories, review.merchants, review.subjects]) {
      expect(read.partial).toEqual({ day: 7, days: 31 });
      expect(read.rows.map(heldAgainst)).toEqual([[1800, 6000, 6000]]);
    }
  });

  test("a past month: unchanged", async () => {
    const { rows } = groceriesSoFar();
    const review = await run(monthReview("ada", "2026-11", "EUR"), rows, "2026-12-07");

    for (const read of [review.categories, review.merchants, review.subjects]) {
      expect(read.partial).toBeNull();
      // June to October whole, five months: the window of November starts in May, before the data.
      expect(read.rows.map(heldAgainst)).toEqual([[52_000, 52_000, 52_000]]);
    }
  });
});

describe("spendingDays", () => {
  test("a category day by day against the month before, nothing after today", async () => {
    const { rows, current, groceries } = household();

    entry(rows, { category: groceries, account: current, day: "2026-10-02", minor: 1000 });
    entry(rows, { category: groceries, account: current, day: "2026-11-02", minor: 400 });
    entry(rows, { category: groceries, account: current, day: "2026-11-20", minor: 600 });

    const read = await run(spendingDays("ada", "2026-11", "EUR", "category", groceries.id), rows);

    expect(read.name).toBe("Groceries");
    expect(read.days).toHaveLength(30);
    expect(read.days[0]).toEqual({ date: "2026-11-01", current: 0, previous: 0 });
    expect(read.days[1]).toEqual({ date: "2026-11-02", current: 400, previous: 1000 });
    expect(read.days[23]).toEqual({ date: "2026-11-24", current: 1000, previous: 1000 });
    expect(read.days[24]).toEqual({ date: "2026-11-25", current: null, previous: 1000 });
  });
});

describe("monthMovements", () => {
  test("incomes and transfers in, oldest first, an institution only where two accounts share a name", async () => {
    const rows = draft();
    const north = account(rows, "Current account", "current", { institution: "Northbank" });
    const south = account(rows, "Current account", "current", { institution: "Southbank" });
    const savings = account(rows, "Savings book", "savings", { institution: "Northbank" });
    const salary = category(rows, "income", "Salary");

    transfer(rows, north, savings, 30_000, "2026-10-03");

    const payroll = entry(rows, {
      kind: "income",
      category: salary,
      account: south,
      day: "2026-10-01",
      minor: 200_000,
      label: "ACME PAYROLL",
    }).lineId;

    transfer(rows, south, north, 5000, "2026-09-30", "2026-10-01");

    const { movements } = await run(monthMovements("ada", "2026-10", "EUR"), rows);

    expect(movements).toEqual([
      {
        kind: "income",
        day: "2026-10-01",
        from: "ACME PAYROLL",
        to: "Current account (Southbank)",
        note: "Salary",
        lineId: payroll,
        amount: { minor: 200_000, currency: "EUR" },
      },
      {
        kind: "transfer",
        day: "2026-10-01",
        from: "Current account (Southbank)",
        to: "Current account (Northbank)",
        note: null,
        lineId: null,
        amount: { minor: 5000, currency: "EUR" },
      },
      {
        kind: "transfer",
        day: "2026-10-03",
        from: "Current account (Northbank)",
        to: "Savings book",
        note: null,
        lineId: null,
        amount: { minor: 30_000, currency: "EUR" },
      },
    ]);
  });
});

/** How far an account's statements reach, imported to a day or never. */
function reachOf(accountId: string, importedTo: string | null, keptBySchedule = false) {
  return { accountId, importedTo, statementTo: null, keptByHand: false, keptBySchedule };
}

describe("monthImportState", () => {
  test("the open accounts kept by lines, those whose statements reach the month's end, how far the others go", async () => {
    const rows = draft();
    const current = account(rows, "Current account", "current");
    const card = account(rows, "Card", "card");
    const fresh = account(rows, "New account", "current");

    account(rows, "House", "investment", { mode: "balance" });
    account(rows, "Old account", "current", { closedOn: "2026-09-30" });
    account(rows, "Later account", "current", { openedOn: "2026-11-02" });

    rows.reach.push(
      {
        accountId: current.id,
        importedTo: "2026-11-03",
        statementTo: null,
        keptByHand: false,
        keptBySchedule: false,
      },
      {
        accountId: card.id,
        importedTo: null,
        statementTo: "2026-10-20",
        keptByHand: false,
        keptBySchedule: false,
      },
      {
        accountId: fresh.id,
        importedTo: null,
        statementTo: null,
        keptByHand: false,
        keptBySchedule: false,
      },
    );

    const state = await run(monthImportState("ada", "2026-10", "EUR"), rows);

    expect(state).toEqual({
      month: "2026-10",
      expected: "2026-10-31",
      accounts: 3,
      imported: 1,
      partial: [
        { accountId: card.id, account: "Card", reached: "2026-10-20" },
        { accountId: fresh.id, account: "New account", reached: null },
      ],
    });

    // In the month under way, statements reach today.
    rows.reach.splice(0, 1, {
      accountId: current.id,
      importedTo: TODAY,
      statementTo: null,
      keptByHand: false,
      keptBySchedule: false,
    });

    const underway = await run(monthImportState("ada", "2026-11", "EUR"), rows);

    expect(underway.expected).toBe(TODAY);
    expect(underway.partial.map((each) => each.account)).toEqual([
      "Card",
      "Later account",
      "New account",
    ]);
  });

  test("an account closed during the month is imported once its statements reach its closing", async () => {
    const rows = draft();
    const closing = account(rows, "Closed account", "current", { closedOn: "2026-10-15" });

    rows.reach.push({
      accountId: closing.id,
      importedTo: "2026-10-15",
      statementTo: null,
      keptByHand: false,
      keptBySchedule: false,
    });

    const state = await run(monthImportState("ada", "2026-10", "EUR"), rows);

    expect(state).toEqual({
      month: "2026-10",
      expected: "2026-10-31",
      accounts: 1,
      imported: 1,
      partial: [],
    });

    rows.reach.splice(0, 1, {
      accountId: closing.id,
      importedTo: "2026-10-14",
      statementTo: null,
      keptByHand: false,
      keptBySchedule: false,
    });

    const short = await run(monthImportState("ada", "2026-10", "EUR"), rows);

    expect(short.partial).toEqual([
      { accountId: closing.id, account: "Closed account", reached: "2026-10-14" },
    ]);
  });

  // Issue #508: the status line counts the accounts that still expect a statement.
  test("a closed account asks for nothing after its closing month, a scheduled loan never", async () => {
    const rows = draft();
    const current = account(rows, "Current account", "current");
    const closing = account(rows, "Closed account", "current", { closedOn: "2026-10-15" });
    const gone = account(rows, "Closed before", "current", { closedOn: "2026-09-20" });
    const mortgage = account(rows, "Mortgage", "loan");
    const later = account(rows, "Closed later", "current", { closedOn: "2026-11-02" });

    rows.reach.push(
      reachOf(current.id, "2026-10-31"),
      reachOf(closing.id, "2026-09-30"),
      reachOf(gone.id, "2026-08-31"),
      reachOf(mortgage.id, null, true),
      reachOf(later.id, "2026-10-20"),
    );

    const state = await run(monthImportState("ada", "2026-10", "EUR"), rows);

    // Closed on Oct 15 with imports to Sep 30, October is still due up to its closing day; closed
    // in September, October asks nothing of it.
    expect(state).toEqual({
      month: "2026-10",
      expected: "2026-10-31",
      accounts: 3,
      imported: 1,
      partial: [
        { accountId: closing.id, account: "Closed account", reached: "2026-09-30" },
        { accountId: later.id, account: "Closed later", reached: "2026-10-20" },
      ],
    });
  });

  // Issue #235: a benefit account without a file is kept by lines entered by hand; no file will
  // ever come for it.
  test("an account kept by hand, never imported, expects no statement; one with an import still does", async () => {
    const rows = draft();
    const perks = account(rows, "PerksHub", "benefit");
    const meals = account(rows, "Meal card", "benefit");
    const current = account(rows, "Current account", "current");

    rows.reach.push(
      {
        accountId: perks.id,
        importedTo: null,
        statementTo: null,
        keptByHand: true,
        keptBySchedule: false,
      },
      // Imported once, then kept by hand too: it still expects its statements.
      {
        accountId: meals.id,
        importedTo: "2026-09-30",
        statementTo: null,
        keptByHand: false,
        keptBySchedule: false,
      },
      {
        accountId: current.id,
        importedTo: "2026-10-31",
        statementTo: null,
        keptByHand: false,
        keptBySchedule: false,
      },
    );

    const state = await run(monthImportState("ada", "2026-10", "EUR"), rows);

    expect(state).toEqual({
      month: "2026-10",
      expected: "2026-10-31",
      accounts: 2,
      imported: 1,
      partial: [{ accountId: meals.id, account: "Meal card", reached: "2026-09-30" }],
    });

    const { flags } = await run(monthFlags("ada", "2026-10", "EUR"), rows);

    expect(flags).toEqual([
      { kind: "not-imported", accountId: meals.id, account: "Meal card", reached: "2026-09-30" },
    ]);
  });
});

/** A charge of a merchant, for the subscriptions read. */
function charge(merchantName: string, day: string, amountMinor: number): Charge {
  return {
    id: nextId("charge"),
    merchantId: `merchant-${merchantName}`,
    merchant: merchantName,
    look: { color: null, logo: null },
    day,
    amountMinor,
    currency: "EUR",
  };
}

describe("monthFlags", () => {
  test("drifts, price rises, stops, expiring credits and accounts not imported, in that order", async () => {
    const { rows, current, savings, groceries } = household();
    const meals = account(rows, "Meal card", "benefit");

    const leisure = category(rows, "expense", "Leisure", {
      benchmark: { mode: "fixed", minor: 1000 },
    });

    entry(rows, { category: leisure, account: current, day: "2026-10-12", minor: 3000 });
    entry(rows, { category: groceries, account: current, day: "2026-10-13", minor: 3000 });

    rows.charges.push(
      ...["2026-06-08", "2026-07-08", "2026-08-08", "2026-09-08"].map((day) =>
        charge("Streamly", day, 949),
      ),
      charge("Streamly", "2026-10-08", 1099),
      ...["2026-06-03", "2026-07-03", "2026-08-03", "2026-09-03"].map((day) =>
        charge("Fitclub", day, 2900),
      ),
    );

    const line = (id: string, bookedOn: string, amountMinor: number, expiresOn: string | null) => ({
      accountId: meals.id,
      id,
      bookedOn,
      amountMinor,
      label: "MEAL CARD",
      expiresOn,
    });

    rows.benefitLines.push(
      line("c1", "2026-09-01", 10_000, "2026-11-30"),
      line("p1", "2026-10-05", -3000, null),
      line("c2", "2026-10-06", 5000, "2027-03-31"),
    );

    rows.reach.push(
      {
        accountId: current.id,
        importedTo: "2026-10-31",
        statementTo: null,
        keptByHand: false,
        keptBySchedule: false,
      },
      {
        accountId: meals.id,
        importedTo: "2026-10-31",
        statementTo: null,
        keptByHand: false,
        keptBySchedule: false,
      },
      {
        accountId: savings.id,
        importedTo: null,
        statementTo: "2026-10-15",
        keptByHand: false,
        keptBySchedule: false,
      },
    );

    const asked: Array<MonthScope> = [];
    const { flags } = await run(monthFlags("ada", "2026-10", "EUR"), rows, TODAY, asked);

    expect(asked.at(0)?.charges).toEqual({ from: "2023-10-31", to: "2026-10-31" });
    expect(flags.map((flag) => flag.kind)).toEqual([
      "drift",
      "price-rise",
      "stopped",
      "expiring",
      "not-imported",
    ]);
    expect(flags).toContainEqual({
      kind: "drift",
      categoryId: leisure.id,
      name: "Leisure",
      spent: { minor: 3000, currency: "EUR" },
      benchmark: { minor: 1000, currency: "EUR" },
    });
    expect(flags).toContainEqual({
      kind: "price-rise",
      subscriptionId: expect.any(String),
      merchant: "Streamly",
      merchantId: "merchant-Streamly",
      look: { color: null, logo: null },
      from: { minor: 949, currency: "EUR" },
      to: { minor: 1099, currency: "EUR" },
    });
    expect(flags).toContainEqual(expect.objectContaining({ kind: "stopped", merchant: "Fitclub" }));
    expect(flags).toContainEqual({
      kind: "expiring",
      accountId: meals.id,
      account: "Meal card",
      day: "2026-11-30",
      amount: { minor: 7000, currency: "EUR" },
    });
    expect(flags).toContainEqual({
      kind: "not-imported",
      accountId: savings.id,
      account: "Savings book",
      reached: "2026-10-15",
    });
  });

  // Issue #234: a merchant keeps up to three subscriptions; each is its own flag, told apart.
  test("two plans of one merchant are two flags, each with its subscription's id", async () => {
    const { rows } = household();

    const plan = (merchantName: string, days: ReadonlyArray<string>, amountMinor: number) =>
      days.map((day) => charge(merchantName, day, amountMinor));

    rows.charges.push(
      // Two plans of Streamly due on the 5th and the 20th of October: neither came.
      ...plan("Streamly", ["2026-06-05", "2026-07-05", "2026-08-05", "2026-09-05"], 999),
      ...plan("Streamly", ["2026-06-20", "2026-07-20", "2026-08-20", "2026-09-20"], 499),
      // Two plans of Fitclub whose prices both rose in October.
      ...plan("Fitclub", ["2026-07-03", "2026-08-03", "2026-09-03"], 2900),
      charge("Fitclub", "2026-10-03", 3200),
      ...plan("Fitclub", ["2026-07-17", "2026-08-17", "2026-09-17"], 1500),
      charge("Fitclub", "2026-10-17", 1700),
    );

    const keys = async () => {
      const { flags } = await run(monthFlags("ada", "2026-10", "EUR"), rows, TODAY, []);

      return flags.flatMap((flag) =>
        flag.kind === "stopped" || flag.kind === "price-rise"
          ? [`${flag.kind}:${flag.merchant}:${flag.subscriptionId}`]
          : [],
      );
    };

    const first = await keys();

    expect(first.filter((key) => key.startsWith("stopped:Streamly:"))).toHaveLength(2);
    expect(first.filter((key) => key.startsWith("price-rise:Fitclub:"))).toHaveLength(2);
    expect(new Set(first).size).toBe(4);
    // The same rows read again give the same ids.
    expect(await keys()).toEqual(first);
  });
});

describe("monthReview", () => {
  // Issue #515: one detection gives both the flags and the rows they are about.
  test("the month's detected payments carry the id of the subscription its flag names", async () => {
    const { rows } = household();

    rows.charges.push(
      ...["2026-07-08", "2026-08-08", "2026-09-08"].map((day) => charge("Streamly", day, 949)),
      charge("Streamly", "2026-10-08", 1099),
    );

    const { flags, recurring } = await run(monthReview("ada", "2026-10", "EUR"), rows, TODAY, []);
    const rise = flags.flags.find((flag) => flag.kind === "price-rise");

    expect(recurring).toEqual([
      expect.objectContaining({
        day: "2026-10-08",
        kind: "paid",
        subscriptionId: rise?.subscriptionId,
        priceRise: { beforeMinor: 949 },
      }),
    ]);
  });

  test("every block at once, from one read of the month's rows", async () => {
    const { rows, current, salary, groceries } = household();

    entry(rows, {
      kind: "income",
      category: salary,
      account: current,
      day: "2026-10-01",
      minor: 100_000,
    });

    entry(rows, { category: groceries, account: current, day: "2026-10-04", minor: 4000 });

    const asked: Array<MonthScope> = [];
    const review = await run(monthReview("ada", "2026-10", "EUR"), rows, TODAY, asked);

    expect(asked).toHaveLength(1);
    expect(review.summary.left.minor).toBe(96_000);
    expect(review.categories.rows.at(0)?.name).toBe("Groceries");
    expect(review.merchants.rows).toHaveLength(1);
    expect(review.movements.movements).toHaveLength(1);
    expect(review.linesToReview).toEqual({
      month: "2026-10",
      from: "2026-10-01",
      to: "2026-10-31",
      count: 0,
      lines: [],
    });
    expect(review.importState.accounts).toBe(2);
  });

  test("the lines to review are the review queue's, booked in the month, newest first", async () => {
    const { rows, current } = household();

    const record: AccountRecord = {
      ...current,
      envelope: null,
      settlesIntoAccountId: null,
      balanceCategoryId: null,
      topUpDays: 3,
      topUpCapMinor: null,
      contributionCapMinor: null,
      envelopeKeyDate: null,
      envelopeName: null,
      issuerAliases: [],
      borrowedMinor: null,
      iban: null,
      number: null,
    };

    const other = {
      id: "other",
      name: "Other",
      parentName: null,
      kind: "expense" as const,
      icon: null,
      color: null,
    };

    const bakery = { id: "bakery", name: "Riverside Bakery", look: { color: null, logo: null } };

    const line = (
      id: string,
      bookedOn: string,
      classifiedBy: "default" | "rule",
      maybeRefund = false,
    ) => ({
      id,
      accountId: current.id,
      bookedOn,
      valueOn: null,
      amountMinor: -1500,
      label: `CARD ${id.toUpperCase()}`,
      memo: null,
      counterpartyName: null,
      classifiedBy,
      category: other,
      maybeRefund,
      merchant: id === "early" ? bakery : undefined,
    });

    const lines: MemoryLineRows = {
      accounts: [record],
      lines: [
        // Maybe a refund (#208): the review says so.
        line("early", "2026-10-02", "default", true),
        line("late", "2026-10-20", "default"),
        // A rule's choice is the user's: never to review.
        line("ruled", "2026-10-21", "rule"),
        // Booked in the month after.
        line("next", "2026-11-02", "default"),
      ],
    };

    const review = await run(monthReview("ada", "2026-10", "EUR"), rows, TODAY, [], lines);

    expect(review.linesToReview.count).toBe(2);
    expect(review.linesToReview.lines).toEqual([
      {
        id: "late",
        day: "2026-10-20",
        label: "CARD LATE",
        // A line that paid no one known reads by its label (#413).
        merchant: null,
        category: other,
        account: expect.objectContaining({ name: "Current account" }),
        amount: { minor: -1500, currency: "EUR" },
        maybeRefund: false,
      },
      // Who it paid is given, for the review to read the line by its name (#413).
      expect.objectContaining({
        id: "early",
        day: "2026-10-02",
        maybeRefund: true,
        merchant: bakery,
      }),
    ]);
  });
});

function subject(rows: Draft, name: string, parent: MonthSubject | null = null, archived = false) {
  const made: MonthSubject = {
    id: nextId("subject"),
    parentId: parent?.id ?? null,
    name,
    archived,
  };

  rows.subjects.push(made);

  return made;
}

function attach(rows: Draft, entryId: string, ...subjects: ReadonlyArray<MonthSubject>) {
  for (const each of subjects) {
    rows.entrySubjects.push({ entryId, subjectId: each.id });
  }
}

const eur = (minor: number) => ({ minor, currency: "EUR" });

/** House with its Garden shed, the Van, a trip, and a dog that spent nothing in October. */
function subjects() {
  const { rows, current, groceries } = household();
  const dollars = account(rows, "Dollar account", "current", { currency: "USD" });
  const fuel = category(rows, "expense", "Fuel");
  const house = subject(rows, "House");
  const shed = subject(rows, "Garden shed", house);
  const van = subject(rows, "Van");
  const alps = subject(rows, "Alps 2028");
  const dog = subject(rows, "Dog", null, true);

  const spend = (day: string, minor: number, refunds: ReadonlyArray<number> = [], on = current) =>
    entry(rows, {
      category: on === current ? fuel : groceries,
      account: on,
      day,
      minor,
      refunds,
    }).entryId;

  attach(rows, spend("2026-10-03", 4000), house, shed);
  attach(rows, spend("2026-10-09", 2500, [500]), shed);
  attach(rows, spend("2026-10-12", 30_000), van);
  attach(rows, spend("2026-10-20", 6000), van, alps);
  attach(rows, spend("2026-10-21", 1200, [], dollars), shed);
  attach(rows, spend("2026-09-14", 1200), shed);
  attach(rows, spend("2026-09-15", 900), dog);
  // An expense on no subject counts in none.
  spend("2026-10-22", 7700);

  return { rows, house, shed, van, alps };
}

describe("monthSubjectSpending", () => {
  test("each subject that spent counts its subtree once, in tree order, against the month before and the average", async () => {
    const { rows, house, shed, van, alps } = subjects();
    const read = await run(monthSubjectSpending("ada", "2026-10", "EUR"), rows);

    expect(read.by).toBe("subject");
    expect(read.monthsAveraged).toBe(6);
    expect(read.rows).toEqual([
      {
        id: alps.id,
        name: "Alps 2028",
        parentId: null,
        depth: 0,
        archived: false,
        spent: eur(6000),
        elsewhere: [],
        previous: eur(0),
        average: eur(0),
      },
      {
        id: house.id,
        name: "House",
        parentId: null,
        depth: 0,
        archived: false,
        // The fuel on House and on Garden shed once, the paint at its net cost.
        spent: eur(4000 + 2000),
        elsewhere: [{ minor: 1200, currency: "USD" }],
        previous: eur(1200),
        average: eur(200),
      },
      {
        id: shed.id,
        name: "Garden shed",
        parentId: house.id,
        depth: 1,
        archived: false,
        spent: eur(4000 + 2000),
        elsewhere: [{ minor: 1200, currency: "USD" }],
        previous: eur(1200),
        average: eur(200),
      },
      {
        id: van.id,
        name: "Van",
        parentId: null,
        depth: 0,
        archived: false,
        // The trip's fuel counts whole in the van and in the trip.
        spent: eur(36_000),
        elsewhere: [],
        previous: eur(0),
        average: eur(0),
      },
    ]);
  });

  test("the review reads the month by subject too", async () => {
    const { rows } = subjects();
    const review = await run(monthReview("ada", "2026-10", "EUR"), rows);

    expect(review.subjects.rows.map((row) => row.name)).toEqual([
      "Alps 2028",
      "House",
      "Garden shed",
      "Van",
    ]);
  });

  test("a subject's days are its subtree's running total", async () => {
    const { rows, house } = subjects();
    const read = await run(spendingDays("ada", "2026-10", "EUR", "subject", house.id), rows);

    expect(read.name).toBe("House");
    expect(read.days[2]).toEqual({ date: "2026-10-03", current: 4000, previous: 0 });
    expect(read.days[8]).toEqual({ date: "2026-10-09", current: 6000, previous: 0 });
    expect(read.days[14]).toEqual({ date: "2026-10-15", current: 6000, previous: 1200 });
  });
});

/**
 * A work trip of 251.85, its train in September and its hotel in October, that the employer paid
 * back 100.00 of in October (#217); `paidBackMinor` what came back.
 */
function workTrip(paidBackMinor = 10_000) {
  const { rows, current } = household();
  const travel = category(rows, "expense", "Travel");
  const trip = subject(rows, "Lyon trip");
  const hotels = subject(rows, "Hotels", trip);

  attach(
    rows,
    entry(rows, { category: travel, account: current, day: "2026-09-28", minor: 12_000 }).entryId,
    trip,
  );
  attach(
    rows,
    entry(rows, { category: travel, account: current, day: "2026-10-02", minor: 13_185 }).entryId,
    hotels,
  );

  rows.paidBack.push({
    subjectId: trip.id,
    currency: "EUR",
    spentMinor: 25_185,
    paidBackMinor,
    poolMinor: 25_185,
  });
  rows.paybacks.push({
    lineId: "payback-line",
    bookedOn: "2026-10-15",
    amountMinor: paidBackMinor,
    accountId: current.id,
    subjectId: trip.id,
    subject: "Lyon trip",
    from: "Example Corp",
  });

  return { rows, trip, travel };
}

describe("a subject paid back by someone else (#217)", () => {
  test("each month counts its own expenses at the share left, adding up to spent less paid back", async () => {
    const { rows } = workTrip();
    const september = await run(monthSummary("ada", "2026-09", "EUR"), rows);
    const october = await run(monthSummary("ada", "2026-10", "EUR"), rows);

    // 120.00 × 151.85 / 251.85 and 131.85 × 151.85 / 251.85, each rounded half away from zero.
    expect(september.spent).toEqual(eur(7235));
    expect(october.spent).toEqual(eur(7950));
    expect(
      Math.abs(september.spent.minor + october.spent.minor - (25_185 - 10_000)),
    ).toBeLessThanOrEqual(2);

    // What came back is no income.
    expect(october.received).toEqual(eur(0));
  });

  test("the categories and the subjects of the month count the share left", async () => {
    const { rows, travel, trip } = workTrip();
    const read = await run(monthSpending("ada", "2026-10", "EUR", "category"), rows);
    const bySubject = await run(monthSubjectSpending("ada", "2026-10", "EUR"), rows);

    expect(read.rows.find((row) => row.id === travel.id)?.spent).toEqual(eur(7950));
    expect(bySubject.rows.find((row) => row.id === trip.id)?.spent).toEqual(eur(7950));
  });

  test("paid back in full or beyond, it counts nothing", async () => {
    const { rows } = workTrip(91_450);

    expect((await run(monthSummary("ada", "2026-10", "EUR"), rows)).spent).toEqual(eur(0));
    expect((await run(monthSummary("ada", "2026-09", "EUR"), rows)).spent).toEqual(eur(0));
  });

  test("the payback is among the month's movements, with its subject", async () => {
    const { rows, trip } = workTrip();
    const { movements } = await run(monthMovements("ada", "2026-10", "EUR"), rows);

    expect(movements).toEqual([
      {
        kind: "payback",
        day: "2026-10-15",
        from: "Example Corp",
        to: "Current account",
        note: "Lyon trip",
        lineId: "payback-line",
        amount: eur(10_000),
        subject: { id: trip.id, name: "Lyon trip" },
      },
    ]);
  });
});

/**
 * A securities account kept by its balance (#270), opened on 2026-03-02 with 1,000.00 paid in from
 * the current account; its balance noted at 1,064.20 on 2026-11-25, in Investment income.
 */
function securities() {
  const { rows, current } = household();
  const gains = category(rows, "income", "Investment income");

  const broker = account(rows, "Securities account", "investment", {
    mode: "balance",
    openedOn: "2026-03-02",
  });

  transfer(rows, current, broker, 100_000, "2026-03-02");

  const { lineId } = entry(rows, {
    kind: "income",
    category: gains,
    account: broker,
    day: "2026-11-25",
    minor: 6420,
    label: "",
  });

  rows.valueLines.push({
    lineId,
    accountId: broker.id,
    day: "2026-11-25",
    amountMinor: 6420,
    since: null,
  });

  return { rows, broker };
}

describe("a noted investment balance is a change in value (#270)", () => {
  test("the invented account gives a review of 2026-11 with Received 0.00 EUR and a value change of +64.20 EUR", async () => {
    const { rows, broker } = securities();
    const review = await run(monthReview("ada", "2026-11", "EUR"), rows, "2026-11-30");

    expect(review.summary.received).toEqual(eur(0));
    expect(review.summary.receivedFrom).toEqual([]);
    expect(review.summary.spent).toEqual(eur(0));
    expect(review.summary.setAside).toEqual(eur(0));
    expect(review.summary.left).toEqual(eur(0));
    expect(review.summary.valueChanges).toEqual([
      {
        accountId: broker.id,
        account: "Securities account",
        since: "2026-03-02",
        notedOn: "2026-11-25",
        amount: eur(6420),
      },
    ]);

    expect(review.movements.movements).toEqual([
      {
        kind: "value",
        day: "2026-11-25",
        from: "Securities account",
        to: "Securities account",
        note: null,
        lineId: rows.valueLines[0]?.lineId,
        amount: eur(6420),
        since: "2026-03-02",
      },
    ]);
  });

  test("a value that fell is no expense, in the month nor in its averages", async () => {
    const { rows, broker } = securities();
    const fees = category(rows, "expense", "Bank fees");

    const { lineId } = entry(rows, {
      category: fees,
      account: broker,
      day: "2026-10-31",
      minor: 2000,
      label: "",
    });

    rows.valueLines.push({
      lineId,
      accountId: broker.id,
      day: "2026-10-31",
      amountMinor: -2000,
      since: "2026-09-30",
    });

    const october = await run(monthSummary("ada", "2026-10", "EUR"), rows, "2026-11-30");

    const november = await run(
      monthSpending("ada", "2026-11", "EUR", "category"),
      rows,
      "2026-11-30",
    );

    expect(october.spent).toEqual(eur(0));
    expect(october.left).toEqual(eur(0));
    expect(october.valueChanges.map((each) => [each.amount, each.since])).toEqual([
      [eur(-2000), "2026-09-30"],
    ]);
    // A category that spent nothing may not be listed at all: either way, it spent nothing before.
    expect(november.rows.find((row) => row.id === fees.id)?.previous ?? eur(0)).toEqual(eur(0));
  });
});

/**
 * A home loan kept by its balance (#285), opened on 2026-01-10 at -100,000.00. On 2026-02-10 the
 * current account pays its instalment, 520.00 in Housing > Mortgage (230.00 of interest and
 * insurance, 290.00 of capital), and the loan's balance is noted at -99,710.00: its movement,
 * +290.00, went to the fallback income category.
 */
function homeLoan() {
  const { rows, current } = household();
  const housing = category(rows, "expense", "Housing");
  const mortgage = category(rows, "expense", "Mortgage", { parentId: housing.id });
  const otherIncome = category(rows, "income", "Other income");

  const loan = account(rows, "Home loan", "loan", {
    mode: "balance",
    openingBalanceMinor: -10_000_000,
    openedOn: "2026-01-10",
  });

  entry(rows, {
    category: mortgage,
    account: current,
    day: "2026-02-10",
    minor: 52_000,
    label: "ECH PRET 0001234",
  });

  const { lineId } = entry(rows, {
    kind: "income",
    category: otherIncome,
    account: loan,
    day: "2026-02-10",
    minor: 29_000,
    label: "",
  });

  rows.valueLines.push({
    lineId,
    accountId: loan.id,
    day: "2026-02-10",
    amountMinor: 29_000,
    since: null,
  });

  return { rows, loan, lineId };
}

describe("a noted loan balance is the debt changing (#285)", () => {
  test("the invented loan gives a review of 2026-02 with Received 0.00 EUR, Spent 520.00 EUR, and the loan's debt down 290.00 EUR", async () => {
    const { rows, loan, lineId } = homeLoan();
    const review = await run(monthReview("ada", "2026-02", "EUR"), rows, "2026-11-30");

    expect(review.summary).toMatchObject({
      received: eur(0),
      receivedFrom: [],
      spent: eur(52_000),
      setAside: eur(0),
      left: eur(-52_000),
      valueChanges: [],
      debtChanges: [
        {
          accountId: loan.id,
          account: "Home loan",
          since: "2026-01-10",
          notedOn: "2026-02-10",
          amount: eur(29_000),
        },
      ],
    });

    expect(review.movements.movements).toEqual([
      {
        kind: "debt",
        day: "2026-02-10",
        from: "Home loan",
        to: "Home loan",
        note: null,
        lineId,
        amount: eur(29_000),
        since: "2026-01-10",
      },
    ]);
  });

  test("a debt that rose is no expense, in the month nor in its averages", async () => {
    const { rows, loan } = homeLoan();
    const fees = category(rows, "expense", "Bank fees");

    const { lineId } = entry(rows, {
      category: fees,
      account: loan,
      day: "2026-03-10",
      minor: 1500,
      label: "",
    });

    rows.valueLines.push({
      lineId,
      accountId: loan.id,
      day: "2026-03-10",
      amountMinor: -1500,
      since: "2026-02-10",
    });

    const march = await run(monthSummary("ada", "2026-03", "EUR"), rows, "2026-11-30");

    const following = await run(
      monthSpending("ada", "2026-04", "EUR", "category"),
      rows,
      "2026-11-30",
    );

    expect(march).toMatchObject({
      spent: eur(0),
      left: eur(0),
      debtChanges: [{ amount: eur(-1500), since: "2026-02-10", notedOn: "2026-03-10" }],
    });
    expect(following.rows.find((row) => row.id === fees.id)?.previous ?? eur(0)).toEqual(eur(0));
  });
});

describe("a loan's instalment split by its schedule (#286)", () => {
  test("the review of 2026-03 says Spent 232.00 EUR, the 408.00 EUR of capital set aside", async () => {
    const rows = draft();
    const current = account(rows, "Current account", "current");
    const loan = account(rows, "Home loan", "loan");
    const mortgage = category(rows, "expense", "Mortgage interest and insurance");

    // ECH PRET 0001234, -640.00 EUR: its expense is the interest and insurance, 232.00 EUR.
    const { lineId } = entry(rows, {
      category: mortgage,
      account: current,
      day: "2026-03-10",
      minor: 23_200,
      label: "ECH PRET 0001234",
    });

    rows.loanCapital = [
      {
        lineId,
        accountId: current.id,
        loanAccountId: loan.id,
        bookedOn: "2026-03-10",
        capitalMinor: 40_800,
      },
    ];

    const summary = await run(monthSummary("ada", "2026-03", "EUR"), rows, "2026-11-30");

    expect(summary).toMatchObject({
      spent: eur(23_200),
      setAside: eur(40_800),
      capitalRepaid: eur(40_800),
      left: eur(-64_000),
    });
  });

  test("capital repaid in another month is not set aside in this one", async () => {
    const rows = draft();
    const current = account(rows, "Current account", "current");
    const loan = account(rows, "Home loan", "loan");

    rows.loanCapital = [
      {
        lineId: "line-elsewhere",
        accountId: current.id,
        loanAccountId: loan.id,
        bookedOn: "2026-04-10",
        capitalMinor: 40_871,
      },
    ];

    const summary = await run(monthSummary("ada", "2026-03", "EUR"), rows, "2026-11-30");

    expect(summary).toMatchObject({ setAside: eur(0), capitalRepaid: eur(0) });
  });
});
