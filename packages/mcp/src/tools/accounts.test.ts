import {
  DataExport,
  Expenses,
  HandPrices,
  ImportProfiles,
  Imports,
  Institutions,
  Investments,
  Merchants,
  MonthFacts,
  PlannedFacts,
  ReceiptStorage,
  RuleJobs,
  Subscriptions,
  Transfers,
  memoryAccountStore,
  memoryCategoryStore,
  memoryId,
  memoryLineStore,
  positionOf,
  positionReturns,
} from "@gousset/core";
import type {
  AccountRecord,
  LoanSchedule,
  MemoryLine,
  MemoryLineDetail,
  MemoryLineRows,
  MemoryRows,
  PositionRead,
  PositionValue,
  ScheduledInstalment,
} from "@gousset/core";
import { UserData } from "@gousset/db/user-data";
import type { Client } from "@modelcontextprotocol/client";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, test } from "vite-plus/test";

import { goussetServer } from "../gousset";
import type { GoussetServices } from "../gousset";
import { ERROR_LIMIT, RESULT_LIMIT } from "../results";
import { connectInProcess } from "../test-client";
import type { Runner } from "../tool";
import { aroundText, capitalOwedText, instalmentsText, scheduleText } from "./accounts";

// The accounts tool through the official client, on an in-memory store of made-up accounts.

const TODAY = "2026-11-23";
const reader = { userId: "ada", canWrite: false, currency: "EUR" };
const writer = { userId: "ada", canWrite: true, currency: "EUR" };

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
  expiresOn: string | null = null,
): MemoryLine {
  return {
    id: memoryId(),
    accountId,
    bookedOn,
    valueOn: null,
    amountMinor,
    label,
    memo: null,
    counterpartyName: null,
    expiresOn,
  };
}

const current = account("Current account", { openingBalanceMinor: 184_250 });

const livret = account("Livret A", {
  kind: "savings",
  envelope: "livret_a",
  openingBalanceMinor: 1_250_000,
});

const otherLivret = account("Livret A", {
  kind: "savings",
  envelope: "livret_a",
  institution: "Northbank",
});

const meal = account("MealCard", { kind: "benefit", institution: "MealCard" });

const brokerage = account("US brokerage", {
  kind: "investment",
  currency: "USD",
  institution: "Harbor Securities",
});

const loan = account("Mortgage", {
  kind: "loan",
  mode: "balance",
  openingBalanceMinor: -15_000_000,
});

const closed = account("Old savings", {
  kind: "savings",
  closedOn: "2025-06-30",
  openingBalanceMinor: 1234,
});

const ROWS: MemoryRows = {
  accounts: [current, livret, otherLivret, meal, brokerage, loan, closed],
  lines: [
    line(current.id, "2026-10-01", 250_000, "SALARY EXAMPLE CORP"),
    line(current.id, "2026-10-12", -4146, "CB FUELSTOP 0412 RIVERTON"),
    line(current.id, "2026-11-03", -2380, "CB CORNER CAFE"),
    line(meal.id, "2026-11-02", 18_000, "MEALCARD CREDIT"),
    line(brokerage.id, "2026-10-05", 100_000, "DEPOSIT"),
  ],
  balances: [
    { accountId: current.id, day: "2026-10-31", minor: 430_104, source: "statement" },
    // The bank says 7.50 EUR more than the lines Gousset has: a line is missing.
    { accountId: livret.id, day: "2026-10-31", minor: 1_250_750, source: "statement" },
    { accountId: loan.id, day: "2026-10-31", minor: -14_950_000, source: "noted" },
  ],
  imports: [{ accountId: current.id, status: "done", periodTo: "2026-10-31" }],
};

/** An investment account's open position, as the core reads it: what `Investments` gives. */
type Held = { readonly accountId: string; readonly position: PositionRead };

/**
 * `lineRows`: the lines a search finds, where a noted balance's movement is looked for; `held`: the
 * investment accounts' positions (#491).
 */
