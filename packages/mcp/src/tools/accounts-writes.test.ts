import {
  DataExport,
  Expenses,
  HandPrices,
  ImportProfiles,
  Imports,
  InstitutionHasAccounts,
  InstitutionMergeRefused,
  InstitutionNameRefused,
  InstitutionNameTaken,
  InstitutionNotFound,
  Institutions,
  Investments,
  MAX_SCHEDULE_TEXT,
  Merchants,
  MonthFacts,
  PlannedFacts,
  ReceiptStorage,
  RuleJobs,
  ScheduleRefused,
  Subscriptions,
  Transfers,
  memoryAccountStore,
  memoryCategoryStore,
  memoryId,
  memoryLineStore,
} from "@gousset/core";
import type { AccountRecord, InstitutionSummary, MemoryLine, MemoryRows } from "@gousset/core";
import { UserData } from "@gousset/db/user-data";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, describe, expect, test } from "vite-plus/test";

import { goussetServer } from "../gousset";
import { connectInProcess } from "../test-client";
import type { Caller } from "../tool";
import { SCHEDULE_EXAMPLE, accountsTool, freedText, scheduleRefusedText } from "./accounts";

// Issue #124: the accounts tool's writes through the official client, on an in-memory store of
// made-up accounts that keeps what each call writes for the next one.

const TODAY = "2026-11-23";
const writer: Caller = { userId: "ada", canWrite: true, currency: "EUR" };
const reader: Caller = { userId: "ada", canWrite: false, currency: "EUR" };

type Arguments = { readonly [key: string]: string | number | ReadonlyArray<string> };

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

function line(accountId: string, bookedOn: string, amountMinor: number, label: string): MemoryLine {
  return {
    id: memoryId(),
    accountId,
    bookedOn,
    valueOn: null,
    amountMinor,
    label,
    memo: null,
    counterpartyName: null,
  };
}

const current = account("Current account", { openingBalanceMinor: 184_250 });
const savings = account("Savings", { kind: "savings" });
const loan = account("Mortgage", { kind: "loan", mode: "balance" });
const meal = account("MealCard", { kind: "benefit", institution: "MealCard" });
const credit = line(meal.id, "2026-10-05", 18_000, "MEALCARD CREDIT");
const spent = line(meal.id, "2026-10-12", -1250, "CB CORNER CAFE");

const ROWS: MemoryRows = {
  accounts: [current, savings, loan, meal],
  lines: [line(current.id, "2026-10-01", 250_000, "SALARY EXAMPLE CORP"), credit, spent],
};

const runtimes: Array<{ readonly dispose: () => Promise<void> }> = [];

afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((runtime) => runtime.dispose()));
});

/**
 * A client on one store for the whole test: each call sees what the calls before it wrote. Returns
 * the call, its text and whether it is an error.
 */
async function connect(
  rows: MemoryRows = ROWS,
  caller: Caller = writer,
  banks: Layer.Layer<Institutions> = Layer.mock(Institutions, {}),
) {
  const runtime = ManagedRuntime.make(
    Layer.mergeAll(
      memoryAccountStore(new Map([[caller.userId, rows]])),
      banks,
      // accounts never reaches the imports, the export, the merchants, the transfers nor the rules;
      // it searches the lines for a noted balance's movement (#31), and reads the categories.
      memoryLineStore(),
      memoryCategoryStore(),
      Layer.mock(Imports, {}),
      Layer.mock(ImportProfiles, {}),
      Layer.mock(DataExport, {}),
      Layer.mock(Merchants, {}),
      Layer.mock(Transfers, {}),
      Layer.mock(Expenses, {}),
      Layer.mock(UserData, {}),
      Layer.mock(RuleJobs, {}),
      Layer.mock(ReceiptStorage, {}),
      Layer.mock(Subscriptions, {}),
      Layer.mock(MonthFacts, {}),
      Layer.mock(PlannedFacts, {}),
      // No investment account here holds a position (#491: list reads them).
      Layer.mock(Investments, { positions: () => Effect.succeed([]) }),
      Layer.mock(HandPrices, {}),
      TestClock.layer(),
    ),
  );

  runtimes.push(runtime);

  const client = await connectInProcess(
    goussetServer,
    {
      run: (effect) =>
        runtime.runPromiseExit(
          Effect.gen(function* () {
            yield* TestClock.setTime(Date.parse(`${TODAY}T12:00:00Z`));

            return yield* effect;
          }),
        ),
    },
    caller,
    "2025-11-25",
  );

  return async (args: Arguments) => {
    const result = await client.callTool({ name: "accounts", arguments: args });
    const [first] = result.content ?? [];

    return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
  };
}

/** A refusal: an error that says `saying`, ends with a valid call and stays under its limit. */
function expectRefusal(answer: { text: string; isError: boolean }, saying: string) {
  expect(answer.isError, answer.text).toBe(true);
  expect(answer.text).toContain(saying);
  expect(answer.text).toMatch(/A valid call: (accounts|lines) \{"action":"[a-z_]+".*\}$/);
  expect(answer.text.length).toBeLessThan(2000);
}

