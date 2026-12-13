import {
  DataExport,
  Expenses,
  FundRefused,
  HandPrices,
  ImportProfiles,
  Imports,
  Institutions,
  Investments,
  LinkRefused,
  MerchantNameUnknown,
  Merchants,
  MonthFacts,
  PlannedFacts,
  NotLinked,
  ReceiptStorage,
  RefundNotProposed,
  RuleJobs,
  Subscriptions,
  TransferRefused,
  Transfers,
  memoryAccountStore,
  memoryCategory,
  memoryCategoryStore,
  memoryId,
  memoryLineStore,
} from "@gousset/core";
import type {
  AccountRecord,
  CategoryRecord,
  Expense,
  FundedExpense,
  LineExpenses,
  LineTransfer,
  MemoryCategoryRows,
  MemoryLineDetail,
  MemoryLineRows,
} from "@gousset/core";
import { UserData } from "@gousset/db/user-data";
import { Effect, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, test } from "vite-plus/test";

import { goussetServer } from "../gousset";
import type { GoussetServices } from "../gousset";
import { ERROR_LIMIT, RESULT_LIMIT } from "../results";
import { connectInProcess } from "../test-client";
import type { Runner } from "../tool";
import { instalmentText, plannedText } from "./lines";

// The lines tool through the official client, on in-memory stores of made-up lines, as a token
// allowed to read only.

const TODAY = "2026-11-23";
const reader = { userId: "ada", canWrite: false, currency: "EUR" };
const writer = { userId: "ada", canWrite: true, currency: "EUR" };

const transport = memoryCategory("expense", "Transport");
const fuelCategory = memoryCategory("expense", "Fuel", { parentId: transport.id });
const otherExpense = memoryCategory("expense", "Other", { position: 1, fallback: true });

const family = memoryCategory("expense", "Family", {
  position: 2,
  archivedAt: "2026-11-01T10:00:00.000Z",
});

const otherIncome = memoryCategory("income", "Other", { fallback: true });

const lineCategory = (category: CategoryRecord) => ({
  id: category.id,
  name: category.name,
  parentName: null,
  kind: category.kind,
  icon: null,
  color: null,
});

function account(name: string, change: Partial<AccountRecord> = {}): AccountRecord {
  return {
    id: memoryId(),
    name,
    kind: "current",
    envelope: null,
    institution: "Riverside Bank",
    currency: "EUR",
    mode: "lines",
    openingBalanceMinor: 0,
    openedOn: null,
    closedOn: null,
    settlesIntoAccountId: null,
    creditOrder: "oldest_first",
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
    ...change,
  };
}

function line(
  accountId: string,
  bookedOn: string,
  amountMinor: number,
  label: string,
  change: Partial<MemoryLineDetail> = {},
): MemoryLineDetail {
  return {
    id: memoryId(),
    accountId,
    bookedOn,
    valueOn: null,
    amountMinor,
    label,
    memo: null,
    counterpartyName: null,
    ...change,
  };
}

const current = account("Current account");
const livret = account("Livret A", { kind: "savings", envelope: "livret_a" });
const otherLivret = account("Livret A", { kind: "savings", institution: "Northbank" });
const brokerage = account("US brokerage", { currency: "USD", institution: "Harbor Securities" });

const OCTOBER = {
  id: memoryId(),
  accountId: current.id,
  status: "done",
  periodTo: "2026-10-31",
  fileName: "october-statement.xml",
  format: "camt053",
  importedAt: "2026-11-02T08:30:00.000Z",
  periodFrom: "2026-10-01",
} as const;

const salary = line(current.id, "2026-10-01", 250_000, "SALARY EXAMPLE CORP", {
  importId: OCTOBER.id,
  counterpartyName: "Example Corp",
  category: lineCategory(otherIncome),
});

const fuel = line(current.id, "2026-10-12", -4290, "CB FUELSTOP 0412 RIVERTON", {
  importId: OCTOBER.id,
  valueOn: "2026-10-13",
  memo: "Pump 4",
  category: lineCategory(otherExpense),
});

const cafe = line(current.id, "2026-11-03", -2380, "CB CORNER CAFE", {
  originalAmountMinor: -2600,
  originalCurrency: "USD",
});

const heldCafe = line(current.id, "2026-11-04", -2380, "CB CORNER CAFE", {
  state: "held",
  duplicateOfLineId: cafe.id,
});

const interest = line(livret.id, "2026-10-31", 1520, "INTERESTS 2026");
const deposit = line(brokerage.id, "2026-10-05", 100_000, "DEPOSIT");
const future = line(current.id, "2026-12-01", -1000, "CB CORNER CAFE");

const ROWS: MemoryLineRows = {
  accounts: [current, livret, otherLivret, brokerage],
  lines: [salary, fuel, cafe, heldCafe, interest, deposit, future],
  imports: [OCTOBER],
};

/** A line's one entry, in `category`, as an import leaves it. */
const entry = (of: MemoryLineDetail, category: CategoryRecord) => ({
  id: memoryId(),
  kind: category.kind,
  happenedOn: of.bookedOn,
  categoryId: category.id,
  classifiedBy: "default" as const,
  parts: [
    {
      lineId: of.id,
      role: "payment" as const,
      amountMinor: Math.abs(of.amountMinor),
      currency: "EUR",
    },
  ],
});

/** The entries of the lines above, each in its kind's fallback. */
function categoryRows(): MemoryCategoryRows {
  return {
    categories: [transport, fuelCategory, otherExpense, family, otherIncome],
    entries: [entry(fuel, otherExpense), entry(salary, otherIncome)],
    lines: [fuel, salary, heldCafe].map((each) => ({ id: each.id, amountMinor: each.amountMinor })),
  };
}

/** No line of these is a transfer; transfers are tried end to end (#26, lines-transfers.spec). */
const NO_TRANSFER = Layer.mock(Transfers, {
  ofLine: () => Effect.succeed({ paired: null, candidates: [] }),
});

// A line paid through an intermediary (#30), apart from `ROWS` so that their searches stay as they
// are; who was paid behind it is tried end to end (intermediaries-mcp.spec).
const paypal = line(current.id, "2026-11-05", -1999, "CB PAYPAL *PIXELPLAY 05/11");
const PAYPAL = { id: memoryId(), name: "PayPal", look: { color: null, logo: null } };

const WITH_PAYPAL: MemoryLineRows = {
  ...ROWS,
  lines: [salary, fuel, cafe, heldCafe, interest, deposit, future, paypal],
};

// A line of a merchant the user tidied up (#413): the merchant reads first, the bank's words beside.
const bakery = line(current.id, "2026-11-06", -460, "SARL ABC BOULANGE", {
  category: lineCategory(otherExpense),
});

const BAKERY = { id: memoryId(), name: "Riverside Bakery", look: { color: null, logo: null } };

const WITH_BAKERY: MemoryLineRows = {
  ...ROWS,
  lines: [salary, fuel, cafe, heldCafe, interest, deposit, future, { ...bakery, merchant: BAKERY }],
};

/**
 * Every line pays no one known but `paypal`, whose merchant is asked of the user, and `bakery`,
 * which paid the bakery.
 */
const PAID = Layer.mock(Merchants, {
  named: (_owner, name) =>
    name.trim().toLowerCase() === BAKERY.name.toLowerCase()
      ? Effect.succeed({ ...BAKERY, aliases: 1, intermediary: false })
      : Effect.fail(
          new MerchantNameUnknown({
            name,
            close: BAKERY.name.toLowerCase().includes(name.trim().toLowerCase())
              ? [BAKERY.name]
              : [],
          }),
        ),
  ofLine: (_owner, lineId) =>
    Effect.succeed(
      lineId === paypal.id
        ? { merchant: null, intermediary: PAYPAL, asks: true }
        : lineId === bakery.id
          ? { merchant: BAKERY, intermediary: null, asks: false }
          : { merchant: null, intermediary: null, asks: false },
    ),
});

/**
 * No line of these is part of an expense of several lines; those are tried end to end (#27,
 * expenses-mcp.spec).
 */
const NO_EXPENSE = Layer.mock(Expenses, {
  ofLine: () =>
    Effect.succeed({
      expenses: [],
      role: null,
      proposals: [],
      maybeRefund: false,
      funding: null,
    }),
});