function onToday(
  rows: MemoryRows,
  lineRows: MemoryLineRows = {},
  held: ReadonlyArray<Held> = [],
): Runner<GoussetServices> {
  const layer = Layer.mergeAll(
    memoryAccountStore(new Map([[reader.userId, rows]])),
    // accounts never reaches the imports nor the export.
    memoryLineStore(new Map([[reader.userId, lineRows]])),
    memoryCategoryStore(),
    Layer.mock(Imports, {}),
    Layer.mock(ImportProfiles, {}),
    Layer.mock(DataExport, {}),
    Layer.mock(Merchants, {}),
    Layer.mock(Transfers, {}),
    Layer.mock(Expenses, {}),
    Layer.mock(UserData, {}),
    Layer.mock(RuleJobs, {}),
    Layer.mock(Subscriptions, {}),
    Layer.mock(MonthFacts, {}),
    Layer.mock(PlannedFacts, {}),
    Layer.mock(Investments, { positions: () => Effect.succeed(held) }),
    Layer.mock(HandPrices, {}),
    Layer.mock(ReceiptStorage, {}),
    // The banks' own actions are tried in accounts-writes.test.ts.
    Layer.mock(Institutions, {}),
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

/** 2000 lines of one account, over ten months, with one label. */
function busyLines(accountId: string, label: string): ReadonlyArray<MemoryLine> {
  return Array.from({ length: 2000 }, (_, index) =>
    line(
      accountId,
      `2026-${String(1 + (index % 10)).padStart(2, "0")}-15`,
      -(index + 1) * 100,
      label,
    ),
  );
}

async function client(rows: MemoryRows = ROWS, held: ReadonlyArray<Held> = []): Promise<Client> {
  return connectInProcess(goussetServer, { run: onToday(rows, {}, held) }, reader, "2025-11-25");
}

async function accounts(
  args: { [key: string]: string | number },
  rows: MemoryRows = ROWS,
  held: ReadonlyArray<Held> = [],
) {
  const result = await (await client(rows, held)).callTool({ name: "accounts", arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

/** Each shown line's own amount (unique in `busyLines`), as `showText` writes it. */
function amountsOf(text: string): Array<string> {
  return [...text.matchAll(/: (-[\d,.]+ EUR),/g)].map((match) => match[1] ?? "");
}

describe("accounts list", () => {
  test("gives every group in order, its accounts and its totals per currency, closed apart", async () => {
    const { text, isError } = await accounts({ action: "list" });

    expect(isError).toBe(false);
    expect(text).toContain(`balances at the end of ${TODAY}`);

    const available = text.indexOf("Available:");
    const restricted = text.indexOf("Restricted:");
    const invested = text.indexOf("Savings and investments:");
    const owed = text.indexOf("Owed:");

    expect(available).toBeGreaterThanOrEqual(0);
    expect(restricted).toBeGreaterThan(available);
    expect(invested).toBeGreaterThan(restricted);
    expect(owed).toBeGreaterThan(invested);
    expect(text).toContain(
      "- Current account (Riverside Bank), current account: 4,277.24 EUR; statements until 2026-10-31.",
    );
    expect(text).toContain("Total: 4,277.24 EUR");
    expect(text).toContain("- MealCard (MealCard), benefit account: 180.00 EUR; no statement yet.");
    // Savings and investments: euros and dollars, each totalled apart.
    expect(text).toContain("Totals per currency, not converted: 12,500.00 EUR; 1,000.00 USD");
    expect(text).toContain(
      "- Mortgage (Riverside Bank), loan, kept by a noted balance: -149,500.00 EUR; no statement yet.",
    );
    expect(text).toContain("Closed accounts, out of the totals:");
    expect(text).toContain(
      "- Old savings (Riverside Bank), savings account, closed on 2025-06-30: 12.34 EUR.",
    );
    expect(text).not.toContain(current.id);
  });

  test("says when the user has no account yet", async () => {
    const { text, isError } = await accounts({ action: "list" }, {});

    expect(isError).toBe(false);
    expect(text).toBe("The user has no account in Gousset yet.");
  });
});

/** A position's value at a price entered by hand today, in euros. */
const priced = (minor: number): PositionValue => ({
  value: { minor, currency: "EUR" },
  price: { value: "1", currency: "EUR" },
  day: TODAY,
  origin: "entered",
  stale: false,
});

// Issue #491: an investment account counts at its value, its open positions at their latest
// prices with its cash, as the investments page reads it (`accountTotal`), not at its cash alone.
// The issue's invented example: Northbank PEA, cash 52.14 EUR, World Index ETF 8,791.92 EUR and
// Emerging Markets ETF 304.75 EUR, beside a Livret A of 18,250.00 EUR.
describe("an investment account's value", () => {
  const savings = account("Livret A", {
    kind: "savings",
    envelope: "livret_a",
    openingBalanceMinor: 1_825_000,
  });

  const pea = account("Northbank PEA", {
    kind: "investment",
    envelope: "pea",
    institution: "Northbank",
    openingBalanceMinor: 5214,
  });

  const rows: MemoryRows = { accounts: [savings, pea] };

  /** A position of the PEA's, held at `value`. */
  const holding = (name: string, isin: string, value: PositionValue): Held => ({
    accountId: pea.id,
    position: {
      security: { id: memoryId(), isin, name, currency: "EUR" },
      quantity: "10",
      averageCost: { value: "80", currency: "EUR" },
      cost: { minor: 80_000, currency: "EUR" },
      incomplete: false,
      open: true,
      value,
      returns: positionReturns({
        operations: [],
        position: positionOf([]),
        value,
        currency: "EUR",
        day: TODAY,
      }),
    },
  });

  const world = holding("World Index ETF", "XX0000000002", priced(879_192));
  const emerging = holding("Emerging Markets ETF", "XX0000000010", priced(30_475));

  test("counts its positions' value with its cash, in its row and its group's total", async () => {
    const { text, isError } = await accounts({ action: "list" }, rows, [world, emerging]);

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "- Northbank PEA (Northbank), PEA: 9,148.81 EUR, its positions at their latest prices with its cash of 52.14 EUR; no statement yet.",
    );
    expect(text).toContain("Total: 27,398.81 EUR.");
  });

  test("show gives the same value as the page, not its cash alone", async () => {
    const { text, isError } = await accounts({ action: "show", name: "Northbank PEA" }, rows, [
      world,
      emerging,
    ]);

    expect(isError, text).toBe(false);
    expect(text).toContain(
      `Value at the end of ${TODAY}: 9,148.81 EUR, its positions at their latest prices with its cash of 52.14 EUR; no statement yet.`,
    );
    expect(text).not.toContain("Balance at the end of");
  });

  test("a closed PEA leaves on it its positions' value with its cash (#509)", async () => {
    const closedPea = { ...pea, closedOn: "2026-11-07" };

    const { text, isError } = await accounts(
      { action: "show", name: "Northbank PEA" },
      { accounts: [savings, closedPea] },
      [world, emerging],
    );

    expect(isError, text).toBe(false);
    expect(text).toContain("Left on it: 9,148.81 EUR, and no transfer out of it was found");
  });

  test("show says the value is unknown, as list does, when a position has no price", async () => {
    const unpriced = holding("Emerging Markets ETF", "XX0000000010", { none: "noPriceYet" });

    const { text, isError } = await accounts({ action: "show", name: "Northbank PEA" }, rows, [
      world,
      unpriced,
    ]);

    expect(isError, text).toBe(false);
    expect(text).toContain(
      `Value at the end of ${TODAY}: value unknown (no price for Emerging Markets ETF), its cash 52.14 EUR; no statement yet.`,
    );
  });

  test("a write's answer reads back the same value", async () => {
    const connected = await connectInProcess(
      goussetServer,
      { run: onToday(rows, {}, [world, emerging]) },
      writer,
      "2025-11-25",
    );

    const result = await connected.callTool({
      name: "accounts",
      arguments: { action: "close", name: "Northbank PEA" },
    });

    const [first] = result.content ?? [];
    const text = first?.type === "text" ? first.text : "";

    expect(result.isError, text).not.toBe(true);
    expect(text).toContain(
      `Value at the end of ${TODAY}: 9,148.81 EUR, its positions at their latest prices with its cash of 52.14 EUR;`,
    );
  });

  test("says the value is unknown when a position has no price, not its cash as the whole", async () => {
    const unpriced = holding("Emerging Markets ETF", "XX0000000010", { none: "noPriceYet" });
    const { text, isError } = await accounts({ action: "list" }, rows, [world, unpriced]);

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "- Northbank PEA (Northbank), PEA: value unknown (no price for Emerging Markets ETF), its cash 52.14 EUR; no statement yet.",
    );
    expect(text).toContain(
      "Total: 18,302.14 EUR, counting Northbank PEA at its cash alone: its value is unknown.",
    );
  });
});

describe("accounts show", () => {
  test("gives the balance, the last lines newest first and the check that agrees", async () => {
    const { text, isError } = await accounts({ action: "show", name: "current account" });

    expect(isError).toBe(false);
    expect(text).toContain(
      "Current account (Riverside Bank), current account in EUR, kept by its lines.",
    );
    expect(text).toContain(
      `Balance at the end of ${TODAY}: 4,277.24 EUR; statements until 2026-10-31.`,
    );
    expect(text).toContain(
      "Check: on 2026-10-31 the statement and Gousset agree, both 4,301.04 EUR.",
    );

    const newest = text.indexOf("- 2026-11-03: -23.80 EUR, balance 4,277.24 EUR, CB CORNER CAFE");

    const oldest = text.indexOf(
      "- 2026-10-01: 2,500.00 EUR, balance 4,342.50 EUR, SALARY EXAMPLE CORP",
    );

    expect(newest).toBeGreaterThan(0);
    expect(oldest).toBeGreaterThan(newest);
    expect(text).not.toContain(current.id);
  });

  test("gives the difference when the statement disagrees", async () => {
    const { text, isError } = await accounts({
      action: "show",
      name: "Livret A",
      institution: "Riverside Bank",
    });

    expect(isError).toBe(false);
    expect(text).toContain(
      "Check: on 2026-10-31 they disagree. The statement says 12,507.50 EUR, Gousset counts 12,500.00 EUR: a difference of -7.50 EUR (Gousset counts less).",
    );
  });

  test("names an earlier statement balance that disagrees, even once the latest agrees", async () => {
    const solo = account("Solo account", { openingBalanceMinor: 10_000 });

    const rows: MemoryRows = {
      accounts: [solo],
      lines: [line(solo.id, "2026-10-05", -1000, "CB CORNER CAFE")],
      balances: [
        // The app counts 9000 at the end of 2026-10-05 (10,000 opening minus the 1000 line); the
        // bank said 8800 that day, a difference the latest (agreeing) statement does not show.
        { accountId: solo.id, day: "2026-10-05", minor: 8800, source: "statement" },
        { accountId: solo.id, day: "2026-10-31", minor: 9000, source: "statement" },
      ],
    };

    const { text, isError } = await accounts({ action: "show", name: "Solo account" }, rows);

    expect(isError).toBe(false);
    expect(text).toContain("Check: on 2026-10-31 the statement and Gousset agree, both 90.00 EUR.");
    expect(text).toContain("Also differs on these earlier statements:");
    expect(text).toContain(
      "- 2026-10-05: the statement said 88.00 EUR, Gousset counted 90.00 EUR (Gousset counts more).",
    );
  });

  test("refuses an unknown name with the user's accounts and a valid call", async () => {
    const { text, isError } = await accounts({ action: "show", name: "Joint account" });

    expect(isError).toBe(true);
    expect(text).toContain('No account of the user\'s is named "Joint account".');
    expect(text).toContain(
      "Current account (Riverside Bank), Livret A (Riverside Bank), Livret A (Northbank)",
    );
    expect(text).toContain(
      'A valid call: accounts {"action":"show","name":"Current account","institution":"Riverside Bank"}',
    );
    expect(text.length).toBeLessThan(2000);

    // The call it suggests answers.
    expect(
      (await accounts({ action: "show", name: "Current account", institution: "Riverside Bank" }))
        .isError,
    ).toBe(false);
  });

  test("refuses a name two accounts share, until the institution tells them apart", async () => {
    const { text, isError } = await accounts({ action: "show", name: "Livret A" });

    expect(isError).toBe(true);
    expect(text).toContain("Livret A (Riverside Bank), Livret A (Northbank). Add institution");

    const apart = await accounts({ action: "show", name: "Livret A", institution: "northbank" });

    expect(apart.isError).toBe(false);
    expect(apart.text).toContain("Livret A (Northbank), Livret A in EUR");
    expect(apart.text).toContain("Check: no statement gave a balance yet");
  });

  test("asks for the name when show is called without one", async () => {
    const { text, isError } = await accounts({ action: "show" });

    expect(isError).toBe(true);
    expect(text).toContain("show needs the account's name");
    expect(text).toContain('A valid call: accounts {"action":"show","name":"Current account"}');
  });

  test("stays under the limit, in one part, with many lines and many accounts", async () => {
    const busy = account("Busy account");
    const many = Array.from({ length: 60 }, (_, index) => account(`Account ${index + 1}`));

    const rows = {
      accounts: [busy, ...many],
      lines: busyLines(busy.id, "CB GREENMARKET 2110 RIVERTON SUPERSTORE"),
    };

    const shown = await accounts({ action: "show", name: "Busy account", lines: 100 }, rows);
    const listed = await accounts({ action: "list" }, rows);

    for (const { text, isError } of [shown, listed]) {
      expect(isError).toBe(false);
      expect(text.length).toBeLessThan(RESULT_LIMIT);
      expect(text).not.toContain("Part 1 of");
    }

    expect(shown.text).toContain("Last 100 line(s), newest first");
    expect(shown.text).toContain("Older lines remain. Read them with:");
  });

  test("reaches lines beyond the newest 100 with the before it writes", async () => {
    const busy = account("Busy account");
    const rows = { accounts: [busy], lines: busyLines(busy.id, "CB GREENMARKET") };

    const first = await accounts({ action: "show", name: "Busy account", lines: 100 }, rows);

    expect(first.isError).toBe(false);
    expect(first.text).toContain('"lines":100');

    const before = /"before":"([^"]+)"/.exec(first.text)?.[1];

    if (before === undefined) {
      throw new Error("The result gave no before cursor to read on with.");
    }

    const second = await accounts(
      { action: "show", name: "Busy account", lines: 100, before },
      rows,
    );

    expect(second.isError).toBe(false);

    const firstAmounts = amountsOf(first.text);
    const secondAmounts = amountsOf(second.text);

    expect(firstAmounts).toHaveLength(100);
    expect(secondAmounts).toHaveLength(100);
    // Each line's amount is unique (busyLines): the second page's lines are the ones beyond the
    // first, never repeating one of them.
    expect(new Set([...firstAmounts, ...secondAmounts]).size).toBe(200);
  });

  test("pages a longer result, each part under the limit, writing the next call", async () => {
    const busy = account("Busy account");

    const rows = {
      accounts: [busy],
      lines: busyLines(busy.id, "CB A MERCHANT WITH A LONG LABEL ".repeat(6)),
    };

    const first = await accounts({ action: "show", name: "Busy account", lines: 100 }, rows);

    expect(first.text.length).toBeLessThanOrEqual(RESULT_LIMIT);
    expect(first.text).toContain(
      '(Part 1 of 2. Read on with: accounts {"action":"show","name":"Busy account","lines":100,"cursor":"2"})',
    );

    const second = await accounts(
      { action: "show", name: "Busy account", lines: 100, cursor: "2" },
      rows,
    );

    expect(second.isError).toBe(false);
    expect(second.text).toContain("(Part 2 of 2, the last.)");
  });

  test("refuses more lines than it gives, with a valid call", async () => {
    const { text, isError } = await accounts({
      action: "show",
      name: "Current account",
      lines: 500,
    });

    expect(isError).toBe(true);
    expect(text).toContain("A valid call: accounts");
  });
});

describe("accounts show, a benefit account", () => {
  const card = account("MealCard", { kind: "benefit", institution: "MealCard" });

  const credits = [
    line(card.id, "2026-01-05", 10_000, "MEALCARD CREDIT JANUARY", "2026-10-31"),
    line(card.id, "2026-02-05", 10_000, "MEALCARD CREDIT FEBRUARY", "2026-12-31"),
    line(card.id, "2026-03-05", 5000, "WORKS COUNCIL GIFT"),
    line(card.id, "2026-02-10", -2500, "CB GREENMARKET"),
  ];

  const rows: MemoryRows = { accounts: [card], lines: credits };

  test("says its money is restricted, the order of use, what expires when and the credits left", async () => {
    const { text, isError } = await accounts({ action: "show", name: "MealCard" }, rows);

    expect(isError).toBe(false);
    expect(text).toContain(
      "Benefit account: its money is restricted, not counted in the money available.",
    );
    expect(text).toContain("Credits are used oldest first.");
    expect(text).toContain("What expires when:");
    expect(text).toContain(
      "- 2026-10-31: 75.00 EUR expired on that day; it still counts until a line takes it out.",
    );
    expect(text).toContain("- 2026-12-31: 100.00 EUR expires.");
    expect(text).toContain("Credits left, in order of use:");

    const january = text.indexOf(
      "- credited on 2026-01-05, MEALCARD CREDIT JANUARY: 75.00 EUR left of 100.00 EUR, expired on 2026-10-31 and still counted.",
    );

    const gift = text.indexOf(
      "- credited on 2026-03-05, WORKS COUNCIL GIFT: 50.00 EUR left of 50.00 EUR, no expiry.",
    );

    expect(january).toBeGreaterThan(0);
    expect(gift).toBeGreaterThan(january);
    // A credit line of the lines list says its expiry.
    expect(text).toContain(
      "- 2026-02-05: 100.00 EUR, balance 200.00 EUR, MEALCARD CREDIT FEBRUARY, expires on 2026-12-31",
    );
  });

  test("follows the issuer's order, soonest expiry first", async () => {
    const { text } = await accounts(
      { action: "show", name: "MealCard" },
      { ...rows, accounts: [{ ...card, creditOrder: "expiring_first" }] },
    );

    expect(text).toContain("Credits are used soonest expiry first, as the issuer does.");
    expect(text).toContain("- 2026-10-31: 75.00 EUR expired on that day");
  });

  test("names the opening balance as a credit", async () => {
    const { text } = await accounts(
      { action: "show", name: "MealCard" },
      { accounts: [{ ...card, openingBalanceMinor: 4000 }] },
    );

    expect(text).toContain("- the opening balance: 40.00 EUR left of 40.00 EUR, no expiry.");
    expect(text).toContain("What expires when: no credit left has an expiry.");
  });

  test("lists at most 30 credits, then how many more and what they hold", async () => {
    const many = Array.from({ length: 45 }, (_, index) =>
      line(
        card.id,
        `2026-0${1 + Math.floor(index / 9)}-1${index % 9}`,
        1000,
        `CREDIT ${index + 1}`,
      ),
    );

    const { text, isError } = await accounts(
      { action: "show", name: "MealCard" },
      { accounts: [card], lines: many },
    );

    expect(isError).toBe(false);
    expect(text).toContain("CREDIT 30:");
    expect(text).not.toContain("CREDIT 31:");
    expect(text).toContain(
      'and 15 more credits, used after these, 150.00 EUR left in all; "What expires when" counts them all.',
    );
  });

  test("kept by its balance, says its balance is restricted and its credits not followed", async () => {
    const { text, isError } = await accounts(
      { action: "show", name: "Gift card" },
      { accounts: [account("Gift card", { kind: "benefit", mode: "balance" })] },
    );

    expect(isError).toBe(false);
    expect(text).toContain(
      "Benefit account kept by its balance: its balance is restricted, not counted in the money available. Credits and their expiries are not followed in balance mode.",
    );
    expect(text).not.toContain("What expires when");
  });

  test("another kind of account says nothing of credits", async () => {
    const { text } = await accounts({ action: "show", name: "Current account" });

    expect(text).not.toContain("Benefit account");
    expect(text).not.toContain("Credits");
  });
});

const giftCard = account("Gift card", {
  kind: "benefit",
  mode: "balance",
  institution: "Northbank",
});

/** A movement Gousset made of the balance noted on 2026-10-31: the store is given it. */
function movementOf(amountMinor: number): MemoryLineDetail {
  return {
    id: memoryId(),
    accountId: giftCard.id,
    bookedOn: "2026-10-31",
    valueOn: null,
    amountMinor,
    label: "",
    memo: null,
    counterpartyName: null,
    source: "balance",
  };
}

const movement: MemoryLineDetail = {
  ...movementOf(-9000),
  category: {
    id: memoryId(),
    name: "Meal vouchers",
    parentName: "Food",
    kind: "expense",
    icon: null,
    color: null,
  },
};

const NOTED: MemoryLineRows = {
  accounts: [current, livret, otherLivret, giftCard],
  balances: [{ accountId: giftCard.id, day: "2026-09-30", minor: 12_000, source: "noted" }],
};

/** A call to accounts on rows both stores hold, as `caller`: a writer unless said otherwise. */
async function noting(
  args: { [key: string]: string },
  rows: MemoryLineRows = NOTED,
  caller = writer,
) {
  const connected = await connectInProcess(
    goussetServer,
    { run: onToday(rows, rows) },
    caller,
    "2025-11-25",
  );

  const result = await connected.callTool({ name: "accounts", arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

const NOTE = { action: "note_balance", name: "gift card", day: "2026-10-31", balance: "80.00" };

describe("accounts note_balance", () => {
  test("notes the balance, and names the movement line Gousset made of it", async () => {
    const { text, isError } = await noting(NOTE, { ...NOTED, lines: [movement] });

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "Noted: Gift card (Northbank) held 80.00 EUR at the end of 2026-10-31.\nIts movement, the line Gousset made of it: -90.00 EUR, an expense in Food > Meal vouchers. It is the noted balance less the one before (or the opening balance) and less the account's other lines booked between them, such as transfers.",
    );
    expect(text).not.toContain(giftCard.id);
  });

  test("says an investment account's movement is a change in value, not income (#270)", async () => {
    const brokerage = account("Brokerage", {
      kind: "investment",
      mode: "balance",
      institution: "Northbank",
    });

    const value: MemoryLineDetail = {
      ...movementOf(6420),
      accountId: brokerage.id,
      category: {
        id: memoryId(),
        name: "Investment income",
        parentName: null,
        kind: "income",
        icon: null,
        color: null,
      },
    };

    const { text, isError } = await noting(
      { action: "note_balance", name: "Brokerage", day: "2026-10-31", balance: "1064.20" },
      {
        accounts: [current, brokerage],
        balances: [{ accountId: brokerage.id, day: "2026-09-30", minor: 100_000, source: "noted" }],
        lines: [value],
      },
    );

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "Its movement, the line Gousset made of it: +64.20 EUR, a change in value of Brokerage (Northbank) since 2026-09-30, not income: the month gives it apart, never received nor spent.",
    );
    expect(text).not.toContain("an income in");
  });

  test("says a loan's movement is the debt going down, not income (#285)", async () => {
    const debt: MemoryLineDetail = {
      ...movementOf(29_000),
      accountId: loan.id,
      category: {
        id: memoryId(),
        name: "Other income",
        parentName: null,
        kind: "income",
        icon: null,
        color: null,
      },
    };

    const { text, isError } = await noting(
      { action: "note_balance", name: "Mortgage", day: "2026-10-31", balance: "-149,500.00" },
      {
        accounts: [current, loan],
        balances: [{ accountId: loan.id, day: "2026-09-30", minor: -14_979_000, source: "noted" }],
        lines: [debt],
      },
    );

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "Its movement, the line Gousset made of it: +290.00 EUR, the debt of Mortgage (Riverside Bank) down 290.00 EUR since 2026-09-30, not income: the month gives it apart, never received nor spent.",
    );
    expect(text).not.toContain("an income in");
  });

  test("says when the balance makes no movement", async () => {
    // A movement of zero is a line of no amount, in no category.
    const { text, isError } = await noting(NOTE, { ...NOTED, lines: [movementOf(0)] });

    expect(isError, text).toBe(false);
    expect(text).toContain("No movement: the noted balance is the one before plus");
  });

  test("reads a balance owed and the currency's minor units, and says where to read its movement", async () => {
    const { text, isError } = await noting({
      action: "note_balance",
      name: "Gift card",
      institution: "northbank",
      day: "2026-11-20",
      balance: "-12.5",
    });

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "Noted: Gift card (Northbank) held -12.50 EUR at the end of 2026-11-20.",
    );
    // The memory store makes no movement: the result says how to read it.
    expect(text).toContain(
      'read it with lines {"action":"search","account":"Gift card","institution":"Northbank","from":"2026-11-20","to":"2026-11-20"}',
    );
  });

  test("corrects a balance noted on the same day, saying what it replaced (#274)", async () => {
    const { text, isError } = await noting({ ...NOTE, day: "2026-09-30", balance: "110" });

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "Corrected: Gift card (Northbank) held 110.00 EUR at the end of 2026-09-30, in place of the 120.00 EUR noted before;",
    );
    expect(text).toContain("Balance at the end of 2026-11-23: 110.00 EUR");
  });

  test('removes the balance noted on a day with balance "" (#274)', async () => {
    const { text, isError } = await noting({ ...NOTE, day: "2026-09-30", balance: "" });

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "Removed: the balance of 120.00 EUR noted on 2026-09-30 on Gift card (Northbank), with its movement line.",
    );
    expect(text).toContain("Balance at the end of 2026-11-23: 0.00 EUR");
  });

  test("refuses to remove a balance on a day that has none, or with no day", async () => {
    const none = await noting({ ...NOTE, balance: "" });

    expect(none.isError).toBe(true);
    expect(none.text).toContain(
      "Gift card (Northbank) has no balance noted on 2026-10-31: there is nothing to remove.",
    );
    expect(none.text).toContain(
      'A valid call: accounts {"action":"show","name":"Gift card","institution":"Northbank"}',
    );
    expect(none.text.length).toBeLessThan(ERROR_LIMIT);

    const noDay = await noting({ action: "note_balance", name: "Gift card", balance: "" });

    expect(noDay.isError).toBe(true);
    expect(noDay.text).toContain("Removing a noted balance needs its day");
    expect(noDay.text).toContain('"day":"2026-10-31","balance":""');
  });

  test("refuses an account kept by its lines, and an unknown name, with a call that answers", async () => {
    for (const name of ["Current account", "Joint account"]) {
      const { text, isError } = await noting({ ...NOTE, name });

      expect(isError, name).toBe(true);
      expect(text.length).toBeLessThan(ERROR_LIMIT);
      expect(text, name).toMatch(/\nA valid call: accounts \{"action":"(edit|note_balance)",/);
    }

    expect((await noting({ ...NOTE, name: "Current account" })).text).toContain(
      "Current account (Riverside Bank) is kept by its lines",
    );
    expect((await noting({ ...NOTE, name: "Joint account" })).text).toContain(
      "Their accounts: Current account (Riverside Bank), Livret A (Riverside Bank), Livret A (Northbank), Gift card (Northbank).",
    );
  });

  test("refuses a name two accounts share, with the call that names the first", async () => {
    const { text, isError } = await noting({ ...NOTE, name: "Livret A" });

    expect(isError).toBe(true);
    expect(text).toContain("Livret A (Riverside Bank), Livret A (Northbank). Add institution");
    expect(text).toContain('A valid call: accounts {"action":"note_balance","name":"Livret A"');
    expect(text).toContain('"institution":"Riverside Bank"');
  });

  test("refuses a day or a balance it cannot read, and a call without them, saying how to write them", async () => {
    const day = await noting({ ...NOTE, day: "2026-02-30" });

    expect(day.isError).toBe(true);
    expect(day.text).toContain("day");

    for (const balance of ["80.001", "12,5", "80 EUR"]) {
      const refused = await noting({ ...NOTE, balance });

      expect(refused.isError, balance).toBe(true);
      expect(refused.text, balance).toContain("a decimal in EUR with a point for decimals");
      expect(refused.text, balance).toContain('"balance":"-1,234.56"');
    }

    const bare = await noting({ action: "note_balance", name: "Gift card" });

    expect(bare.isError).toBe(true);
    expect(bare.text).toContain("note_balance needs the account's name and its balance");
  });

  test("is refused to a token that reads only, saying how to allow writes", async () => {
    const { text, isError } = await noting(NOTE, NOTED, reader);

    expect(isError).toBe(true);
    expect(text).toContain("this connection was allowed to read only");
    expect(text).toContain("choose Read and write on Gousset's consent page");
  });
});