describe("accounts create", () => {
  test("creates an account, which list then gives in its group with its opening balance", async () => {
    const call = await connect();

    const created = await call({
      action: "create",
      name: "Livret A",
      kind: "livret_a",
      institution: "Northbank",
      opening_balance: "1,250.50",
      opened_on: "2026-01-15",
    });

    expect(created.isError, created.text).toBe(false);
    expect(created.text).toContain("Created Livret A (Northbank).");
    expect(created.text).toContain("Livret A (Northbank), Livret A in EUR, kept by its lines.");
    expect(created.text).toContain("Opening balance: 1,250.50 EUR, opened on 2026-01-15.");
    expect(created.text).toContain(
      'Read it with: accounts {"action":"show","name":"Livret A","institution":"Northbank"}',
    );
    expect(created.text).not.toMatch(/[\da-f]{8}-[\da-f]{4}-/);

    const listed = await call({ action: "list" });

    expect(listed.text).toContain(
      "- Livret A (Northbank), Livret A: 1,250.50 EUR; no statement yet.",
    );
    expect(listed.text.indexOf("- Livret A (Northbank)")).toBeGreaterThan(
      listed.text.indexOf("Savings and investments:"),
    );
  });

  test("creates an account in another currency, with its own minor units, kept by a balance", async () => {
    const call = await connect();

    const created = await call({
      action: "create",
      name: "Tokyo account",
      kind: "current",
      currency: "JPY",
      mode: "balance",
      opening_balance: "150000",
    });

    expect(created.isError, created.text).toBe(false);
    expect(created.text).toContain(
      "Tokyo account, current account in JPY, kept by a balance noted each month.",
    );
    expect(created.text).toContain("Opening balance: 150,000 JPY.");
  });

  test("creates a card debited each month from the current account it names", async () => {
    const call = await connect();

    const created = await call({
      action: "create",
      name: "Deferred card",
      kind: "card",
      settles_into: "current account",
      opening_balance: "-120.40",
    });

    expect(created.isError, created.text).toBe(false);
    expect(created.text).toContain("Deferred card, deferred debit card in EUR");
    expect(created.text).toContain("Debited each month from: Current account.");
  });

  test("creates a benefit account whose credits are used soonest expiry first", async () => {
    const call = await connect();

    const created = await call({
      action: "create",
      name: "Gift vouchers",
      kind: "benefit",
      credit_order: "expiring_first",
    });

    expect(created.isError, created.text).toBe(false);
    expect(created.text).toContain("Credits are used soonest expiry first, as the issuer does.");
  });

  test("refuses a card without its current account, with a valid call", async () => {
    const call = await connect();

    expectRefusal(
      await call({ action: "create", name: "Deferred card", kind: "card" }),
      "A card needs settles_into",
    );
  });

  test("refuses a current account for another kind than a card", async () => {
    const call = await connect();

    expectRefusal(
      await call({
        action: "create",
        name: "Pot",
        kind: "savings",
        settles_into: "Current account",
      }),
      "Only a card is debited from a current account",
    );
  });

  test("refuses a card debited from an account that is no open current account", async () => {
    const call = await connect();

    expectRefusal(
      await call({
        action: "create",
        name: "Deferred card",
        kind: "card",
        settles_into: "Savings",
      }),
      "must be one of the user's open current accounts",
    );
  });

  test("refuses a current account it cannot find, with the names to choose from", async () => {
    const call = await connect();

    const refused = await call({
      action: "create",
      name: "Deferred card",
      kind: "card",
      settles_into: "Joint account",
    });

    expectRefusal(refused, 'No account of the user\'s is named "Joint account"');
    expect(refused.text).toContain("Current account (Riverside Bank)");
  });

  test("refuses a currency outside ISO 4217's list, and writes nothing", async () => {
    const call = await connect();

    expectRefusal(
      await call({ action: "create", name: "Odd", kind: "current", currency: "XYZ" }),
      "This is not a currency an account is opened in",
    );
    expect((await call({ action: "list" })).text).not.toContain("Odd");
  });

  test("refuses an opening balance that is no amount, or finer than its currency", async () => {
    const call = await connect();

    expectRefusal(
      await call({ action: "create", name: "Odd", kind: "current", opening_balance: "12,50" }),
      "opening_balance",
    );

    expectRefusal(
      await call({
        action: "create",
        name: "Odd",
        kind: "current",
        currency: "JPY",
        opening_balance: "10.5",
      }),
      "at most 0 decimals",
    );
  });

  test("asks for the name and the kind", async () => {
    const call = await connect();

    expectRefusal(await call({ action: "create", kind: "current" }), "create needs name and kind");
    expectRefusal(await call({ action: "create", name: "Pot" }), "create needs name and kind");
    expectRefusal(await call({ action: "create", name: "  ", kind: "current" }), "needs a name");
  });
});

describe("accounts edit", () => {
  test("changes only what it is given, a new name and institution among them", async () => {
    const call = await connect();

    const edited = await call({
      action: "edit",
      name: "current account",
      new_name: "Everyday account",
      new_institution: "Northbank",
    });

    expect(edited.isError, edited.text).toBe(false);
    expect(edited.text).toContain("Saved the changes to Current account (Riverside Bank).");
    expect(edited.text).toContain("Everyday account (Northbank), current account in EUR");
    expect(edited.text).toContain("Opening balance: 1,842.50 EUR.");

    const shown = await call({ action: "show", name: "Everyday account" });

    expect(shown.text).toContain("Everyday account (Northbank), current account in EUR");
    expect(shown.text).toContain("SALARY EXAMPLE CORP");
  });

  test("sets a benefit account's order of use", async () => {
    const call = await connect();

    const edited = await call({ action: "edit", name: "MealCard", credit_order: "expiring_first" });

    expect(edited.isError, edited.text).toBe(false);
    expect(edited.text).toContain("Credits are used soonest expiry first, as the issuer does.");
  });

  test('sets a benefit account\'s top-up days and daily cap, "" for no cap (#28)', async () => {
    const call = await connect();

    const edited = await call({
      action: "edit",
      name: "MealCard",
      top_up_days: 1,
      top_up_cap: "25.00",
    });

    expect(edited.isError, edited.text).toBe(false);
    expect(edited.text).toContain("within 1 day joins the purchase; a daily cap of 25.00 EUR.");

    const cleared = await call({ action: "edit", name: "MealCard", top_up_cap: "" });

    expect(cleared.text).toContain("within 1 day joins the purchase; no daily cap known.");
  });

  test("asks for the daily cap again when a new currency has other decimals", async () => {
    const call = await connect();

    await call({ action: "edit", name: "MealCard", top_up_cap: "25.00" });

    expectRefusal(
      await call({ action: "edit", name: "MealCard", currency: "JPY" }),
      "give top_up_cap in JPY with the new currency",
    );
  });

  test("refuses a daily cap of nothing, or no amount", async () => {
    const call = await connect();

    expectRefusal(
      await call({ action: "edit", name: "MealCard", top_up_cap: "0" }),
      "A daily cap is more than nothing.",
    );
    expectRefusal(
      await call({ action: "edit", name: "MealCard", top_up_cap: "lots" }),
      "top_up_cap",
    );
  });

  test("sets the other names of a benefit account's issuer, kept by another edit, [] for none (#215)", async () => {
    const call = await connect();

    const edited = await call({
      action: "edit",
      name: "MealCard",
      issuer_aliases: ["MealPass", " Meal Pass "],
    });

    expect(edited.isError, edited.text).toBe(false);
    expect(edited.text).toContain('Its issuer also goes by: "MealPass", "Meal Pass".');

    const kept = await call({ action: "edit", name: "MealCard", top_up_days: 2 });

    expect(kept.text).toContain('Its issuer also goes by: "MealPass", "Meal Pass".');

    const cleared = await call({ action: "edit", name: "MealCard", issuer_aliases: [] });

    expect(cleared.isError, cleared.text).toBe(false);
    expect(cleared.text).not.toContain("Its issuer also goes by");
  });

  test("refuses an issuer's other name too short to name it", async () => {
    const call = await connect();

    expectRefusal(
      await call({ action: "edit", name: "MealCard", issuer_aliases: ["M P"] }),
      "An issuer's other name has at least 3 letters or digits",
    );
  });

  test("changes the currency of an account without a line yet", async () => {
    const call = await connect();
    const edited = await call({ action: "edit", name: "Savings", currency: "CHF" });

    expect(edited.isError, edited.text).toBe(false);
    expect(edited.text).toContain("Savings (Riverside Bank), savings account in CHF");
  });

  test("refuses a new currency once the account has lines", async () => {
    const call = await connect();

    expectRefusal(
      await call({ action: "edit", name: "Current account", currency: "USD" }),
      "The currency of Current account (Riverside Bank) cannot change",
    );
  });

  test("refuses an edit that changes nothing, and an account it cannot find", async () => {
    const call = await connect();

    expectRefusal(await call({ action: "edit", name: "Savings" }), "and what to change: kind,");

    expectRefusal(
      await call({ action: "edit", name: "Joint account", new_name: "Shared" }),
      'No account of the user\'s is named "Joint account"',
    );
  });

  test("turns a card into another kind, leaving its current account", async () => {
    const card = account("Deferred card", { kind: "card", settlesIntoAccountId: current.id });
    const call = await connect({ accounts: [current, card] });
    const edited = await call({ action: "edit", name: "Deferred card", kind: "current" });

    expect(edited.isError, edited.text).toBe(false);
    expect(edited.text).toContain("Deferred card (Riverside Bank), current account in EUR");
    expect(edited.text).not.toContain("Debited each month from");
  });

  test("refuses a new currency that would read the opening balance in other digits, until it is given", async () => {
    const pot = account("Pot", { kind: "savings", openingBalanceMinor: 12_345 });
    const call = await connect({ accounts: [pot] });

    expectRefusal(
      await call({ action: "edit", name: "Pot", currency: "JPY" }),
      "give opening_balance in JPY with the new currency",
    );

    const edited = await call({
      action: "edit",
      name: "Pot",
      currency: "JPY",
      opening_balance: "12,345",
    });

    expect(edited.isError, edited.text).toBe(false);
    expect(edited.text).toContain("Opening balance: 12,345 JPY.");
  });

  test("edits an account whose stored currency is off the list, which only a given currency is held to", async () => {
    const call = await connect({ accounts: [account("Indexed", { currency: "CLF" })] });
    const edited = await call({ action: "edit", name: "Indexed", new_name: "Indexed savings" });

    expect(edited.isError, edited.text).toBe(false);
    expect(edited.text).toContain("Indexed savings (Riverside Bank), current account in CLF");
  });

  test("refuses a card's current account on edit as on create", async () => {
    const card = account("Deferred card", { kind: "card", settlesIntoAccountId: current.id });
    const call = await connect({ accounts: [current, savings, card] });

    expectRefusal(
      await call({ action: "edit", name: "Current account", kind: "card" }),
      "A card needs settles_into",
    );
    expectRefusal(
      await call({ action: "edit", name: "Savings", settles_into: "Current account" }),
      "Only a card is debited from a current account",
    );
    expectRefusal(
      await call({ action: "edit", name: "Deferred card", settles_into: "Savings" }),
      "must be one of the user's open current accounts",
    );
  });

  test("refuses an empty new name", async () => {
    const call = await connect();

    expectRefusal(
      await call({ action: "edit", name: "Savings", new_name: "  " }),
      "These settings are not valid: An account needs a name.",
    );
  });

  test('sets the category of an account kept by its balance by name, "" for none (#31)', async () => {
    const book = account("Savings book", { kind: "savings", mode: "balance" });
    const call = await connect({ accounts: [book] });
    const cleared = await call({ action: "edit", name: "Savings book", category: "" });

    expect(cleared.isError, cleared.text).toBe(false);
    expect(cleared.text).toContain(
      "No category is chosen for them: each goes to its kind's fallback.",
    );

    // The categories tool lists the names an account's category is chosen from.
    const refused = await call({ action: "edit", name: "Savings book", category: "Nowhere" });

    expect(refused.isError, refused.text).toBe(true);
    expect(refused.text).toMatch(/A valid call: categories \{"action":"list"\}$/);
    expect(refused.text.length).toBeLessThan(2000);
  });

  test("an investment account or a loan takes no category for its movements (#411)", async () => {
    const plan = account("Index plan", { kind: "investment", mode: "balance" });
    const call = await connect({ accounts: [loan, plan] });

    const cleared = await call({ action: "edit", name: "Mortgage", category: "" });

    expect(cleared.isError, cleared.text).toBe(false);
    expect(cleared.text).toContain("It is a change in value, neither income nor expense");

    // Refused before the category is looked up: the name needs not exist, and the refusal gives a
    // call that works.
    const refused = await call({ action: "edit", name: "Index plan", category: "Anything" });

    expect(refused.isError, refused.text).toBe(true);
    expect(refused.text).toContain("is a change in value, neither income nor expense");
    expect(refused.text).toContain('"category":""');
    expect(refused.text.length).toBeLessThan(2000);
  });

  test("refuses a name two accounts share, until the institution tells them apart", async () => {
    const call = await connect({
      accounts: [account("Livret A"), account("Livret A", { institution: "Northbank" })],
    });

    const refused = await call({ action: "close", name: "Livret A" });

    expectRefusal(refused, "Livret A (Riverside Bank), Livret A (Northbank). Add institution");
    expect(refused.text).toContain(
      'A valid call: accounts {"action":"close","name":"Livret A","institution":"Riverside Bank"}',
    );

    const closed = await call({ action: "close", name: "Livret A", institution: "northbank" });

    expect(closed.isError, closed.text).toBe(false);
    expect(closed.text).toContain("Closed Livret A (Northbank)");
  });
});