function onToday(
  rows: MemoryLineRows,
  categories: Map<string, MemoryCategoryRows> = new Map(),
  transfers = NO_TRANSFER,
  expenses = NO_EXPENSE,
): Runner<GoussetServices> {
  const byOwner = new Map([[reader.userId, rows]]);

  const layer = Layer.mergeAll(
    memoryAccountStore(byOwner),
    memoryLineStore(byOwner),
    memoryCategoryStore(categories),
    // lines never reaches the imports.
    Layer.mock(Imports, {}),
    Layer.mock(ImportProfiles, {}),
    Layer.mock(DataExport, {}),
    PAID,
    Layer.mock(UserData, {}),
    Layer.mock(RuleJobs, {}),
    // No series is marked a plan: no line pays a purchase's instalment (#576).
    Layer.mock(Subscriptions, { marksAPlanFor: () => Effect.succeed(false) }),
    Layer.mock(MonthFacts, {}),
    Layer.mock(PlannedFacts, {}),
    Layer.mock(Investments, {}),
    Layer.mock(HandPrices, {}),
    Layer.mock(ReceiptStorage, {}),
    Layer.mock(Institutions, {}),
    transfers,
    expenses,
    TestClock.layer(),
  );

  return (effect) =>
    Effect.runPromiseExit(
      Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse(`${TODAY}T12:00:00Z`));

        return yield* effect;
      }).pipe(Effect.provide(layer)),
    );
}

type Arguments = { readonly [key: string]: string | number | boolean };