describe("accounts show, an account kept by its balance", () => {
  test("says where its movements go, and names each movement line", async () => {
    const { text, isError } = await noting(
      { action: "show", name: "Gift card" },
      { ...NOTED, lines: [movement] },
      reader,
    );

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "Gift card (Northbank), benefit account in EUR, kept by a balance noted each month.",
    );
    // The memory store names no category for an account: its movements go to the fallback.
    expect(text).toContain(
      "Each noted balance makes one line, its movement: the noted balance less the one before and less the account's other lines booked between them. No category is chosen for them: each goes to its kind's fallback.",
    );
    expect(text).toContain("- 2026-10-31: -90.00 EUR, movement of the noted balance");
    expect(text).not.toContain("(no label)");
  });

  test("an account kept by its lines says nothing of movements", async () => {
    const { text } = await accounts({ action: "show", name: "Current account" });

    expect(text).not.toContain("noted balance");
  });
});

const EUR = (minor: number) => ({ minor, currency: "EUR" });

/**
 * A made-up loan of 120,000.00 EUR, repaid 408.00 a month from January to August 2026: March to May
 * paid by a line found, January and February by none.
 */
const INSTALMENTS = Array.from({ length: 8 }, (_, index): ScheduledInstalment => {
  const dueOn = `2026-${String(index + 1).padStart(2, "0")}-10`;

  return {
    dueOn,
    instalment: EUR(64_000),
    interest: EUR(20_700),
    insurance: EUR(2500),
    capital: EUR(40_800),
    capitalLeft: EUR(12_000_000 - 40_800 * (index + 1)),
    line:
      index < 2 || index > 4
        ? null
        : {
            id: `line-${index + 1}`,
            bookedOn: dueOn,
            label: "ECH PRET 0001234",
            account: { id: "current", name: "Current account", institution: "Riverside Bank" },
          },
  };
});