describe("accounts close and reopen", () => {
  test("closes an account on a day, out of the totals, and reopens it", async () => {
    const call = await connect();
    const closed = await call({ action: "close", name: "Savings", closed_on: "2026-11-01" });

    expect(closed.isError, closed.text).toBe(false);
    expect(closed.text).toContain(
      "Closed Savings (Riverside Bank) on 2026-11-01: it keeps its lines and leaves the totals.",
    );
    expect((await call({ action: "list" })).text).toContain(
      "- Savings (Riverside Bank), savings account, closed on 2026-11-01: 0.00 EUR.",
    );

    const reopened = await call({ action: "reopen", name: "Savings" });

    expect(reopened.isError, reopened.text).toBe(false);
    expect(reopened.text).toContain(
      "Reopened Savings (Riverside Bank): it counts in the totals again.",
    );
    expect((await call({ action: "list" })).text).not.toContain("Closed accounts");
  });

  test("closes on today when no day is given", async () => {
    const call = await connect();
    const closed = await call({ action: "close", name: "Savings" });

    expect(closed.text).toContain(`Closed Savings (Riverside Bank) on ${TODAY}`);
  });

  test("refuses closing a closed account and reopening an open one", async () => {
    const call = await connect({ accounts: [account("Old savings", { closedOn: "2025-06-30" })] });

    expectRefusal(
      await call({ action: "close", name: "Old savings" }),
      "Old savings (Riverside Bank) is closed already, since 2025-06-30",
    );

    const open = await connect();

    expectRefusal(
      await open({ action: "reopen", name: "Savings" }),
      "Savings (Riverside Bank) is open",
    );
  });

  test("refuses a day that is not in the calendar", async () => {
    const call = await connect();

    expectRefusal(
      await call({ action: "close", name: "Savings", closed_on: "2026-02-30" }),
      "This day is not in the calendar",
    );
  });
});