async function lines(
  args: Arguments,
  rows: MemoryLineRows = ROWS,
  caller = reader,
  categories: Map<string, MemoryCategoryRows> = new Map([[reader.userId, categoryRows()]]),
) {
  const client = await connectInProcess(
    goussetServer,
    { run: onToday(rows, categories) },
    caller,
    "2025-11-25",
  );

  const result = await client.callTool({ name: "lines", arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

const Written = Schema.Record(
  Schema.String,
  Schema.Union([Schema.String, Schema.Number, Schema.Boolean]),
);

/** The arguments of a call a result writes after `before` (`lines {…}`), read back. */
function writtenCall(text: string, before: string): Arguments | undefined {
  const at = text.indexOf(`${before}lines {`);

  if (at === -1) {
    return undefined;
  }

  const json = text.slice(at + before.length + "lines ".length).split("\n")[0] ?? "";

  return Schema.decodeUnknownSync(Written)(JSON.parse(json));
}

/** The handles a search result gives, in order. */
const handlesOf = (text: string) => [...text.matchAll(/; line: (\S+)$/gm)].map(([, id]) => id);

/** A refusal: under the error limit, with a valid call that answers. */
async function expectValidExample(text: string, rows: MemoryLineRows = ROWS) {
  expect(text.length).toBeLessThan(ERROR_LIMIT);

  const example = writtenCall(text, "A valid call: ");

  expect(example, text).toBeDefined();

  const answered = await lines(example ?? {}, rows);

  expect(answered.isError, answered.text).toBe(false);
}

describe("lines search, by merchant and by kind", () => {
  test("finds a merchant's lines by its name, any case", async () => {
    const { text, isError } = await lines(
      { action: "search", merchant: "riverside BAKERY" },
      WITH_BAKERY,
    );

    expect(isError, text).toBe(false);
    expect(text).toContain("that paid Riverside Bakery");
    expect(handlesOf(text)).toEqual([bakery.id]);
  });

  test("refuses an unknown merchant with close names and a search to retry, not another tool's call", async () => {
    const { text, isError } = await lines({ action: "search", merchant: "Bakery" }, WITH_BAKERY);

    expect(isError).toBe(true);
    expect(text).toContain("Close names: Riverside Bakery");
    expect(text.length).toBeLessThan(ERROR_LIMIT);
    expect(writtenCall(text, "A valid call: ")).toEqual({
      action: "search",
      merchant: "Riverside Bakery",
    });
    await expectValidExample(text, WITH_BAKERY);
  });

  test("keeps the other filters in the retry, and writes a placeholder when no name is close", async () => {
    const { text, isError } = await lines(
      { action: "search", merchant: "Nowhere", account: "Current account" },
      WITH_BAKERY,
    );

    expect(isError).toBe(true);
    expect(text).toContain("nor has a name containing it");
    expect(writtenCall(text, "A valid call: ")).toEqual({
      action: "search",
      account: "Current account",
      merchant: "<a name merchants list gives>",
    });
  });

  test("refuses kind without category, saying it only goes with category, with a call that works", async () => {
    const { text, isError } = await lines({ action: "search", kind: "expense" });

    expect(isError).toBe(true);
    expect(text).toContain("kind only goes with category on search");
    expect(text.length).toBeLessThan(ERROR_LIMIT);
    expect(writtenCall(text, "A valid call: ")).toEqual({
      action: "search",
      category: "<a name categories list gives>",
      kind: "expense",
    });

    // A transfer has no category to tell apart: the example leaves kind out.
    const transfer = await lines({ action: "search", kind: "transfer", text: "cafe" });

    expect(writtenCall(transfer.text, "A valid call: ")).toEqual({
      action: "search",
      text: "cafe",
      category: "<a name categories list gives>",
    });
  });
});

describe("lines search", () => {
  test("gives every counted line newest first, with its account, amount, label and handle", async () => {
    const { text, isError } = await lines({ action: "search" });

    expect(isError).toBe(false);
    expect(text).toContain(
      "5 line(s) match: every line counted (add to_review: true for the lines to review).",
    );
    expect(text).toContain(
      `- 2026-11-03, Current account (Riverside Bank): -23.80 EUR, "CB CORNER CAFE"; line: ${cafe.id}`,
    );
    expect(text).toContain(
      `- 2026-10-05, US brokerage (Harbor Securities): 1,000.00 USD, "DEPOSIT"; line: ${deposit.id}`,
    );
    // Each line's category, as a person names it.
    expect(text).toContain(`"CB FUELSTOP 0412 RIVERTON", in Other; line: ${fuel.id}`);
    expect(handlesOf(text)).toEqual([cafe.id, interest.id, fuel.id, deposit.id, salary.id]);
    // Held and future lines are not counted ones; accounts are named, never by id.
    expect(text).not.toContain(heldCafe.id);
    expect(text).not.toContain(future.id);
    expect(text).not.toContain(current.id);
    expect(text).not.toContain("More lines remain");
  });

  test("reads a line of a merchant by its name, the bank's label beside it, and finds it by the label", async () => {
    const all = await lines({ action: "search" }, WITH_BAKERY);

    expect(all.text).toContain(
      `- 2026-11-06, Current account (Riverside Bank): -4.60 EUR, "Riverside Bakery" (bank label "SARL ABC BOULANGE"), in Other; line: ${bakery.id}`,
    );
    // A line with no merchant reads by its label, as before.
    expect(all.text).toContain(`"CB CORNER CAFE"; line: ${cafe.id}`);

    const found = await lines({ action: "search", text: "abc boulange" }, WITH_BAKERY);

    expect(handlesOf(found.text)).toEqual([bakery.id]);
  });

  test("reads a line that names no one by its bank, an instalment by its loan, and never as a merchant", async () => {
    const northbank = { id: memoryId(), name: "Northbank", look: { color: null, logo: null } };

    const fee = line(current.id, "2026-10-20", -250, "F COTISATION CARTE", {
      bank: { institution: northbank, loan: null },
    });

    const instalment = line(current.id, "2026-10-21", -61_240, "ECH PRET 0001234567801", {
      bank: { institution: northbank, loan: "Mortgage" },
    });

    const all = await lines(
      { action: "search" },
      {
        ...ROWS,
        lines: [salary, fuel, cafe, heldCafe, interest, deposit, future, fee, instalment],
      },
    );

    expect(all.text).toContain(`"Northbank" (bank label "F COTISATION CARTE"); line: ${fee.id}`);
    expect(all.text).toContain(
      `"Instalment of Mortgage" (Northbank, bank label "ECH PRET 0001234567801"); line: ${instalment.id}`,
    );
  });

  test("finds by text and account, and says the filters it understood", async () => {
    const { text, isError } = await lines({
      action: "search",
      text: "fuelstop",
      account: "current account",
      from: "2026-10-01",
      to: "2026-10-31",
    });

    expect(isError).toBe(false);
    expect(text).toContain(
      '1 line(s) match: lines counted (add to_review: true for the lines to review), containing "fuelstop", in Current account (Riverside Bank), booked from 2026-10-01, booked until 2026-10-31.',
    );
    expect(handlesOf(text)).toEqual([fuel.id]);
  });

  test("finds by the counterparty's name too", async () => {
    const { text } = await lines({ action: "search", text: "example corp" });

    expect(handlesOf(text)).toEqual([salary.id]);
  });

  test("names each line's subjects, by name, and nothing for a line of none", async () => {
    const forVan = line(current.id, "2026-10-20", -5200, "CB FUELSTOP 2010 RIVERTON", {
      subjects: [
        { id: memoryId(), name: "Van" },
        { id: memoryId(), name: "Alps 2026" },
      ],
    });

    const { text, isError } = await lines(
      { action: "search", text: "fuelstop" },
      { ...ROWS, lines: [salary, fuel, cafe, heldCafe, interest, deposit, future, forVan] },
    );

    expect(isError, text).toBe(false);
    expect(text).toContain("(booked on, account: amount, label, category, subjects if any;");
    expect(text).toContain(
      `"CB FUELSTOP 2010 RIVERTON"; subjects: Van, Alps 2026; line: ${forVan.id}`,
    );
    expect(text).toContain(`"CB FUELSTOP 0412 RIVERTON", in Other; line: ${fuel.id}`);
  });

  test("compares amounts with the absolute amount in each account's currency", async () => {
    const { text, isError } = await lines({
      action: "search",
      amount_min: "40",
      amount_max: "45.50",
    });

    expect(isError).toBe(false);
    expect(text).toContain("an absolute amount between 40 and 45.50 in the account's currency");
    expect(handlesOf(text)).toEqual([fuel.id]);
  });

  test("lists the lines to review when asked, marked so", async () => {
    const { text, isError } = await lines({ action: "search", to_review: true });

    expect(isError).toBe(false);
    expect(text).toContain(
      "1 line(s) match: every line to review (near duplicates held, transfers whose other side the user chooses, and counted lines still classified by default: not classified yet).",
    );
    expect(text).toContain(
      `- 2026-11-04, Current account (Riverside Bank): -23.80 EUR, "CB CORNER CAFE", to review; line: ${heldCafe.id}`,
    );
  });

  test("says when nothing matches", async () => {
    const { text, isError } = await lines({ action: "search", text: "no such shop" });

    expect(isError).toBe(false);
    expect(text).toContain("0 line(s) match");
    expect(text).toContain("No line on this page.");
  });

  test("reads every page with the next call it writes, never a line twice", async () => {
    const busy = account("Busy account");

    const many = Array.from({ length: 23 }, (_, index) =>
      line(
        busy.id,
        `2026-${String(1 + (index % 10)).padStart(2, "0")}-15`,
        -(index + 1) * 100,
        "CB GREENMARKET",
      ),
    );

    const rows = { accounts: [busy], lines: many };
    const seen: Array<string | undefined> = [];
    let next: Arguments | undefined = { action: "search", text: "greenmarket", limit: 10 };
    let pages = 0;

    while (next !== undefined) {
      const { text, isError } = await lines(next, rows);

      expect(isError, text).toBe(false);
      expect(text).toContain("23 line(s) match");

      seen.push(...handlesOf(text));
      next = writtenCall(text, "More lines remain. Read them with: ");
      pages += 1;

      if (next !== undefined) {
        expect(next).toMatchObject({ action: "search", text: "greenmarket", limit: 10 });
      }
    }

    expect(pages).toBe(3);
    expect(seen).toHaveLength(23);
    expect(new Set(seen).size).toBe(23);
  });

  test(`stays under ${RESULT_LIMIT} characters, in one part, at the most lines with long labels`, async () => {
    const busy = account("Joint current account", { institution: "Riverside Cooperative Bank" });

    // A long card label as banks write them, and six-figure amounts.
    const many = Array.from({ length: 150 }, (_, index) =>
      line(
        busy.id,
        `2026-${String(1 + (index % 10)).padStart(2, "0")}-15`,
        -(index + 1) * 100_000,
        "CB GREENMARKET 2110 RIVERTON SUPERSTORE 15/10 CARD 4412 XXXX",
      ),
    );

    const { text, isError } = await lines(
      { action: "search", limit: 100 },
      { accounts: [busy], lines: many },
    );

    expect(isError).toBe(false);
    expect(text.length).toBeLessThan(RESULT_LIMIT);
    expect(text.length).toBeLessThan(RESULT_LIMIT);
    expect(text).not.toContain("Part 1 of");
    expect(handlesOf(text)).toHaveLength(100);
    expect(text).toContain("More lines remain. Read them with:");
  });

  // The worst case above, labels of 60 characters on every one of 100 lines, already fills the
  // budget: with a merchant's name added too, a result that long is split by the framework in parts.
  test("stays in one part at 100 lines that name a merchant beside an ordinary card label", async () => {
    const busy = account("Joint current account", { institution: "Riverside Cooperative Bank" });
    const greenmarket = { id: memoryId(), name: "Greenmarket", look: BAKERY.look };

    const many = Array.from({ length: 150 }, (_, index) => ({
      ...line(
        busy.id,
        `2026-${String(1 + (index % 10)).padStart(2, "0")}-15`,
        -(index + 1) * 100_000,
        "CB GREENMARKET 2110 RIVERTON 15/10",
      ),
      merchant: greenmarket,
    }));

    const { text, isError } = await lines(
      { action: "search", limit: 100 },
      { accounts: [busy], lines: many },
    );

    expect(isError).toBe(false);
    expect(text.length).toBeLessThan(RESULT_LIMIT);
    expect(text).not.toContain("Part 1 of");
    expect(handlesOf(text)).toHaveLength(100);
  });

  test("refuses more lines than it gives, with a valid call", async () => {
    const { text, isError } = await lines({ action: "search", limit: 500 });

    expect(isError).toBe(true);
    await expectValidExample(text);
  });
});

describe("lines search refusals", () => {
  test("an unknown account: the user's accounts, and a call that answers", async () => {
    const { text, isError } = await lines({ action: "search", account: "Joint account" });

    expect(isError).toBe(true);
    expect(text).toContain('No account of the user\'s is named "Joint account".');
    expect(text).toContain("Current account (Riverside Bank), Livret A (Riverside Bank)");
    await expectValidExample(text);
  });

  test("a name two accounts share, until the institution tells them apart", async () => {
    const { text, isError } = await lines({ action: "search", account: "Livret A" });

    expect(isError).toBe(true);
    expect(text).toContain("Livret A (Riverside Bank), Livret A (Northbank). Add institution");
    await expectValidExample(text);

    const apart = await lines({
      action: "search",
      account: "livret a",
      institution: "riverside bank",
    });

    expect(apart.isError).toBe(false);
    expect(handlesOf(apart.text)).toEqual([interest.id]);
  });

  test("an institution without an account", async () => {
    const { text, isError } = await lines({ action: "search", institution: "Northbank" });

    expect(isError).toBe(true);
    expect(text).toContain("give account too");
    await expectValidExample(text);
  });

  test.each([
    ["an amount that is no decimal", { amount_min: "forty" }, "amount_min and amount_max"],
    ["a minimum above the maximum", { amount_min: "50", amount_max: "40" }, "at most the maximum"],
    ["a day that is no day", { from: "2026-13-01" }, "YYYY-MM-DD"],
    [
      "a period that ends before it starts",
      { from: "2026-11-01", to: "2026-10-01" },
      "on or before",
    ],
    ["a made-up cursor", { text: "cafe", after: "page-2" }, "after is a handle"],
  ])("%s", async (_, wrong, said) => {
    const { text, isError } = await lines({ action: "search", ...wrong });

    expect(isError).toBe(true);
    expect(text).toContain(said);
    await expectValidExample(text);
  });

  test("a made-up cursor's example keeps the search's other arguments", async () => {
    const { text } = await lines({ action: "search", text: "cafe", after: "page-2" });

    expect(writtenCall(text, "A valid call: ")).toEqual({ action: "search", text: "cafe" });
  });
});

describe("lines show", () => {
  test("gives an imported line with its days, memo and the import it came from", async () => {
    const { text, isError } = await lines({ action: "show", line: fuel.id });

    expect(isError).toBe(false);
    expect(text).toBe(
      [
        "Line of Current account (Riverside Bank), booked on 2026-10-12, value on 2026-10-13.",
        "Amount: -42.90 EUR.",
        'Label: "CB FUELSTOP 0412 RIVERTON"',
        "Memo: Pump 4",
        "Category: Other (expense)",
        'Imported from "october-statement.xml" (CAMT.053) on 2026-11-02, covering 2026-10-01 to 2026-10-31.',
      ].join("\n"),
    );
  });

  test("gives the counterparty, the original amount and how a line was made", async () => {
    const paid = await lines({ action: "show", line: salary.id });

    expect(paid.text).toContain("Counterparty: Example Corp");

    const { text } = await lines({ action: "show", line: cafe.id });

    expect(text).toContain("Amount: -23.80 EUR (originally -26.00 USD).");
    expect(text).toContain("Entered by hand.");
  });

  test("gives a held line, and the line it looks like with its handle", async () => {
    const { text, isError } = await lines({ action: "show", line: heldCafe.id });

    expect(isError).toBe(false);
    expect(text).toContain(
      `To review: held as a near duplicate of the line of 2026-11-03, -23.80 EUR, "CB CORNER CAFE" (line: ${cafe.id}); not counted until the user decides.`,
    );
  });

  test("gives a benefit account's expiry", async () => {
    const meal = account("MealCard", { kind: "benefit", institution: "MealCard" });

    const credit = line(meal.id, "2026-11-02", 18_000, "MEALCARD CREDIT", {
      expiresOn: "2027-12-31",
    });

    const { text } = await lines(
      { action: "show", line: credit.id },
      { accounts: [meal], lines: [credit] },
    );

    expect(text).toContain("Expires on: 2027-12-31");
  });

  test("refuses a handle no search gave, and a line booked after today", async () => {
    for (const handle of ["not-a-line", future.id]) {
      const { text, isError } = await lines({ action: "show", line: handle });

      expect(isError).toBe(true);
      expect(text).toContain("Handles come from search");
      await expectValidExample(text);
    }
  });

  test("asks for the handle when show is called without one", async () => {
    const { text, isError } = await lines({ action: "show" });

    expect(isError).toBe(true);
    expect(text).toContain("show needs the line's handle");
    await expectValidExample(text);
  });

  test("gives the merchant before the bank's label", async () => {
    const { text, isError } = await lines({ action: "show", line: bakery.id }, WITH_BAKERY);

    expect(isError, text).toBe(false);
    expect(text).toContain(
      ["Merchant: Riverside Bakery.", 'Label: "SARL ABC BOULANGE"'].join("\n"),
    );
  });

  test("an intermediary's line says through whom it was paid, and the call that sets who", async () => {
    const { text, isError } = await lines({ action: "show", line: paypal.id }, WITH_PAYPAL);

    expect(isError, text).toBe(false);
    expect(text).toContain("Paid through PayPal, a payment intermediary: who was paid is not set.");
    expect(text).toContain(
      `merchants {"action":"assign","line":"${paypal.id}","merchant":"<who was paid>"}`,
    );
  });
});

/** A classify call on rows of its own, and those rows after it. */
async function classify(line: string, category: string, caller = writer) {
  const categories = new Map([[writer.userId, categoryRows()]]);
  const answer = await lines({ action: "classify", line, category }, ROWS, caller, categories);

  return { ...answer, categories: categories.get(writer.userId) };
}

const entryOf = (rows: MemoryCategoryRows | undefined, of: MemoryLineDetail) =>
  rows?.entries.find((each) => each.parts.some((part) => part.lineId === of.id));

describe("lines classify", () => {
  test("puts a line in a category named by its path, as the user's choice, and proposes a rule", async () => {
    const { text, isError, categories } = await classify(fuel.id, "transport > fuel");

    expect(isError, text).toBe(false);
    expect(text).toBe(
      [
        'The line of 2026-10-12, -42.90 EUR, "CB FUELSTOP 0412 RIVERTON", is now in Transport > Fuel (expense). Kept as the user\'s choice: no rule changes it unasked.',
        'To classify lines like it this way from now on, propose this rule to the user: rules {"action":"create","conditions":[{"field":"label","operator":"contains","value":"FUELSTOP"}],"category":"Transport > Fuel","from_correction":true}',
      ].join("\n"),
    );
    expect(entryOf(categories, fuel)).toMatchObject({
      categoryId: fuelCategory.id,
      classifiedBy: "user",
    });
  });

  test("an intermediary's line proposes a rule on who was paid, never on the intermediary", async () => {
    const rows = categoryRows();

    rows.entries.push(entry(paypal, otherExpense));
    rows.lines.push({ id: paypal.id, amountMinor: paypal.amountMinor });

    const { text, isError } = await lines(
      { action: "classify", line: paypal.id, category: "Transport" },
      WITH_PAYPAL,
      writer,
      new Map([[writer.userId, rows]]),
    );

    expect(isError, text).toBe(false);
    expect(text).toContain(
      '"conditions":[{"field":"label","operator":"contains","value":"PAYPAL *PIXELPLAY"}]',
    );
  });

  test("reads a shared name in the line's own kind", async () => {
    const { text, isError, categories } = await classify(salary.id, "Other");

    expect(isError, text).toBe(false);
    expect(entryOf(categories, salary)?.categoryId).toBe(otherIncome.id);
  });

  test("a name alone is the top-level category of that name, the child's is its path", async () => {
    const rows = categoryRows();
    const travel = memoryCategory("expense", "Travel", { position: 3 });
    const leisure = memoryCategory("expense", "Leisure", { position: 4 });
    const leisureTravel = memoryCategory("expense", "Travel", { parentId: leisure.id });

    rows.categories.push(travel, leisure, leisureTravel);

    const categories = new Map([[writer.userId, rows]]);

    const top = await lines(
      { action: "classify", line: fuel.id, category: "Travel" },
      ROWS,
      writer,
      categories,
    );

    expect(top.isError, top.text).toBe(false);
    expect(top.text).toContain("is now in Travel (expense).");
    expect(entryOf(categories.get(writer.userId), fuel)?.categoryId).toBe(travel.id);

    const child = await lines(
      { action: "classify", line: fuel.id, category: "Leisure > Travel" },
      ROWS,
      writer,
      categories,
    );

    expect(child.text).toContain("is now in Leisure > Travel (expense).");
  });

  test("refuses an unknown or archived category, and a held line, saying what to do", async () => {
    const unknown = await classify(fuel.id, "Salary");

    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('No expense category of the user\'s is named "Salary"');
    expect(unknown.text).toContain('A valid call: categories {"action":"list"}');

    const archived = await classify(fuel.id, "Family");

    expect(archived.isError).toBe(true);
    expect(archived.text).toContain('"Family" is archived');
    expect(archived.text.length).toBeLessThan(ERROR_LIMIT);
    expect(entryOf(archived.categories, fuel)?.categoryId).toBe(otherExpense.id);

    const held = await classify(heldCafe.id, "Transport");

    expect(held.isError).toBe(true);
    expect(held.text).toContain("no category to change: it is held for review");
    await expectValidExample(held.text);

    const gone = await classify("not-a-line", "Transport");

    expect(gone.isError).toBe(true);
    expect(gone.text).toContain("Handles come from search");
    await expectValidExample(gone.text);
  });

  test("refuses a read-only token, saying how to get write", async () => {
    const { text, isError, categories } = await classify(fuel.id, "Transport > Fuel", reader);

    expect(isError).toBe(true);
    expect(text).toContain("choose Read and write on Gousset's consent page");
    expect(entryOf(categories, fuel)?.categoryId).toBe(otherExpense.id);
  });

  test("classifies a line as an expense, in the category named of that kind", async () => {
    const categories = new Map([[writer.userId, categoryRows()]]);

    const { text, isError } = await lines(
      { action: "classify", line: fuel.id, kind: "expense", category: "Fuel" },
      ROWS,
      writer,
      categories,
    );

    expect(isError, text).toBe(false);
    expect(text).toContain("is now in Transport > Fuel (expense).");
    expect(entryOf(categories.get(writer.userId), fuel)).toMatchObject({
      categoryId: fuelCategory.id,
      classifiedBy: "user",
    });
  });

  test("with a kind and no category, puts the line in that kind's fallback, as the user's choice", async () => {
    const categories = new Map([[writer.userId, categoryRows()]]);

    const { text, isError } = await lines(
      { action: "classify", line: salary.id, kind: "income" },
      ROWS,
      writer,
      categories,
    );

    expect(isError, text).toBe(false);
    expect(text).toContain("is now in Other (income).");
    expect(entryOf(categories.get(writer.userId), salary)).toMatchObject({
      categoryId: otherIncome.id,
      classifiedBy: "user",
    });

    // Money in is no expense: the kind says what the line is, and must be its own.
    const wrong = await lines(
      { action: "classify", line: salary.id, kind: "expense" },
      ROWS,
      writer,
      categories,
    );

    expect(wrong.isError).toBe(true);
    expect(wrong.text).toContain(
      "This line is an income (money in), not an expense: give kind income",
    );
  });

  test("refuses a category for a transfer: it has none", async () => {
    const { text, isError } = await lines(
      { action: "classify", line: fuel.id, kind: "transfer", category: "Fuel" },
      ROWS,
      writer,
    );

    expect(isError).toBe(true);
    expect(text).toContain("it has no category");
  });

  test("asks for the line and the category", async () => {
    const { text, isError } = await lines({ action: "classify", line: fuel.id }, ROWS, writer);

    expect(isError).toBe(true);
    expect(text).toContain("classify needs the line's handle");
    await expectValidExample(text);
  });
});

const giftCard = account("Gift card", {
  kind: "benefit",
  mode: "balance",
  institution: "Northbank",
});

/** The movement Gousset made of a balance noted on the gift card: no label of its own. */
const movement = line(giftCard.id, "2026-10-31", -9000, "", {
  source: "balance",
  category: {
    id: memoryId(),
    name: "Meal vouchers",
    parentName: "Food",
    kind: "expense",
    icon: null,
    color: null,
  },
});

const KEPT: MemoryLineRows = {
  ...ROWS,
  accounts: [current, livret, otherLivret, brokerage, giftCard],
  lines: [salary, fuel, movement],
};

/** The gift card's side of the fuel line, as Gousset makes it. */
const madeSide: LineTransfer = {
  paired: {
    direction: "out",
    other: {
      id: memoryId(),
      bookedOn: fuel.bookedOn,
      label: fuel.label,
      amount: { minor: 4290, currency: "EUR" },
      account: { id: giftCard.id, name: giftCard.name, institution: giftCard.institution },
      madeByApp: true,
    },
    setAside: false,
    pairedBy: "user",
  },
  candidates: [],
};

/** A pair call on `KEPT` as a writer, the transfers answering each pairing with an account. */
async function pairWithAccount(args: Arguments) {
  const pairings: Array<{ lineId: string; accountId: string }> = [];

  const transfers = Layer.mock(Transfers, {
    ofLine: () => Effect.succeed({ paired: null, candidates: [] }),
    pairWithAccount: (_owner, lineId, accountId) => {
      pairings.push({ lineId, accountId });

      return accountId === giftCard.id
        ? Effect.succeed(madeSide)
        : Effect.fail(new TransferRefused({ reason: "account_kept_by_lines", lineId }));
    },
  });

  const client = await connectInProcess(
    goussetServer,
    { run: onToday(KEPT, new Map(), transfers) },
    writer,
    "2025-11-25",
  );

  const result = await client.callTool({ name: "lines", arguments: args });
  const [first] = result.content ?? [];

  return {
    text: first?.type === "text" ? first.text : "",
    isError: result.isError === true,
    pairings,
  };
}

describe("lines and the accounts kept by their balance", () => {
  test("search and show name a movement of a noted balance, which has no label", async () => {
    const found = await lines({ action: "search", account: "gift card" }, KEPT);

    expect(found.isError, found.text).toBe(false);
    expect(found.text).toContain(
      `- 2026-10-31, Gift card (Northbank): -90.00 EUR, (movement of the noted balance), in Food > Meal vouchers; line: ${movement.id}`,
    );

    const shown = await lines({ action: "show", line: movement.id }, KEPT);

    expect(shown.isError, shown.text).toBe(false);
    expect(shown.text).toContain("Label: (movement of the noted balance)");
    expect(shown.text).toContain("Made by Gousset from a balance the user noted.");
    expect(shown.text).not.toContain("(no label)");
  });

  test("search and show say a change in value for a movement on an investment account (#411)", async () => {
    const plan = account("Index plan", {
      kind: "investment",
      mode: "balance",
      institution: "Northbank",
    });

    const gain = line(plan.id, "2026-10-30", 4120, "", {
      source: "balance",
      category: lineCategory(otherIncome),
    });

    const rows: MemoryLineRows = { ...KEPT, accounts: [plan], lines: [gain] };
    const found = await lines({ action: "search", account: "index plan" }, rows);

    expect(found.isError, found.text).toBe(false);
    expect(found.text).toContain(
      `- 2026-10-30, Index plan (Northbank): 41.20 EUR, (movement of the noted balance), change in value, neither income nor expense; line: ${gain.id}`,
    );

    expect(found.text).not.toContain(", in Other");

    const shown = await lines({ action: "show", line: gain.id }, rows);

    expect(shown.isError, shown.text).toBe(false);
    expect(shown.text).toContain("Change in value:");
    expect(shown.text).not.toContain("Category:");
  });

  test("pairs a line with an account kept by its balance, whose side Gousset makes", async () => {
    const { text, isError, pairings } = await pairWithAccount({
      action: "pair",
      line: fuel.id,
      account: "gift card",
      institution: "Northbank",
    });

    expect(isError, text).toBe(false);
    expect(pairings).toEqual([{ lineId: fuel.id, accountId: giftCard.id }]);
    expect(text).toContain("Paired as a transfer.");
    expect(text).toContain(
      "Transfer to Gift card (Northbank), paired by the user: never counted as spending.",
    );
    expect(text).toContain("made by Gousset as that account's statement does not show it");
    expect(text).toContain(
      "The movements of Gift card (Northbank)'s noted balances leave it out from now on.",
    );
    expect(text).not.toContain(giftCard.id);
  });

  test("refuses an account kept by its lines, saying to pair with its line", async () => {
    const { text, isError } = await pairWithAccount({
      action: "pair",
      line: fuel.id,
      account: "Livret A",
      institution: "Riverside Bank",
    });

    expect(isError).toBe(true);
    expect(text).toContain("That account is kept by its lines");
    expect(text.length).toBeLessThan(ERROR_LIMIT);
  });

  test("refuses to pair a deposit the employer paid, with a valid next step (#530)", async () => {
    const transfers = Layer.mock(Transfers, {
      ofLine: () => Effect.succeed({ paired: null, candidates: [] }),
      pair: (_owner, lineId) =>
        Effect.fail(new TransferRefused({ reason: "employer_deposit", lineId })),
    });

    const client = await connectInProcess(
      goussetServer,
      { run: onToday(ROWS, new Map(), transfers) },
      writer,
      "2025-11-25",
    );

    const result = await client.callTool({
      name: "lines",
      arguments: { action: "pair", line: salary.id, other: fuel.id },
    });

    const [first] = result.content ?? [];
    const text = first?.type === "text" ? first.text : "";

    expect(result.isError).toBe(true);
    expect(text).toContain(`The line ${salary.id} is a deposit the employer paid`);
    expect(text).toContain("never one side of a transfer");
    expect(text).toContain(`{"action":"show","line":"${salary.id}"}`);
    expect(text.length).toBeLessThan(ERROR_LIMIT);
  });

  test("refuses an unknown account, other and account together, and account without a line", async () => {
    const unknown = await pairWithAccount({ action: "pair", line: fuel.id, account: "Joint card" });

    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('No account of the user\'s is named "Joint card"');
    expect(unknown.text).toContain('A valid call: accounts {"action":"list"}');
    expect(unknown.pairings).toEqual([]);

    const wrong: ReadonlyArray<Arguments> = [
      { action: "pair", line: fuel.id, other: salary.id, account: "Gift card" },
      { action: "pair", account: "Gift card" },
    ];

    for (const args of wrong) {
      const refused = await pairWithAccount(args);

      expect(refused.isError).toBe(true);
      expect(refused.text).toContain("account names the other side of one line's transfer");
      expect(refused.text).toContain('"account":"Gift card"}');
      expect(refused.pairings).toEqual([]);
    }
  });
});

// A works council refund (#29): PerksHub, a benefit account, refunds 80.00 of the fuel line's
// expense to the current account. What the database does is tried end to end
// (works-council-refunds.spec); here, what `lines` says and which of the logic's calls it makes.
const perksHub = account("PerksHub", { kind: "benefit", institution: "PerksHub" });
const perksOut = line(perksHub.id, "2026-10-20", -3000, "PERKSHUB REFUND 0042");

const PERKS: MemoryLineRows = {
  ...ROWS,
  accounts: [current, livret, otherLivret, brokerage, perksHub],
  lines: [salary, fuel, perksOut],
};

const fuelPart = {
  lineId: fuel.id,
  bookedOn: fuel.bookedOn,
  label: fuel.label,
  account: { id: current.id, name: current.name, institution: current.institution },
  amount: { minor: 4290, currency: "EUR" },
};

const fuelExpense: FundedExpense = {
  id: memoryId(),
  happenedOn: fuel.bookedOn,
  category: lineCategory(otherExpense),
  net: { minor: 4290, currency: "EUR" },
  line: fuelPart,
};

const fundedFuel: Expense = {
  id: fuelExpense.id,
  kind: "expense",
  happenedOn: fuel.bookedOn,
  category: lineCategory(otherExpense),
  classifiedBy: "default",
  payments: [fuelPart],
  refunds: [],
  net: { minor: 4290, currency: "EUR" },
  fundings: [
    {
      outLineId: perksOut.id,
      inLineId: memoryId(),
      bookedOn: perksOut.bookedOn,
      label: perksOut.label,
      amount: { minor: 3000, currency: "EUR" },
      account: { id: perksHub.id, name: perksHub.name, institution: perksHub.institution },
    },
  ],
  funded: { minor: 3000, currency: "EUR" },
  subjects: [],
};

/**
 * A call on `PERKS` as a writer, the logic answering as a works council refund's side would; or,
 * with `ownMoney`, as the user's own money taken back from the card (#273).
 */
async function refundCall(args: Arguments, funded = false, ownMoney = false) {
  const calls: Array<string> = [];

  const expenses = Layer.mock(Expenses, {
    ofLine: (_owner, lineId) =>
      Effect.succeed({
        expenses: [],
        role: null,
        proposals: [],
        maybeRefund: false,
        funding:
          lineId === perksOut.id
            ? {
                funds: funded ? fuelExpense : null,
                candidates: funded ? [] : [fuelExpense],
                ownMoney,
              }
            : null,
      }),
    link: (_owner, lineId) => Effect.fail(new LinkRefused({ reason: "transfer", lineId })),
    fund: (_owner, transferLineId, expenseLineId) => {
      calls.push(`fund ${transferLineId} ${expenseLineId}`);

      return expenseLineId === fuel.id
        ? Effect.succeed(fundedFuel)
        : Effect.fail(new FundRefused({ reason: "over_cost", lineId: expenseLineId }));
    },
    unlink: (_owner, lineId) => Effect.fail(new NotLinked({ lineId })),
    unfund: (_owner, transferLineId) => {
      calls.push(`unfund ${transferLineId}`);

      return Effect.succeed({
        expenses: [],
        role: null,
        proposals: [],
        maybeRefund: false,
        funding: null,
      });
    },
  });

  const client = await connectInProcess(
    goussetServer,
    { run: onToday(PERKS, new Map(), NO_TRANSFER, expenses) },
    writer,
    "2025-11-25",
  );

  const result = await client.callTool({ name: "lines", arguments: args });
  const [first] = result.content ?? [];

  return {
    text: first?.type === "text" ? first.text : "",
    isError: result.isError === true,
    calls,
  };
}

describe("lines and works council refunds", () => {
  test("show offers a refund's side the expenses it may fund, with the call that funds one", async () => {
    const { text, isError } = await refundCall({ action: "show", line: perksOut.id });

    expect(isError, text).toBe(false);
    expect(text).toContain("A works council refund (a transfer from a benefit account)");
    expect(text).toContain(
      `- the expense of 2026-10-12 in Other, costing 42.90 EUR, paid by 42.90 EUR on 2026-10-12, Current account (Riverside Bank), "CB FUELSTOP 0412 RIVERTON"; line: ${fuel.id}`,
    );
    expect(writtenCall(text, "Fund one with: ")).toEqual({
      action: "link",
      line: perksOut.id,
      into: fuel.id,
    });

    const funding = await refundCall({ action: "show", line: perksOut.id }, true);

    expect(funding.text).toContain("A works council refund: it funds the expense of 2026-10-12");
    expect(writtenCall(funding.text, "To unfund it: ")).toEqual({
      action: "unlink",
      line: perksOut.id,
    });
  });

  test("link with a refund's side funds the expense, which keeps its cost; unlink unfunds", async () => {
    const funded = await refundCall({ action: "link", line: perksOut.id, into: fuel.id });

    expect(funded.isError, funded.text).toBe(false);
    expect(funded.calls).toEqual([`fund ${perksOut.id} ${fuel.id}`]);
    expect(funded.text).toContain("which keeps its cost of 42.90 EUR");
    expect(funded.text).toContain(
      `- 30.00 EUR on 2026-10-20 from PerksHub (PerksHub), "PERKSHUB REFUND 0042"; line: ${perksOut.id}`,
    );

    const unfunded = await refundCall({ action: "unlink", line: perksOut.id });

    expect(unfunded.isError, unfunded.text).toBe(false);
    expect(unfunded.calls).toEqual([`unfund ${perksOut.id}`]);
    expect(unfunded.text).toContain("Unfunded: the line stays a side of its transfer");
  });

  test("show of the user's own money taken back proposes nothing, but says how to fund", async () => {
    const { text, isError } = await refundCall({ action: "show", line: perksOut.id }, false, true);

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "The user's own money taken back from a benefit account, which its top-ups cover: a transfer, no works council refund, so no expense is proposed.",
    );
    expect(text).not.toContain("works council refund (a transfer");
    expect(text).not.toContain(fuel.label);
    expect(writtenCall(text, "Should it fund one after all, the user says which: ")).toEqual({
      action: "link",
      line: perksOut.id,
      into: "<a payment's handle>",
    });
  });

  test("refuses a funding past the expense's cost, with a valid call", async () => {
    const refused = await refundCall({ action: "link", line: perksOut.id, into: salary.id });

    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("would fund more than the expense");
    await expectValidExample(refused.text, PERKS);
  });
});

// Maybe a refund (#208): a 90.00 purchase at PixelPlay, then 30.00 coming back from it, not answered
// yet. What the database does is tried end to end (maybe-refund-mcp.spec); here, what `lines` says
// and which of the logic's calls it makes.
const pixelplay = line(current.id, "2026-10-03", -9000, "CARD PIXELPLAY STORE");

const pixelBack = line(current.id, "2026-10-04", 3000, "CARD PIXELPLAY STORE", {
  category: lineCategory(otherIncome),
  classifiedBy: "default",
  maybeRefund: true,
});

const PIXEL: MemoryLineRows = { ...ROWS, lines: [salary, fuel, pixelplay, pixelBack] };

const pixelProposal = {
  line: {
    lineId: pixelplay.id,
    bookedOn: pixelplay.bookedOn,
    label: pixelplay.label,
    account: { id: current.id, name: current.name, institution: current.institution },
    amount: { minor: 9000, currency: "EUR" },
  },
  category: lineCategory(otherExpense),
  net: { minor: 9000, currency: "EUR" },
  together: [],
};

const pixelIncome: Expense = {
  id: memoryId(),
  kind: "income",
  happenedOn: pixelBack.bookedOn,
  category: lineCategory(otherIncome),
  classifiedBy: "default",
  payments: [
    {
      ...pixelProposal.line,
      lineId: pixelBack.id,
      bookedOn: pixelBack.bookedOn,
      amount: { minor: 3000, currency: "EUR" },
    },
  ],
  refunds: [],
  net: { minor: 3000, currency: "EUR" },
  fundings: [],
  funded: { minor: 0, currency: "EUR" },
  subjects: [],
};

/** A call on `PIXEL`, the logic answering as for a line that may be a refund; `rule`: a rule's. */
async function pixelCall(args: Arguments, caller = writer, rule = false) {
  const calls: Array<string> = [];

  const ofLine = (lineId: string): LineExpenses => ({
    expenses: lineId === pixelBack.id ? [pixelIncome] : [],
    role: lineId === pixelBack.id ? "payment" : null,
    proposals: lineId === pixelBack.id ? [pixelProposal] : [],
    maybeRefund: lineId === pixelBack.id && !rule,
    funding: null,
  });

  const expenses = Layer.mock(Expenses, {
    ofLine: (_owner, lineId) => Effect.succeed(ofLine(lineId)),
    refuseRefund: (_owner, lineId) => {
      calls.push(`refuse ${lineId}`);

      return lineId === pixelBack.id
        ? Effect.succeed({ ...ofLine(lineId), proposals: [], maybeRefund: false })
        : Effect.fail(new RefundNotProposed({ lineId }));
    },
  });

  const client = await connectInProcess(
    goussetServer,
    { run: onToday(PIXEL, new Map(), NO_TRANSFER, expenses) },
    caller,
    "2025-11-25",
  );

  const result = await client.callTool({ name: "lines", arguments: args });
  const [first] = result.content ?? [];

  return {
    text: first?.type === "text" ? first.text : "",
    isError: result.isError === true,
    calls,
  };
}

describe("lines and maybe refunds", () => {
  test("search flags a line that may be a refund, and only that one", async () => {
    const { text, isError } = await pixelCall({ action: "search", text: "pixelplay" });

    expect(isError, text).toBe(false);
    expect(text).toContain(
      `- 2026-10-04, Current account (Riverside Bank): 30.00 EUR, "CARD PIXELPLAY STORE", in Other, maybe a refund, not counted as income until the user answers; line: ${pixelBack.id}`,
    );
    expect(text).toContain(
      `- 2026-10-03, Current account (Riverside Bank): -90.00 EUR, "CARD PIXELPLAY STORE"; line: ${pixelplay.id}`,
    );
    expect(handlesOf(text)).toEqual([pixelBack.id, pixelplay.id]);
  });

  test("show says it is no income until answered, and writes both answers", async () => {
    const { text, isError } = await pixelCall({ action: "show", line: pixelBack.id }, reader);

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "Maybe a refund: this line may cancel all or part of an expense (a purchase cancelled, an order returned). Never applied unasked: the user confirms or refuses. Not counted as income until the user answers: confirmed, it is linked as a refund; refused, it is an ordinary income.",
    );
    expect(text).toContain(
      `- 90.00 EUR on 2026-10-03, Current account (Riverside Bank), "CARD PIXELPLAY STORE"; line: ${pixelplay.id}, in Other, costing 90.00 EUR`,
    );
    expect(writtenCall(text, "Confirm one with: ")).toEqual({
      action: "link",
      line: pixelBack.id,
      into: pixelplay.id,
    });
    expect(writtenCall(text, "If it is no refund: ")).toEqual({
      action: "refuse_refund",
      line: pixelBack.id,
    });
  });

  test("show of a rule's line keeps its proposals, but never says it is no income", async () => {
    const { text } = await pixelCall({ action: "show", line: pixelBack.id }, reader, true);

    expect(text).toContain("Maybe a refund: this line may cancel all or part of an expense");
    expect(text).not.toContain("Not counted as income");
    expect(writtenCall(text, "If it is no refund: ")).toEqual({
      action: "refuse_refund",
      line: pixelBack.id,
    });
  });

  test("refuse_refund makes it an ordinary income, never proposed again", async () => {
    const { text, isError, calls } = await pixelCall({
      action: "refuse_refund",
      line: pixelBack.id,
    });

    expect(isError, text).toBe(false);
    expect(calls).toEqual([`refuse ${pixelBack.id}`]);
    expect(text).toContain(
      'No refund: the line of 2026-10-04, 30.00 EUR, "CARD PIXELPLAY STORE", is an ordinary income now, in Other: counted as received in its month. It will not be proposed as a refund again.',
    );
    expect(writtenCall(text, "Should it be a refund after all, link it by hand: ")).toEqual({
      action: "link",
      line: pixelBack.id,
      into: "<a payment's handle>",
    });
  });

  test("refuse_refund refuses a line with no refund proposed, saying what to do with a valid call", async () => {
    const { text, isError } = await pixelCall({ action: "refuse_refund", line: pixelplay.id });

    expect(isError).toBe(true);
    expect(text).toContain("No refund is proposed for the line");
    expect(writtenCall(text, "A valid call: ")).toEqual({ action: "show", line: pixelplay.id });
    await expectValidExample(text, PIXEL);
  });

  test("refuse_refund refuses an unknown handle and a missing one, with a valid call", async () => {
    const wrong: ReadonlyArray<Arguments> = [
      { action: "refuse_refund", line: "not-a-line" },
      { action: "refuse_refund" },
    ];

    for (const args of wrong) {
      const { text, isError, calls } = await pixelCall(args);

      expect(isError, text).toBe(true);
      expect(calls).toEqual([]);
      await expectValidExample(text, PIXEL);
    }
  });

  test("refuse_refund needs the write scope, and says how to get it", async () => {
    const { text, isError, calls } = await pixelCall(
      { action: "refuse_refund", line: pixelBack.id },
      reader,
    );

    expect(isError).toBe(true);
    expect(text).toContain("choose Read and write on Gousset's consent page");
    expect(calls).toEqual([]);
  });
});

describe("the lines tool", () => {
  test("pairs, classifies and unpairs only with the write scope, and says how to get it", async () => {
    for (const action of ["pair", "classify", "unpair"]) {
      const { text, isError } = await lines({ action, line: salary.id, kind: "transfer" });

      expect(isError, action).toBe(true);
      expect(text, action).toContain("choose Read and write on Gousset's consent page");
    }
  });

  test("writes categories and transfers, and says so, in the fixed order", async () => {
    const client = await connectInProcess(
      goussetServer,
      { run: onToday(ROWS) },
      reader,
      "2026-07-28",
    );

    const { tools } = await client.listTools();
    const tool = tools.find((each) => each.name === "lines");

    expect(tools.map((each) => each.name)).toEqual([
      "month",
      "imports",
      "accounts",
      "data",
      "lines",
      "merchants",
      "categories",
      "rules",
      "review",
      "subjects",
      "investments",
      "planned",
    ]);
    expect(tool?.title).toBe("Lines");

    // classify and to_review, as they are: what a caller needs to call them right, in the
    // description or, since #329, in the help of each action and field.
    const description = tool?.description ?? "";

    const topics = [
      "search",
      "show",
      "pair",
      "classify",
      "unpair",
      "link",
      "unlink",
      "split",
      "refuse_refund",
      "delete_receipt",
      "to_review",
      "category",
      "kind",
    ];

    const answers = await Promise.all(
      topics.map((about) =>
        client.callTool({ name: "lines", arguments: { action: "help", about } }),
      ),
    );

    const said = [
      description,
      ...answers.flatMap((answer) =>
        (answer.content ?? []).map((part) => (part.type === "text" ? part.text : "")),
      ),
    ].join("\n");

    for (const text of [
      '"transfer", "expense" or "income"',
      'its one child; "Parent > Child" names a child',
      "Without `category`, the kind's fallback",
      "every counted line still classified by default",
      "held, discarded or of no amount",
      "unpair it first",
      "split across several",
      "an archived category",
      "an unknown or ambiguous category name",
      '{"action":"classify","line":"<a handle search gave>","kind":"expense","category":"Groceries > Bakery"}',
      '{"action":"pair","line":"<a handle search gave>","account":"Gift card"}',
    ]) {
      expect(said, text).toContain(text);
    }

    // refuse_refund (#208), in its help since #329.
    expect(said).toContain(
      "refuse_refund: a line coming back that show proposes as a refund is none",
    );

    expect(description).not.toContain("(Other)");
    expect(tool?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
  });
});

// A loan's schedule splits the line that pays an instalment (#286): `show` says how, from what the
// database reads (the memory store keeps no schedule; tried end to end, loan-schedule-mcp.spec).
const inEuros = (minor: number) => ({ minor, currency: "EUR" });

describe("a line paying a loan's instalment, in words", () => {
  test("says the loan, the day due, its expense and the capital set aside", () => {
    const text = instalmentText({
      loan: { id: "home-loan", name: "Home loan", institution: "Riverside Bank" },
      dueOn: "2026-03-10",
      interest: inEuros(20_700),
      insurance: inEuros(2500),
      capital: inEuros(40_800),
    });

    expect(text).toEqual([
      "Pays the instalment of Home loan (Riverside Bank) due 2026-03-10: interest 207.00 EUR, insurance 25.00 EUR (its expense), capital 408.00 EUR (the debt going down, set aside).",
    ]);
  });

  test("says nothing of a line that pays none", () => {
    expect(instalmentText(null)).toEqual([]);
    expect(instalmentText(undefined)).toEqual([]);
  });
});

// A line that paid a planned payment's occurrence (#279) names it in one short line (tried end to
// end, planned-matching.spec).
describe("a line paying a planned occurrence, in words", () => {
  test("names the planned payment and the occurrence's day", () => {
    expect(
      plannedText({
        payment: {
          id: "phone",
          name: "Phone - Mobileco",
          kind: "expense",
          amountMinor: 999,
          tolerance: { kind: "exact" },
        },
        occursOn: "2026-03-01",
        dueOn: "2026-03-02",
        byUser: false,
      }),
    ).toEqual(["Pays Phone - Mobileco, planned on 2026-03-01."]);

    expect(
      plannedText({
        payment: {
          id: "phone",
          name: "Phone - Mobileco",
          kind: "expense",
          amountMinor: 999,
          tolerance: { kind: "exact" },
        },
        occursOn: "2026-03-01",
        dueOn: "2026-03-02",
        byUser: true,
      }),
    ).toEqual(["Pays Phone - Mobileco, planned on 2026-03-01 (linked by hand)."]);
  });

  test("says nothing of a line that pays none", () => {
    expect(plannedText(null)).toEqual([]);
  });
});

describe("lines search, a line that pays a planned payment (#454)", () => {
  const phone = line(current.id, "2026-11-02", -999, "PRLV MOBILECO", {
    planned: {
      payment: {
        id: memoryId(),
        name: "Phone - Mobileco",
        kind: "expense",
        amountMinor: 999,
        tolerance: { kind: "exact" },
      },
      // Its own day is a Sunday; it is due the Monday after.
      occursOn: "2026-11-01",
      dueOn: "2026-11-02",
      byUser: false,
    },
  });

  const groceries = line(current.id, "2026-11-03", -4210, "CB GREENMARKET");

  const ROWS_PAID: MemoryLineRows = { accounts: [current], lines: [phone, groceries] };

  test("names the planned payment and its due day on that line alone", async () => {
    const { text, isError } = await lines({ action: "search" }, ROWS_PAID);

    expect(isError, text).toBe(false);

    const written = text.split("\n").filter((each) => each.startsWith("- "));

    expect(written).toHaveLength(2);
    expect(written[0]).not.toContain("pays ");
    expect(written[1]).toContain(`; pays Phone - Mobileco (2026-11-02); line: ${phone.id}`);
    // The handle stays where it is read.
    expect(handlesOf(text)).toEqual([groceries.id, phone.id]);
  });
});

describe("lines search, a trade's cash line (#455)", () => {
  const FUND = "EXAMPLE WORLD INDEX UCITS ETF - Acc EUR ACC";
  const pea = account("PEA", { kind: "investment", envelope: "pea", institution: "Northbroker" });
  const security = { id: memoryId(), name: FUND };
  const broker = null;

  const purchase = line(pea.id, "2026-03-12", -12_200, FUND, {
    trade: { kind: "purchase", quantity: "20", security, broker },
  });

  const sale = line(pea.id, "2026-03-13", 3050, "VTE CPT EXAMPLE", {
    trade: { kind: "sale", quantity: "5", security, broker },
  });

  const dividend = line(pea.id, "2026-03-14", 840, "COUPONS EXAMPLE", {
    trade: { kind: "dividend", quantity: null, security, broker },
  });

  const fundFee = line(pea.id, "2026-03-15", -100, "FRAIS", {
    trade: { kind: "fee", quantity: null, security, broker },
  });

  const custody = line(pea.id, "2026-03-16", -200, "DROITS DE GARDE", {
    trade: { kind: "fee", quantity: null, security: null, broker },
  });

  const ROWS_TRADED: MemoryLineRows = {
    accounts: [pea],
    lines: [purchase, sale, dividend, fundFee, custody],
  };

  test("writes the operation in place of the label, and that it counts in no month", async () => {
    const { text, isError } = await lines({ action: "search" }, ROWS_TRADED);

    expect(isError, text).toBe(false);

    const written = (id: string) => text.split("\n").find((each) => each.endsWith(id)) ?? "";
    const counted = "(operation, counts in no month)";

    expect(written(purchase.id)).toContain(`purchase of 20 ${FUND} ${counted}; line: `);
    expect(written(sale.id)).toContain(`sale of 5 ${FUND} ${counted}; line: `);
    expect(written(dividend.id)).toContain(`dividend of ${FUND} ${counted}; line: `);
    expect(written(fundFee.id)).toContain(`fee on ${FUND} ${counted}; line: `);
    expect(written(custody.id)).toContain(`fee ${counted}; line: `);
    // The broker's own text gives way; `show` still has it.
    expect(text).not.toContain("VTE CPT EXAMPLE");
  });

  test("`show` says the same, beside the label", async () => {
    const { text, isError } = await lines({ action: "show", line: sale.id }, ROWS_TRADED);

    expect(isError, text).toBe(false);
    expect(text).toContain(`Label: "VTE CPT EXAMPLE"`);
    expect(text).toContain(`Investment: sale of 5 ${FUND} (operation, counts in no month).`);
  });
});

// The user's own words on a line (#457).
const games = line(current.id, "2026-11-08", -2998, "CARTE 11/06 STEAMSHOP", {
  note: "Skyforge + Tide Runner",
  category: lineCategory(otherExpense),
});

const thrown = line(current.id, "2026-11-09", -100, "CB THROWN", { state: "discarded" });

const WITH_NOTE: MemoryLineRows = { accounts: [current], lines: [games, thrown] };

/** A client of `lines` as a writer, its calls sharing one store. */
async function noteClient() {
  const expenses = Layer.mock(Expenses, {
    ofLine: () =>
      Effect.succeed({
        expenses: [],
        role: null,
        proposals: [],
        maybeRefund: false,
        funding: null,
      }),
  });

  const client = await connectInProcess(
    goussetServer,
    { run: onToday(WITH_NOTE, new Map(), NO_TRANSFER, expenses) },
    writer,
    "2025-11-25",
  );

  return async (args: Arguments) => {
    const result = await client.callTool({ name: "lines", arguments: args });
    const [first] = result.content ?? [];

    return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
  };
}

describe("lines and the user's note", () => {
  test("search finds it and writes it before the handle; show gives it", async () => {
    const lines = await noteClient();
    const found = await lines({ action: "search", text: "skyforge" });

    expect(found.text).toContain('note "Skyforge + Tide Runner"');
    expect(found.text).toContain(`; line: ${games.id}`);

    const shown = await lines({ action: "show", line: games.id });

    expect(shown.text).toContain("\nNote: Skyforge + Tide Runner");
  });

  test("note writes the words on that line and says what it replaced", async () => {
    const lines = await noteClient();
    const { text, isError } = await lines({ action: "note", line: games.id, note: "two games" });

    expect(isError, text).toBe(false);
    expect(text).toContain("Noted: two games");
    expect(text).toContain('It replaces "Skyforge + Tide Runner".');
  });

  test('note with "" removes it', async () => {
    const lines = await noteClient();
    const { text, isError } = await lines({ action: "note", line: games.id, note: "" });

    expect(isError, text).toBe(false);
    expect(text).toContain('Note removed. It read "Skyforge + Tide Runner".');
  });

  test("note refuses no note, a note too long and a line thrown away, saying what to do", async () => {
    const lines = await noteClient();

    const refusals = [
      [{ action: "note", line: games.id }, "needs the line's handle and note"],
      [{ action: "note", line: games.id, note: "x".repeat(501) }, "500 characters at most"],
      [{ action: "note", line: thrown.id, note: "x" }, "has the handle"],
    ] as const;

    for (const [args, words] of refusals) {
      const { text, isError } = await lines(args);

      expect(isError, text).toBe(true);
      expect(text).toContain(words);
      expect(text).toContain('"action":');
      expect(text.length).toBeLessThan(ERROR_LIMIT);
    }
  });
});

describe("lines search, a deposit's or a withdrawal's cash line (#482)", () => {
  const pea = account("PEA", { kind: "investment", envelope: "pea", institution: "Northbroker" });
  const other = { id: memoryId(), name: "Everyday account", institution: null };

  const deposit = line(pea.id, "2026-03-02", 30_000, "", {
    cashMove: { kind: "deposit", broker: null, other },
  });

  const withdrawal = line(pea.id, "2026-03-09", -5000, "", {
    cashMove: { kind: "withdrawal", broker: null, other: null },
  });

  const ROWS_MOVED: MemoryLineRows = { accounts: [pea], lines: [deposit, withdrawal] };

  test("writes the operation in place of the label, with its transfer or that it has none", async () => {
    const { text, isError } = await lines({ action: "search" }, ROWS_MOVED);

    expect(isError, text).toBe(false);

    const written = (id: string) => text.split("\n").find((each) => each.endsWith(id)) ?? "";

    expect(written(deposit.id)).toContain("deposit (operation), transfer from Everyday account");
    expect(written(withdrawal.id)).toContain("withdrawal (operation), no transfer paired yet");
    expect(text).not.toContain("(no label)");
  });

  test("`show` says the same, beside the label", async () => {
    const { text, isError } = await lines({ action: "show", line: withdrawal.id }, ROWS_MOVED);

    expect(isError, text).toBe(false);
    expect(text).toContain("Label: (no label)");
    expect(text).toContain("Investment: withdrawal (operation), no transfer paired yet.");
  });
});

describe("lines search and show, a transfer's side on any account (#557)", () => {
  const savings = account("Stock savings plan");
  const out = { id: memoryId(), name: "Stock savings plan", institution: null };
  const into = { id: memoryId(), name: "Everyday account", institution: null };

  const sent = line(current.id, "2026-11-03", -20_000, "TRANSFER TO PEA 0000000000000", {
    transfer: { direction: "to", other: out },
  });

  const received = line(savings.id, "2026-11-03", 20_000, "TRANSFER FROM EVERYDAY", {
    transfer: { direction: "from", other: into },
  });

  const ROWS_PAIRED: MemoryLineRows = { accounts: [current, savings], lines: [sent, received] };

  test("writes `transfer to` or `transfer from` the other account in place of the category", async () => {
    const { text, isError } = await lines({ action: "search" }, ROWS_PAIRED);

    expect(isError, text).toBe(false);

    const written = (id: string) => text.split("\n").find((each) => each.endsWith(id)) ?? "";

    expect(written(sent.id)).toContain(", transfer to Stock savings plan");
    expect(written(received.id)).toContain(", transfer from Everyday account");
    expect(written(sent.id)).not.toContain(", in ");
  });

  test("`show` says it beside the category's place", async () => {
    const { text, isError } = await lines({ action: "show", line: sent.id }, ROWS_PAIRED);

    expect(isError, text).toBe(false);
    expect(text).toContain("Category: transfer to Stock savings plan");
  });
});