const SCHEDULE: LoanSchedule = {
  account: { id: "home-loan", name: "Home loan", institution: "Riverside Bank" },
  day: "2026-05-20",
  borrowed: EUR(12_000_000),
  capitalBefore: null,
  writtenOff: null,
  capitalLeft: EUR(11_796_000),
  paid: { count: 5, interest: EUR(103_500), insurance: EUR(12_500), capital: EUR(204_000) },
  repaid: { amount: EUR(204_000), sinceTableStart: false },
  matched: 3,
  next: INSTALMENTS[5] ?? null,
  instalments: INSTALMENTS,
};

// Issue #286: a loan's schedule as `show` and `schedule` write it, from what the database reads (the
// memory store keeps no schedule; tried end to end, loan-schedule-mcp.spec).
describe("a loan's schedule, in words", () => {
  test("names the rounding gap the last row wrote off, with its day (#398)", () => {
    const text = scheduleText({
      ...SCHEDULE,
      writtenOff: { dueOn: "2026-08-10", amount: EUR(39) },
    });

    expect(text).toContain("The bank wrote off 0.39 EUR on 2026-08-10");
  });

  test("gives what was borrowed, what is owed, what was paid so far, the lines found, the next", () => {
    const text = scheduleText(SCHEDULE);

    expect(text).toContain(
      "Schedule of Home loan (Riverside Bank): 8 instalment(s), due from 2026-01-10 to 2026-08-10; borrowed 120,000.00 EUR.",
    );
    expect(text).toContain("Capital left at the end of 2026-05-20: 117,960.00 EUR.");
    expect(text).not.toContain("wrote off");
    expect(text).toContain(
      "Instalments due so far: 5; their interest 1,035.00 EUR and insurance 125.00 EUR, expenses; their capital 2,040.00 EUR, the debt going down, set aside.",
    );
    expect(text).toContain(
      "Lines found paying an instalment, each split (its interest and insurance an expense, its capital set aside): 3. 2 instalment(s) due so far have no line found",
    );
    expect(text).toContain(
      "Next instalment: 2026-06-10: 640.00 EUR, interest 207.00 EUR, insurance 25.00 EUR, capital 408.00 EUR, capital left 117,552.00 EUR.",
    );
  });

  test("names a table that starts mid-loan by the capital left before it, never borrowed (#396)", () => {
    const midLoan = {
      ...SCHEDULE,
      borrowed: null,
      capitalBefore: { day: "2025-12-10", amount: EUR(12_000_000) },
    };

    const text = scheduleText(midLoan);

    expect(text).toContain(
      "Schedule of Home loan (Riverside Bank): 8 instalment(s), due from 2026-01-10 to 2026-08-10; capital left on 2025-12-10: 120,000.00 EUR.\nThe schedule starts mid-loan, its first row not the loan's first instalment: the lines paying instalments due before 2026-01-10 are not split, the table not covering them.",
    );
    expect(text).not.toMatch(/borrowed [\d,.]+ EUR/);
    expect(text).toContain(
      'What was borrowed is the loan\'s own figure, not known yet: accounts {"action":"edit","name":"Home loan","institution":"Riverside Bank","borrowed":"<what was borrowed>"}',
    );

    const entered = scheduleText({ ...midLoan, borrowed: EUR(15_000_000) });

    expect(entered).toContain(
      "capital left on 2025-12-10: 120,000.00 EUR; borrowed 150,000.00 EUR.\nThe schedule starts mid-loan",
    );
    expect(entered).not.toContain("not known yet");
  });

  test("heads with the capital owed, what was borrowed and what was repaid, as the page (#509)", () => {
    expect(capitalOwedText(SCHEDULE)).toBe(
      "Capital owed: 117,960.00 EUR, of 120,000.00 EUR borrowed; 2,040.00 EUR repaid.",
    );

    expect(
      capitalOwedText({
        ...SCHEDULE,
        borrowed: null,
        repaid: { amount: EUR(204_000), sinceTableStart: true },
      }),
    ).toBe("Capital owed: 117,960.00 EUR; 2,040.00 EUR repaid since the table's start.");
  });

  test("says a repaid loan has no next instalment, and every line found says nothing missing", () => {
    const ended = {
      ...SCHEDULE,
      next: null,
      instalments: INSTALMENTS.slice(2, 5),
      paid: { ...SCHEDULE.paid, count: 3 },
    };

    const repaid = scheduleText({ ...ended, capitalLeft: EUR(0) });

    expect(repaid).toContain("No instalment is left: the loan is repaid.");
    expect(repaid).not.toContain("no line found");
    expect(scheduleText(ended)).toContain(
      "No instalment is left in the schedule, which ends with 117,960.00 EUR still owed.",
    );
  });

  test("gives the last three instalments due and the next three, each with the line that paid it", () => {
    const text = aroundText(SCHEDULE);

    expect(text).toContain("Instalments around 2026-05-20, the last due then the next");
    expect(text).toContain(
      '\n- 2026-03-10: 640.00 EUR, interest 207.00 EUR, insurance 25.00 EUR, capital 408.00 EUR, capital left 118,776.00 EUR; paid by the line of 2026-03-10 on Current account (Riverside Bank), "ECH PRET 0001234"; line: line-3\n',
    );
    expect(text).toContain("capital left 117,552.00 EUR\n- 2026-07-10:");
    expect(text).toContain("\n- 2026-08-10:");
    expect(text).not.toContain("- 2026-02-10:");
    expect(text).toContain(
      'The other 2 instalment(s): read every one, 24 at a time from the first, with accounts {"action":"show","name":"Home loan","institution":"Riverside Bank","instalments_from":"2026-01-10"}',
    );
    expect(text).not.toContain("page in Gousset");
  });

  test("says an instalment due that no line paid", () => {
    const text = aroundText({
      ...SCHEDULE,
      day: "2026-02-20",
      paid: { ...SCHEDULE.paid, count: 2 },
    });

    expect(text).toContain("capital left 119,184.00 EUR; no line found\n");
    expect(text).not.toContain("- 2026-06-10:");
  });
});