describe("accounts note_balance", () => {
  test("notes a balance-mode account's balance, which list then gives", async () => {
    const call = await connect();

    const noted = await call({
      action: "note_balance",
      name: "Mortgage",
      day: "2026-10-31",
      balance: "-149,500.00",
    });

    expect(noted.isError, noted.text).toBe(false);
    expect(noted.text).toContain(
      "Noted: Mortgage (Riverside Bank) held -149,500.00 EUR at the end of 2026-10-31.",
    );
    expect((await call({ action: "list" })).text).toContain(
      "- Mortgage (Riverside Bank), loan, kept by a noted balance: -149,500.00 EUR;",
    );
  });

  test("refuses an account kept by its lines, and no balance", async () => {
    const call = await connect();

    expectRefusal(
      await call({ action: "note_balance", name: "Current account", day: TODAY, balance: "10" }),
      "Current account (Riverside Bank) is kept by its lines",
    );
    expectRefusal(await call({ action: "note_balance", name: "Mortgage" }), "note_balance needs");
  });

  test("corrects a noted balance, then removes it, and list follows (#274)", async () => {
    const call = await connect();
    const once = { action: "note_balance", name: "Mortgage", day: "2026-10-31", balance: "-10" };

    expect((await call(once)).isError).toBe(false);

    const corrected = await call({ ...once, balance: "-12" });

    expect(corrected.isError, corrected.text).toBe(false);
    expect(corrected.text).toContain("in place of the -10.00 EUR noted before");
    expect((await call({ action: "list" })).text).toContain("kept by a noted balance: -12.00 EUR;");

    const removed = await call({ ...once, balance: "" });

    expect(removed.isError, removed.text).toBe(false);
    expect(removed.text).toContain("Removed: the balance of -12.00 EUR noted on 2026-10-31");
    expect((await call({ action: "list" })).text).toContain("kept by a noted balance: 0.00 EUR;");
    expectRefusal(await call({ ...once, balance: "" }), "has no balance noted on 2026-10-31");
  });

  test("refuses a balance that is no amount in the account's currency", async () => {
    const call = await connect();

    expectRefusal(
      await call({ action: "note_balance", name: "Mortgage", balance: "about 10k" }),
      'balance must be an amount such as -1234.56 or -1,234.56, a decimal in EUR with a point for decimals; "about 10k" is not.',
    );
  });
});

describe("accounts set_expiry", () => {
  test("sets when a benefit account's credit expires, then takes it away", async () => {
    const call = await connect();

    const set = await call({ action: "set_expiry", line: credit.id, expires_on: "2027-01-31" });

    expect(set.isError, set.text).toBe(false);
    expect(set.text).toContain(
      "The credit of 2026-10-05 on MealCard (MealCard), MEALCARD CREDIT, now expires on 2027-01-31.",
    );
    expect(set.text).toContain("- 2027-01-31: 167.50 EUR expires.");

    const removed = await call({ action: "set_expiry", line: credit.id, expires_on: "" });

    expect(removed.isError, removed.text).toBe(false);
    expect(removed.text).toContain("now has no expiry");
    expect(removed.text).toContain("What expires when: no credit left has an expiry.");
  });

  test("refuses an expiry before the credit, a line that is no credit and an unknown line", async () => {
    const call = await connect();

    expectRefusal(
      await call({ action: "set_expiry", line: credit.id, expires_on: "2026-10-01" }),
      "cannot expire before the day it was credited, 2026-10-05",
    );
    expectRefusal(
      await call({ action: "set_expiry", line: spent.id, expires_on: "2027-01-31" }),
      "This line is no credit of a benefit account",
    );
    expectRefusal(
      await call({ action: "set_expiry", line: memoryId(), expires_on: "2027-01-31" }),
      "No line of the user's has this handle",
    );
    expectRefusal(
      await call({ action: "set_expiry", line: "not-a-handle", expires_on: "2027-01-31" }),
      "No line of the user's has this handle",
    );
    expectRefusal(
      await call({ action: "set_expiry", line: credit.id, expires_on: "next year" }),
      'expires_on is a day, YYYY-MM-DD, or "" to take the expiry away',
    );
  });

  test("points an unknown line to the search that gives the handles", async () => {
    const call = await connect();

    for (const line of [memoryId(), "not-a-handle", spent.id]) {
      const refused = await call({ action: "set_expiry", line, expires_on: "2027-01-31" });

      expect(refused.text).toMatch(/A valid call: lines \{"action":"search"\}$/);
    }
  });

  test("asks for the line and the day, with a call that works", async () => {
    const call = await connect();

    const neither = await call({ action: "set_expiry" });

    expectRefusal(neither, "set_expiry needs line and expires_on");
    expect(neither.text).toMatch(/A valid call: lines \{"action":"search"\}$/);

    const noDay = await call({ action: "set_expiry", line: credit.id });

    expectRefusal(noDay, "set_expiry needs line and expires_on");

    const written = /A valid call: accounts (\{.*\})$/.exec(noDay.text)?.[1] ?? "{}";
    const suggested = Schema.decodeUnknownSync(Suggested)(JSON.parse(written));

    expect(suggested.line).toBe(credit.id);
    expect((await call(suggested)).isError).toBe(false);
  });
});