/** Five years of monthly instalments, 2026-01-10 to 2030-12-10, none paid by a line found. */
const LONG: LoanSchedule = {
  ...SCHEDULE,
  instalments: Array.from({ length: 60 }, (_, index): ScheduledInstalment => {
    const year = 2026 + Math.floor(index / 12);
    const month = String((index % 12) + 1).padStart(2, "0");

    return {
      dueOn: `${year}-${month}-10`,
      instalment: EUR(64_000),
      interest: EUR(20_700),
      insurance: EUR(2500),
      capital: EUR(40_800),
      capitalLeft: EUR(12_000_000 - 40_800 * (index + 1)),
      line: null,
    };
  }),
};

/** The days of the instalments a page gives, in its order. */
const daysOf = (text: string) =>
  [...text.matchAll(/^- (\d{4}-\d{2}-\d{2}): /gm)].map(([, day]) => day ?? "");

/** The day the next call a page writes starts from. */
const nextFrom = (text: string) =>
  /Read the next ones with: accounts \{.*"instalments_from":"(\d{4}-\d{2}-\d{2})"\}/.exec(
    text,
  )?.[1];

/** Every page of `LONG` from `from`, following the next call each page writes. */
function pagesFrom(from: string): Array<string> {
  const text = instalmentsText(LONG, from);
  const next = nextFrom(text);

  return next === undefined ? [text] : [text, ...pagesFrom(next)];
}

// Issue #286: every instalment is read through MCP, a page at a time, each page writing the next call.
describe("a loan's instalments, page by page", () => {
  test("gives 24 instalments from a day, oldest first, and the call that reads the next ones", () => {
    const text = instalmentsText(LONG, "2026-01-01");

    expect(text).toContain(
      "Instalments of Home loan (Riverside Bank) due on or after 2026-01-01, oldest first, 24 of 60",
    );
    expect(daysOf(text).at(0)).toBe("2026-01-10");
    expect(daysOf(text).at(-1)).toBe("2027-12-10");
    expect(text).toContain(
      '36 more instalment(s). Read the next ones with: accounts {"action":"show","name":"Home loan","institution":"Riverside Bank","instalments_from":"2028-01-10"}',
    );
    expect(text).not.toContain("earlier instalment");
  });

  test("following each next call reads every instalment once, in order, each page within a result", () => {
    const pages = pagesFrom("2026-01-01");

    expect(pages).toHaveLength(3);

    for (const page of pages) {
      expect(page.length).toBeLessThan(RESULT_LIMIT);
    }

    expect(pages.flatMap((page) => daysOf(page))).toEqual(
      LONG.instalments.map((each) => each.dueOn),
    );
  });

  test("a later page says how many come before, and the last says it is the last", () => {
    const second = instalmentsText(LONG, "2028-01-10");

    expect(second).toContain("due on or after 2028-01-10, oldest first, 24 of 60");
    expect(second).toContain(
      '24 earlier instalment(s), read from the first with: accounts {"action":"show","name":"Home loan","institution":"Riverside Bank","instalments_from":"2026-01-10"}',
    );

    const last = instalmentsText(LONG, "2030-01-10");

    expect(daysOf(last)).toHaveLength(12);
    expect(last).toContain("That is the schedule's last instalment.");
    expect(last).not.toContain("Read the next ones");
  });

  test("a day between two instalments starts at the next, with its capital left and the line that paid it", () => {
    expect(daysOf(instalmentsText(LONG, "2026-02-11")).at(0)).toBe("2026-03-10");

    const paid = instalmentsText(SCHEDULE, "2026-03-01");

    expect(paid).toContain(
      '- 2026-03-10: 640.00 EUR, interest 207.00 EUR, insurance 25.00 EUR, capital 408.00 EUR, capital left 118,776.00 EUR; paid by the line of 2026-03-10 on Current account (Riverside Bank), "ECH PRET 0001234"; line: line-3',
    );
    expect(paid).toContain("That is the schedule's last instalment.");
  });

  test("past the last instalment, says when they are due and how to read them from the first", () => {
    const text = instalmentsText(LONG, "2031-01-01");

    expect(text).toBe(
      'No instalment of Home loan (Riverside Bank) is due on or after 2031-01-01. Its 60 instalment(s) are due from 2026-01-10 to 2030-12-10: read them from the first with accounts {"action":"show","name":"Home loan","institution":"Riverside Bank","instalments_from":"2026-01-10"}',
    );
  });
});