describe("accounts delete", () => {
  test("deletes an account that holds nothing, which list then gives no more", async () => {
    const call = await connect();
    const deleted = await call({ action: "delete", name: "Savings" });

    expect(deleted.isError, deleted.text).toBe(false);
    expect(deleted.text).toContain("Deleted Savings (Riverside Bank): it held nothing");
    expect(deleted.text).toContain('Read the accounts with: accounts {"action":"list"}');

    const listed = await call({ action: "list" });

    expect(listed.text).not.toContain("Savings (Riverside Bank)");
    expect(listed.text).toContain("Current account (Riverside Bank)");
  });

  test("refuses an account that holds anything, with what it holds and the close call", async () => {
    const call = await connect();
    const refused = await call({ action: "delete", name: "Current account" });

    expectRefusal(
      refused,
      "Current account (Riverside Bank) cannot be deleted: it holds 1 line and an opening balance of 1,842.50 EUR.",
    );
    expect(refused.text).toContain("Close it instead: it keeps its history");
    expect(refused.text).toMatch(
      /A valid call: accounts \{"action":"close","name":"Current account","institution":"Riverside Bank"\}$/,
    );

    const listed = await call({ action: "list" });

    expect(listed.text).toContain("Current account (Riverside Bank)");
  });

  test("refuses an account a card is debited from, naming the card", async () => {
    const card = account("Deferred card", { kind: "card", settlesIntoAccountId: savings.id });
    const call = await connect({ ...ROWS, accounts: [current, savings, card] });
    const refused = await call({ action: "delete", name: "Savings" });

    expectRefusal(refused, "it holds the card Deferred card, debited from it.");
    expect(refused.text).toContain("edit each card's settles_into to another current account");
  });

  test("asks for the account's name, with a call that works", async () => {
    const call = await connect();

    expectRefusal(await call({ action: "delete" }), "delete needs the account's name");
  });

  test("show says first what keeps an account from deletion, or the call that deletes it", async () => {
    const call = await connect();
    const empty = await call({ action: "show", name: "Savings" });

    expect(empty.isError, empty.text).toBe(false);
    expect(empty.text).toContain(
      `Deleting it: it holds nothing, so it may be deleted for good, only on the user's word: accounts {"action":"delete","name":"Savings","institution":"Riverside Bank"}\nNo rule names it.`,
    );

    const held = await call({ action: "show", name: "Current account" });

    expect(held.text).toContain(
      "Deleting it: refused, it holds 1 line and an opening balance of 1,842.50 EUR. Close it instead: it keeps its history",
    );
    expect(held.text).not.toContain('{"action":"delete"');
  });

  test("refuses a closed account without telling it to close, with the show call", async () => {
    const old = account("Old savings", { kind: "savings", closedOn: "2026-06-30" });

    const call = await connect({
      accounts: [current, old],
      lines: [{ ...line(old.id, "2026-05-02", 1000, "INTEREST"), source: "manual" }],
    });

    const refused = await call({ action: "delete", name: "Old savings" });

    expectRefusal(refused, "It is closed already, since 2026-06-30");
    expect(refused.text).not.toContain("Close it instead");
    // A line entered by hand: no import to undo.
    expect(refused.text).toContain("1 line entered by hand, which nothing removes");
    expect(refused.text).not.toContain("import");
    expect(refused.text).toMatch(/A valid call: accounts \{"action":"show","name":"Old savings"/);
  });
});

/** A set_expiry call a refusal suggests, read back. */
const Suggested = Schema.Struct({
  action: Schema.String,
  line: Schema.String,
  expires_on: Schema.String,
});

describe("the write scope", () => {
  test.each<Arguments>([
    { action: "create", name: "Pot", kind: "savings" },
    { action: "edit", name: "Savings", new_name: "Pot" },
    { action: "close", name: "Savings" },
    { action: "reopen", name: "Savings" },
    { action: "note_balance", name: "Mortgage", day: TODAY, balance: "1" },
    { action: "set_expiry", line: credit.id, expires_on: "2027-01-31" },
    { action: "schedule", name: "Mortgage", schedule: SCHEDULE_EXAMPLE },
    { action: "delete", name: "Savings" },
  ])("refuses $action to a token that only reads, saying how to get it", async (args) => {
    const call = await connect(ROWS, reader);
    const refused = await call(args);

    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("choose Read and write on Gousset's consent page");

    const listed = await call({ action: "list" });

    expect(listed.text).not.toContain("Pot");
    expect(listed.text).not.toContain("Closed accounts");
    expect(listed.text).toContain("Savings (Riverside Bank)");
  });
});

/** A schedule call a refusal suggests, read back. */
const SuggestedSchedule = Schema.Struct({
  action: Schema.Literal("schedule"),
  name: Schema.String,
  institution: Schema.optional(Schema.String),
  schedule: Schema.String,
});

const suggestedSchedule = (text: string) =>
  Schema.decodeUnknownSync(SuggestedSchedule)(
    JSON.parse(/A valid call: accounts (\{.*\})$/.exec(text)?.[1] ?? "{}"),
  );

// Issue #286: what is refused before the schedule is read. Setting one, its matching and its split
// are tried end to end, on the built app and a real database (loan-schedule-mcp.spec).
describe("accounts schedule", () => {
  test("asks for the loan and its table, with a valid call holding a table of three rows", async () => {
    const call = await connect();

    const refused = await call({ action: "schedule", name: "Mortgage" });

    expectRefusal(refused, "schedule needs the loan's name, as list writes it, and schedule");
    expect(suggestedSchedule(refused.text)).toEqual({
      action: "schedule",
      name: "Mortgage",
      schedule: SCHEDULE_EXAMPLE,
    });

    const noName = await call({ action: "schedule", schedule: SCHEDULE_EXAMPLE });

    expectRefusal(noName, "schedule needs");
    expect(suggestedSchedule(noName.text).name).toBe("Home loan");
  });

  test("refuses an unknown name with the user's accounts, never writing the table back", async () => {
    const call = await connect();
    const long = [SCHEDULE_EXAMPLE, ...Array.from({ length: 500 }, () => "2026-05-10;1;1;1;1;1")];

    const refused = await call({ action: "schedule", name: "Nowhere", schedule: long.join("\n") });

    expectRefusal(refused, 'No account of the user\'s is named "Nowhere"');
    expect(refused.text).toContain("Mortgage (Riverside Bank)");
    expect(suggestedSchedule(refused.text).schedule).toBe(SCHEDULE_EXAMPLE);
  });

  test("refuses a table past its characters before reading it, within an error's size", async () => {
    const call = await connect();

    const refused = await call({
      action: "schedule",
      name: "Mortgage",
      schedule: "9".repeat(MAX_SCHEDULE_TEXT + 1),
    });

    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("The arguments of accounts are not valid");
    expect(refused.text.length).toBeLessThanOrEqual(2000);
  });
});

/** Each reason a schedule is refused for (`ScheduleRefused`), with what its refusal says. */
const REASONS = [
  { refused: new ScheduleRefused({ reason: "empty" }), said: "The schedule has no instalment" },
  { refused: new ScheduleRefused({ reason: "too_many" }), said: "more than 600 instalments" },
  {
    refused: new ScheduleRefused({ reason: "columns", detail: "day, left" }),
    said: "The schedule's header names no column for a day, capital left.",
  },
  {
    refused: new ScheduleRefused({ reason: "day", row: 2, detail: "31/02/2026" }),
    said: 'Row 2 (row 1 is the first line after the header) has no day that can be read: "31/02/2026".',
  },
  {
    refused: new ScheduleRefused({ reason: "amount", row: 3, detail: "interest: abc" }),
    said: "Row 3 (row 1 is the first line after the header) has an amount (interest: abc) that cannot be read: write each amount in EUR",
  },
  {
    refused: new ScheduleRefused({ reason: "order", row: 2, detail: "2026-01-10" }),
    said: "Row 2 (row 1 is the first line after the header) is due on 2026-01-10, not after the row before it",
  },
  {
    refused: new ScheduleRefused({ reason: "sum", row: 1 }),
    said: "Row 1 (row 1 is the first line after the header): its instalment is not its interest, insurance and capital added up",
  },
  {
    refused: new ScheduleRefused({ reason: "capital_left", row: 2 }),
    said: "Row 2 (row 1 is the first line after the header): its capital left is not the row before's less this row's capital",
  },
  {
    refused: new ScheduleRefused({ reason: "over_borrowed", row: 3 }),
    said: "Row 3 (row 1 is the first line after the header): the capital repaid up to it passes the capital owed before the first row",
  },
  {
    refused: new ScheduleRefused({ reason: "not_a_loan" }),
    said: "Current account (Riverside Bank) is no loan: a schedule goes to an account of kind loan.",
  },
  {
    refused: new ScheduleRefused({ reason: "changed" }),
    said: "Current account (Riverside Bank) changed while its schedule was read (its kind or its currency): nothing was kept. Send the schedule again.",
  },
];

/** Every reason `ScheduleRefused` has: a new one fails to compile here until it has its words. */
const EVERY_REASON = {
  empty: true,
  too_many: true,
  columns: true,
  day: true,
  amount: true,
  order: true,
  sum: true,
  capital_left: true,
  over_borrowed: true,
  not_a_loan: true,
  changed: true,
} as const satisfies { readonly [Reason in ScheduleRefused["reason"]]: true };

describe("a schedule's refusals, in words", () => {
  test.each(REASONS)("says what is wrong: $refused.reason", ({ refused, said }) => {
    const text = scheduleRefusedText(refused, current);

    expect(text).toContain(said);
    // With its example call, it stays within an error's size.
    expect(text.length + JSON.stringify(SCHEDULE_EXAMPLE).length).toBeLessThan(1700);
  });

  test("has words for each of the 11 reasons", () => {
    expect(REASONS.map(({ refused }) => refused.reason).toSorted()).toEqual(
      Object.keys(EVERY_REASON).toSorted(),
    );
    expect(REASONS).toHaveLength(11);
  });
});

describe("the lines a schedule set again freed, in words", () => {
  test("names each freed line: its day, amount, label and handle, a whole expense again", () => {
    const text = freedText([
      {
        id: "line-3",
        bookedOn: "2026-03-10",
        label: "ECH PRET 0001234",
        amount: { minor: -64_000, currency: "EUR" },
      },
      {
        id: "line-4",
        bookedOn: "2026-04-10",
        label: "",
        amount: { minor: -64_000, currency: "EUR" },
      },
    ]).join("\n");

    expect(text).toBe(
      [
        "Freed, each a whole expense again (no instalment of this schedule has its day and amount):",
        '- 2026-03-10: -640.00 EUR, "ECH PRET 0001234"; line: line-3',
        '- 2026-04-10: -640.00 EUR, ""; line: line-4',
      ].join("\n"),
    );
  });

  test("says nothing when every line kept its instalment", () => {
    expect(freedText([])).toEqual([]);
  });
});

describe("the accounts tool, writing", () => {
  test("says it writes, that a repeat is not harmless, and shows how to create", async () => {
    expect(accountsTool.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(accountsTool.description).toContain("a repeat makes a second account: list first");
    expect(accountsTool.description.length).toBeLessThan(2000);

    // The examples moved to create's help (#387).
    const call = await connectBanks(reader);
    const { text } = await call({ action: "help", about: "create" });

    expect(text).toContain('{"action":"create",');
  });

  // Since #387 the schedule's detail is in its help, which says it where the description cannot.
  test("says the schedule action and its table in its help", async () => {
    expect(JSON.stringify(accountsTool.inputSchema)).toContain('"schedule"');

    const call = await connectBanks(reader);
    const { text } = await call({ action: "help", about: "schedule" });

    expect(text).toContain("schedule (a write): a loan's amortization schedule, the bank's table");
    expect(text).toContain("capital left (capital restant dû)");
    expect(text).toContain("At most 600 rows.");
  });

  test("says in the schedule help what setting one does and what refuses it, and its size", async () => {
    const call = await connectBanks(reader);
    const { text: schema } = await call({ action: "help", about: "schedule" });

    expect(schema).toContain("The text holds at most 200,000 characters.");
    expect(schema).toContain(
      "It replaces the loan's schedule: a line that paid an instalment of the same day and amount keeps it, as the user left it (its category too); every other line that paid one is freed, a whole expense again, and the result names it.",
    );
    expect(schema).toContain(
      "its interest and insurance stay its expense, its capital is the debt going down, set aside.",
    );
    expect(schema).toContain(
      "Refused, nothing kept: a header without those columns, a row that does not add up or chain, a text past these sizes, an account that is no loan, a loan whose kind or currency changed meanwhile",
    );
  });
});

// Issue #209: the user's banks through the accounts tool. `Institutions` keeps them here in memory,
// enough for the tool's words and refusals; what they do to the accounts is tried end to end
// (apps/e2e/tests/banks-mcp.spec.ts).

const NORTHBANK: InstitutionSummary = {
  id: memoryId(),
  name: "Northbank",
  look: { color: "teal", logo: "0123456789abcdef" },
  accounts: { open: 4, closed: 0 },
};

const NORTH_BANK: InstitutionSummary = {
  id: memoryId(),
  name: "NorthBank",
  look: { color: null, logo: null },
  accounts: { open: 1, closed: 0 },
};

const HARBOR: InstitutionSummary = {
  id: memoryId(),
  name: "Harbor Broker",
  look: { color: null, logo: null },
  accounts: { open: 0, closed: 1 },
};

const LAKESIDE: InstitutionSummary = {
  id: memoryId(),
  name: "Lakeside Bank",
  look: { color: null, logo: null },
  accounts: { open: 0, closed: 0 },
};

/** The accounts at those banks: the same ids, so that each bank's total is its own. */
const BANK_ROWS: MemoryRows = {
  accounts: [
    account("Everyday account", { institution: "Northbank", openingBalanceMinor: 120_000 }),
    account("Rainy day pot", {
      kind: "savings",
      institution: "Northbank",
      openingBalanceMinor: 30_000,
    }),
    account("Home loan", {
      kind: "loan",
      mode: "balance",
      institution: "Northbank",
      openingBalanceMinor: -50_000,
    }),
    account("Dollar account", {
      institution: "Northbank",
      currency: "USD",
      openingBalanceMinor: 10_000,
    }),
    account("Old savings", {
      kind: "savings",
      institution: "NorthBank",
      openingBalanceMinor: 5000,
    }),
    account("Closed pot", {
      kind: "savings",
      institution: "Harbor Broker",
      closedOn: "2025-06-30",
    }),
    account("Cash", { institution: null, openingBalanceMinor: 2000 }),
  ],
  institutions: [NORTHBANK, NORTH_BANK, HARBOR, LAKESIDE].map((bank) => ({
    id: bank.id,
    name: bank.name,
    color: bank.look.color,
    logoSha: null,
  })),
};

/** The user's banks in memory, changed by each call as `Institutions` changes them. */
function banksOf(start: ReadonlyArray<InstitutionSummary>) {
  const banks = [...start];
  const indexOf = (institutionId: string) => banks.findIndex((bank) => bank.id === institutionId);

  return Layer.mock(Institutions, {
    list: () => Effect.sync(() => banks.toSorted((a, b) => a.name.localeCompare(b.name))),
    edit: (_owner, institutionId, edit) =>
      Effect.gen(function* () {
        const index = indexOf(institutionId);
        const found = banks[index];
        const name = edit.name?.trim();

        if (found === undefined) {
          return yield* new InstitutionNotFound({ institutionId });
        }

        if (name === "") {
          return yield* new InstitutionNameRefused({ reason: "blank" });
        }

        const taken = banks.find((bank) => bank.name === name && bank.id !== institutionId);

        if (taken !== undefined) {
          return yield* new InstitutionNameTaken({ name: taken.name });
        }

        const edited: InstitutionSummary = {
          ...found,
          name: name ?? found.name,
          look: { ...found.look, color: edit.color === undefined ? found.look.color : edit.color },
        };

        banks[index] = edited;

        return edited;
      }),
    setLogo: (_owner, institutionId) =>
      Effect.gen(function* () {
        const index = indexOf(institutionId);
        const found = banks[index];

        if (found === undefined) {
          return yield* new InstitutionNotFound({ institutionId });
        }

        const look = { ...found.look, logo: "fedcba9876543210" };

        banks[index] = { ...found, look };

        return look;
      }),
    removeLogo: (_owner, institutionId) =>
      Effect.gen(function* () {
        const index = indexOf(institutionId);
        const found = banks[index];

        if (found === undefined) {
          return yield* new InstitutionNotFound({ institutionId });
        }

        const look = { ...found.look, logo: null };

        banks[index] = { ...found, look };

        return look;
      }),
    merge: (_owner, institutionId, intoId) =>
      Effect.gen(function* () {
        const from = banks[indexOf(institutionId)];
        const into = banks[indexOf(intoId)];

        if (from === undefined || into === undefined) {
          return yield* new InstitutionNotFound({ institutionId });
        }

        if (from.id === into.id) {
          return yield* new InstitutionMergeRefused({ institutionId });
        }

        const kept: InstitutionSummary = {
          ...into,
          look: {
            color: into.look.color ?? from.look.color,
            logo: into.look.logo ?? from.look.logo,
          },
          accounts: {
            open: into.accounts.open + from.accounts.open,
            closed: into.accounts.closed + from.accounts.closed,
          },
        };

        banks[indexOf(intoId)] = kept;
        banks.splice(indexOf(institutionId), 1);

        return {
          into: kept,
          merged: from.name,
          accountsMoved: from.accounts.open + from.accounts.closed,
        };
      }),
    delete: (_owner, institutionId) =>
      Effect.gen(function* () {
        const found = banks[indexOf(institutionId)];

        if (found === undefined) {
          return yield* new InstitutionNotFound({ institutionId });
        }

        const accounts = found.accounts.open + found.accounts.closed;

        if (accounts > 0) {
          return yield* new InstitutionHasAccounts({ institutionId, name: found.name, accounts });
        }

        banks.splice(indexOf(institutionId), 1);

        return { name: found.name };
      }),
  });
}

const connectBanks = (caller: Caller = writer) =>
  connect(BANK_ROWS, caller, banksOf([NORTHBANK, NORTH_BANK, HARBOR, LAKESIDE]));

/** A PNG's first bytes, made here: no real picture. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);

/** That logo in base64, as the tool takes it. */
const PNG_BASE64 = Buffer.from(PNG).toString("base64");

/** An SVG, in base64: a picture a logo may not be. */
const SVG_BASE64 = Buffer.from("<svg></svg>").toString("base64");

/** The line of one bank in an `institutions` answer, empty when it is not listed. */
const bankLine = (text: string, name: string) =>
  text.split("\n").find((line) => line.startsWith(`- ${name}:`)) ?? "";

describe("accounts institutions (#209)", () => {
  test("lists each bank with its accounts, its look, and its open accounts' total per currency, loans included", async () => {
    const call = await connectBanks(reader);
    const { text, isError } = await call({ action: "institutions" });

    expect(isError, text).toBe(false);
    expect(text).toContain("The user's 4 banks, by name");
    expect(text).toContain(`at the end of ${TODAY}, loans included`);

    // 1,200.00 + 300.00 - 500.00 (the loan) in EUR, and the dollars apart, never converted.
    expect(bankLine(text, "Northbank")).toBe(
      "- Northbank: 4 accounts, colour teal, a logo; totals per currency, not converted: 1,000.00 EUR, 100.00 USD.",
    );
    expect(bankLine(text, "NorthBank")).toBe("- NorthBank: 1 account; total 50.00 EUR.");
    expect(bankLine(text, "Harbor Broker")).toBe(
      "- Harbor Broker: 1 account (1 closed); no open account.",
    );
    expect(bankLine(text, "Lakeside Bank")).toBe("- Lakeside Bank: no account; no open account.");
    expect(text).toContain("Open accounts at no bank: 1; total 20.00 EUR.");
    expect(text).not.toMatch(/[\da-f]{8}-[\da-f]{4}-/);
  });

  test("says when the user has no bank, and how one is made", async () => {
    const call = await connect(ROWS, reader, banksOf([]));
    const { text, isError } = await call({ action: "institutions" });

    expect(isError, text).toBe(false);
    expect(text).toContain("The user has no bank yet");
    expect(text).toContain('accounts {"action":"edit",');
  });
});

describe("accounts institution_edit (#209)", () => {
  test("renames a bank, gives it a colour and a logo in one call", async () => {
    const call = await connectBanks();

    const edited = await call({
      action: "institution_edit",
      institution: "Harbor Broker",
      new_name: "Harbor Brokerage",
      color: "indigo",
      logo: PNG_BASE64,
    });

    expect(edited.isError, edited.text).toBe(false);
    expect(edited.text).toContain(
      "Renamed the bank Harbor Broker to Harbor Brokerage: its accounts follow.",
    );
    expect(edited.text).toContain("Harbor Brokerage's avatar is now drawn on indigo.");
    expect(edited.text).toContain("Harbor Brokerage's logo is set");
    expect(edited.text).toContain('Read the banks with: accounts {"action":"institutions"}');

    const listed = await call({ action: "institutions" });

    expect(bankLine(listed.text, "Harbor Brokerage")).toContain("colour indigo, a logo");
  });

  test('removes a logo with "", and gives back the automatic colour', async () => {
    const call = await connectBanks();

    const edited = await call({
      action: "institution_edit",
      institution: "Northbank",
      color: "automatic",
      logo: "",
    });

    expect(edited.isError, edited.text).toBe(false);
    expect(edited.text).toContain("Northbank has no logo any more: its initials are shown.");
    expect(edited.text).toContain("an automatic colour, chosen from its name");

    const listed = await call({ action: "institutions" });

    expect(bankLine(listed.text, "Northbank")).toMatch(/^- Northbank: 4 accounts; /);
  });

  test("finds a bank in another case when only one is so named", async () => {
    const call = await connectBanks();

    const edited = await call({
      action: "institution_edit",
      institution: "lakeside bank",
      color: "red",
    });

    expect(edited.isError, edited.text).toBe(false);
    expect(edited.text).toContain("Lakeside Bank's avatar is now drawn on red.");
  });

  test("refuses a logo that is no PNG, JPEG nor WebP before anything changes, its base64 never written back", async () => {
    const call = await connectBanks();

    const refused = await call({
      action: "institution_edit",
      institution: "Northbank",
      new_name: "North Bank",
      logo: SVG_BASE64,
    });

    expectRefusal(refused, "logo is neither PNG, JPEG nor WebP");
    expect(refused.text).toContain("<base64 of a PNG, JPEG or WebP, 256 KiB at most>");
    expect(refused.text).not.toContain(SVG_BASE64);
    expect(bankLine((await call({ action: "institutions" })).text, "Northbank")).not.toBe("");
  });

  test("refuses a logo that is not base64", async () => {
    const call = await connectBanks();

    expectRefusal(
      await call({ action: "institution_edit", institution: "Northbank", logo: "not base64!" }),
      "logo is not valid base64",
    );
  });

  test("refuses a name another bank has, proposing to merge them", async () => {
    const call = await connectBanks();

    const refused = await call({
      action: "institution_edit",
      institution: "NorthBank",
      new_name: "Northbank",
    });

    expectRefusal(refused, 'Another bank of the user\'s is named "Northbank" already');
    expect(refused.text).toContain(
      'A valid call: accounts {"action":"institution_merge","institution":"NorthBank","into":"Northbank"}',
    );
  });

  test("refuses a call with nothing to change", async () => {
    const call = await connectBanks();

    expectRefusal(
      await call({ action: "institution_edit", institution: "Northbank" }),
      "institution_edit needs institution",
    );
  });

  test("refuses an unknown bank, naming the user's banks, and a name two banks share but for its case", async () => {
    const call = await connectBanks();

    const unknown = await call({
      action: "institution_edit",
      institution: "Southbank",
      color: "red",
    });

    expectRefusal(unknown, 'No bank of the user\'s is named "Southbank". Their banks: ');

    for (const name of ["Northbank", "NorthBank", "Harbor Broker", "Lakeside Bank"]) {
      expect(unknown.text).toContain(name);
    }

    const alike = await call({
      action: "institution_edit",
      institution: "northbank",
      color: "red",
    });

    expectRefusal(alike, 'No bank of the user\'s is named "northbank" exactly.');
  });

  test("is refused to a connection allowed to read only", async () => {
    const call = await connectBanks(reader);

    const refused = await call({
      action: "institution_edit",
      institution: "Northbank",
      color: "red",
    });

    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("this connection was allowed to read only");
  });
});

describe("accounts institution_merge (#209)", () => {
  test("moves the accounts of one spelling to the other, which keeps its look", async () => {
    const call = await connectBanks();

    const merged = await call({
      action: "institution_merge",
      institution: "NorthBank",
      into: "Northbank",
    });

    expect(merged.isError, merged.text).toBe(false);
    expect(merged.text).toContain(
      "Merged NorthBank into Northbank: 1 account moved, and NorthBank deleted. Northbank now has 5 accounts, colour teal, a logo.",
    );

    const listed = await call({ action: "institutions" });

    expect(bankLine(listed.text, "NorthBank")).toBe("");
  });

  test("refuses a bank merged into itself, with another bank to merge it into", async () => {
    const call = await connectBanks();

    const refused = await call({
      action: "institution_merge",
      institution: "Harbor Broker",
      into: "Harbor Broker",
    });

    expectRefusal(refused, "Harbor Broker cannot be merged into itself");
    expect(refused.text).not.toContain('"into":"Harbor Broker"');
  });

  test("refuses an unknown bank kept, with a valid call", async () => {
    const call = await connectBanks();

    const refused = await call({
      action: "institution_merge",
      institution: "NorthBank",
      into: "Southbank",
    });

    expectRefusal(refused, 'No bank of the user\'s is named "Southbank"');
    expect(refused.text).not.toContain('"into":"NorthBank"');
  });

  test("refuses a call without into", async () => {
    const call = await connectBanks();

    expectRefusal(
      await call({ action: "institution_merge", institution: "NorthBank" }),
      "institution_merge needs institution, the bank merged away, and into, the bank kept",
    );
  });
});

describe("accounts institution_delete (#209)", () => {
  test("deletes a bank no account is at", async () => {
    const call = await connectBanks();
    const deleted = await call({ action: "institution_delete", institution: "Lakeside Bank" });

    expect(deleted.isError, deleted.text).toBe(false);
    expect(deleted.text).toContain("Deleted the bank Lakeside Bank: no account was at it.");
    expect(bankLine((await call({ action: "institutions" })).text, "Lakeside Bank")).toBe("");
  });

  test("refuses a bank an account is at, closed or not, proposing to merge it", async () => {
    const call = await connectBanks();
    const refused = await call({ action: "institution_delete", institution: "Harbor Broker" });

    expectRefusal(refused, "Harbor Broker cannot be deleted: 1 account, open or closed, is at it.");
    expect(refused.text).toContain('A valid call: accounts {"action":"institution_merge",');
  });
});

describe("the accounts tool, its banks", () => {
  // Since #387 each bank action's sentence is in its help, not in the action field.
  test("says the bank actions in the schema, and each in its help", async () => {
    const schema = JSON.stringify(accountsTool.inputSchema);

    for (const action of [
      "institutions",
      "institution_edit",
      "institution_merge",
      "institution_delete",
    ]) {
      expect(schema).toContain(`"${action}"`);
    }

    const call = await connectBanks(reader);
    const merge = await call({ action: "help", about: "institution_merge" });
    const remove = await call({ action: "help", about: "institution_delete" });

    expect(merge.text).toContain(
      "institution_merge (a write): moves the accounts of institution to into",
    );
    expect(remove.text).toContain(
      "institution_delete (a write): a bank no account is at, open or closed.",
    );
  });
});

// #328: every action answers help; the bank actions come after the others, in the schema's order.
describe("the accounts tool's help, its banks", () => {
  const BANK_ACTIONS = [
    "institutions",
    "institution_edit",
    "institution_merge",
    "institution_delete",
  ];

  test("lists each bank action, one line each, after delete, to a read-only token", async () => {
    const call = await connectBanks(reader);
    const { text, isError } = await call({ action: "help" });

    expect(isError, text).toBe(false);

    const at = ["delete", ...BANK_ACTIONS].map((action) => text.indexOf(`\n- ${action}: `));

    expect(at.every((index) => index > 0)).toBe(true);
    expect(at).toStrictEqual(at.toSorted((left, right) => left - right));
    expect(text).toContain(
      "\n- institution_merge: moves the accounts of institution to into, which keeps its look, then deletes institution (writes).",
    );
  });

  test("answers a bank action's detail and a valid call", async () => {
    const call = await connectBanks(reader);
    const { text, isError } = await call({ action: "help", about: "institution_merge" });

    expect(isError, text).toBe(false);
    expect(text).toMatch(/^accounts institution_merge: moves the accounts of institution to into/);
    expect(text).toContain("taking the other's colour or logo when it has none");
    expect(text).toContain("a bank merged into itself");
    expect(text).toMatch(
      /\n\nA call: accounts \{"action":"institution_merge","institution":"NorthBank","into":"Northbank"\}$/,
    );

    const edit = await call({ action: "help", about: "institution_edit" });

    expect(edit.text).toContain("256 KiB at most");
    expect(edit.text).toContain("or automatic: chosen from its name");
  });

  test("names the bank actions among those about takes, in the schema's order", async () => {
    const call = await connectBanks(reader);
    const wrong = await call({ action: "help", about: "banks" });

    // The actions come first, then the fields with help (#387).
    expectRefusal(
      wrong,
      `about takes one of: list, show, create, edit, close, reopen, note_balance, set_expiry, schedule, delete, ${BANK_ACTIONS.join(", ")}, name,`,
    );
  });
});

describe("what an account is recognised by (#458)", () => {
  // The first of the invented IBANs (`packages/fixture/src/ibans.ts`).
  const iban = "FR7699999000010001234567809";

  test('edit takes iban and number, show gives them, and "" clears each', async () => {
    const call = await connect();

    const before = await call({ action: "show", name: "Current account" });

    expect(before.text).not.toContain("Recognised in imported files by");

    const set = await call({
      action: "edit",
      name: "Current account",
      iban: iban.toLowerCase(),
      number: "12345678901",
    });

    expect(set.isError, set.text).toBe(false);

    const shown = await call({ action: "show", name: "Current account" });

    expect(shown.text).toContain(
      `Recognised in imported files by: IBAN ${iban}, account number 12345678901.`,
    );

    await call({ action: "edit", name: "Current account", number: "" });

    const cleared = await call({ action: "show", name: "Current account" });

    expect(cleared.text).toContain(`Recognised in imported files by: IBAN ${iban}.`);

    await call({ action: "edit", name: "Current account", iban: "" });

    const none = await call({ action: "show", name: "Current account" });

    expect(none.text).not.toContain("Recognised in imported files by");
  });

  test("an IBAN another account has, or one whose check digits are wrong, is refused", async () => {
    const call = await connect();

    await call({ action: "edit", name: "Current account", iban });

    expectRefusal(
      await call({ action: "edit", name: "Savings", iban }),
      "Current account (Riverside Bank) has this IBAN already",
    );

    expectRefusal(
      await call({
        action: "edit",
        name: "Savings",
        iban: `${iban.slice(0, 2)}00${iban.slice(4)}`,
      }),
      "check digits do not hold",
    );
  });
});