describe("accounts show, instalments_from", () => {
  test("is refused for an account that is no loan, with the call that reads its lines", async () => {
    const { text, isError } = await accounts({
      action: "show",
      name: "Current account",
      instalments_from: "2026-01-01",
    });

    expect(isError).toBe(true);
    expect(text).toContain(
      "Current account (Riverside Bank) is no loan: only a loan's schedule has instalments.",
    );
    expect(text).toContain(
      'A valid call: accounts {"action":"show","name":"Current account","institution":"Riverside Bank"}',
    );
    expect(text.length).toBeLessThan(ERROR_LIMIT);
  });

  test("refuses a day that is not one, with a valid call", async () => {
    const { text, isError } = await accounts({
      action: "show",
      name: "Mortgage",
      instalments_from: "2026-02-30",
    });

    expect(isError).toBe(true);
    expect(text).toContain(
      "instalments_from is a day of the calendar, written YYYY-MM-DD, as 2026-03-10.",
    );
    expect(text).toContain('"instalments_from":"2026-03-10"');
    expect(text.length).toBeLessThan(ERROR_LIMIT);
  });

  test("is listed, and its help says what it reads", async () => {
    const { tools } = await (await client()).listTools();
    const schema = JSON.stringify(tools.find((each) => each.name === "accounts")?.inputSchema);

    expect(schema).toContain('"instalments_from"');

    const { text } = await accounts({ action: "help", about: "instalments_from" });

    expect(text).toContain(
      "its instalments due on or after this day, YYYY-MM-DD, oldest first, 24 at a time",
    );
  });
});

describe("the accounts tool", () => {
  // #387: the detail is in the help, so the tool lists in what a call needs (docs/mcp.md, §6).
  test("lists under 4,000 characters, its description under 2,000", async () => {
    const { tools } = await (await client()).listTools();
    const tool = tools.find((each) => each.name === "accounts");

    expect(JSON.stringify(tool).length).toBeLessThan(4000);
    expect(tool?.description?.length ?? 0).toBeLessThan(2000);
  });

  test("tells an agent that show answers what expires when", async () => {
    const { tools } = await (await client()).listTools();
    const tool = tools.find((each) => each.name === "accounts");

    expect(tool?.description).toContain("what expires when on my meal vouchers?");
  });

  test("comes third in the list, and says it writes (issues #124, #31)", async () => {
    const { tools } = await (await client()).listTools();
    const tool = tools.find((each) => each.name === "accounts");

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
    expect(tool?.title).toBe("Accounts");
    // In note_balance's help since #387.
    const { text } = await accounts({ action: "help", about: "note_balance" });

    expect(text).toContain("it makes the day's movement line, in its `category`");
    // A write; a repeated create makes a second account.
    expect(tool?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
  });
});

// The 1.0 account page (#509): show heads with what the page's first block says, by kind.
describe("accounts show, the kind's own first block (#509)", () => {
  test("a current account: its balance, its month in and out, and its lines by month", async () => {
    const { text, isError } = await accounts({
      action: "show",
      name: "Current account",
      institution: "Riverside Bank",
    });

    expect(isError, text).toBe(false);
    expect(text).toContain(`Balance at the end of ${TODAY}: 4,277.24 EUR`);
    expect(text).toContain("Money in this month so far: 0.00 EUR; out: 23.80 EUR.");
    expect(text).toContain(
      "Lines by month, newest first (how many, their sum): 2026-11: 1 line, -23.80 EUR; 2026-10: 2 lines, +2,458.54 EUR.",
    );
  });

  test("a savings account says no month in and out: money does not move through it", async () => {
    const { text, isError } = await accounts({
      action: "show",
      name: "Livret A",
      institution: "Riverside Bank",
    });

    expect(isError, text).toBe(false);
    expect(text).not.toContain("Money in this month so far");
  });

  test("a deferred card: what its current account will debit, and its last debits", async () => {
    const card = account("Deferred card", {
      kind: "card",
      settlesIntoAccountId: current.id,
      openingBalanceMinor: -49_873,
    });

    // Its debits are transfers in from the current account.
    const debit = (bookedOn: string, amountMinor: number) => ({
      ...line(card.id, bookedOn, amountMinor, "DEBIT CARD"),
      otherSideAccountId: current.id,
    });

    const rows: MemoryRows = {
      accounts: [current, card],
      lines: [
        debit("2026-09-30", 49_873),
        line(card.id, "2026-10-12", -44_035, "CB GREENMARKET"),
        debit("2026-10-31", 44_035),
        line(card.id, "2026-11-03", -4280, "CB CORNER GROCER"),
        line(card.id, "2026-11-20", -2491, "CB FUELSTOP"),
      ],
    };

    const { text, isError } = await accounts({ action: "show", name: "Deferred card" }, rows);

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "To be debited: 67.71 EUR from Current account, for 2 purchases since 2026-11-01.",
    );
    expect(text).toContain(
      "Its purchases this month so far, net of its refunds: -67.71 EUR. Its last debits: 2026-10-31, 440.35 EUR; 2026-09-30, 498.73 EUR.",
    );
    // Headed as the page heads it: what will be debited before its balance.
    expect(text.indexOf("To be debited")).toBeLessThan(text.indexOf("Balance at the end of"));
  });

  test("a closed account: what is left on it, and that no transfer took it out", async () => {
    const { text, isError } = await accounts({ action: "show", name: "Old savings" });

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "Left on it: 12.34 EUR, and no transfer out of it was found from a week before it closed on: if it went to another of the user's accounts, its transfer is missing.",
    );
  });

  test("a closed account: the transfer that took its money out, booked after it closed", async () => {
    const old = account("Old livret", { kind: "savings", closedOn: "2026-11-07" });

    const rows: MemoryRows = {
      accounts: [current, old],
      lines: [
        line(old.id, "2026-10-20", 120_000, "VIR DEPUIS COMPTE COURANT"),
        {
          ...line(old.id, "2026-11-09", -120_000, "CLOTURE LIVRET"),
          otherSideAccountId: current.id,
        },
      ],
    };

    const { text, isError } = await accounts({ action: "show", name: "Old livret" }, rows);

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "Its money went to Current account on 2026-11-09: 1,200.00 EUR. Nothing is left on it.",
    );
  });

  test("a closed account left owing reads as owed, one kept by its balance by its balance", async () => {
    const overdrawn = account("Old current", { kind: "current", closedOn: "2026-11-07" });

    const kept = account("Old gift card", {
      kind: "savings",
      mode: "balance",
      closedOn: "2026-11-07",
    });

    const rows: MemoryRows = {
      accounts: [overdrawn, kept],
      lines: [line(overdrawn.id, "2026-10-20", -3000, "F COTISATION CARTE")],
      balances: [{ accountId: kept.id, day: "2026-11-01", minor: 4200, source: "noted" }],
    };

    const owing = await accounts({ action: "show", name: "Old current" }, rows);

    expect(owing.text).toContain(
      "Owed on it: 30.00 EUR: if one of the user's accounts paid it, its transfer is missing.",
    );

    const noted = await accounts({ action: "show", name: "Old gift card" }, rows);

    expect(noted.text).toContain(
      "Its last balance noted: 42.00 EUR. If its money went to another of the user's accounts, note its balance of 0 on the day it left.",
    );
  });
});
