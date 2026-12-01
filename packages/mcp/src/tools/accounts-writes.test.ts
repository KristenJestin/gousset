import {
  DataExport,
  Expenses,
  ImportProfiles,
  Imports,
  MAX_SCHEDULE_TEXT,
  Merchants,
  MonthFacts,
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
import type { AccountRecord, MemoryLine, MemoryRows } from "@gousset/core";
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
    issuerAliases: [],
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
async function connect(rows: MemoryRows = ROWS, caller: Caller = writer) {
  const runtime = ManagedRuntime.make(
    Layer.mergeAll(
      memoryAccountStore(new Map([[caller.userId, rows]])),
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
    const call = await connect();
    const cleared = await call({ action: "edit", name: "Mortgage", category: "" });

    expect(cleared.isError, cleared.text).toBe(false);
    expect(cleared.text).toContain(
      "No category is chosen for them: each goes to its kind's fallback.",
    );

    // The categories tool lists the names an account's category is chosen from.
    const refused = await call({ action: "edit", name: "Mortgage", category: "Nowhere" });

    expect(refused.isError, refused.text).toBe(true);
    expect(refused.text).toMatch(/A valid call: categories \{"action":"list"\}$/);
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
    said: "Row 3 (row 1 is the first line after the header): the capital repaid up to it passes what was borrowed",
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
  test("says it writes, that a repeat is not harmless, and shows how to create", () => {
    expect(accountsTool.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(accountsTool.description).toContain('{"action":"create",');
    expect(accountsTool.description.length).toBeLessThan(2048);
  });

  test("says the schedule action and its table where its arguments are: the description is at its cap", () => {
    const schema = JSON.stringify(accountsTool.inputSchema);

    expect(schema).toContain('"schedule"');
    expect(schema).toContain(
      "schedule (a write): a loan's amortization schedule, the bank's table",
    );
    expect(schema).toContain("capital left (capital restant dû)");
    expect(schema).toContain("At most 600 rows.");
  });

  test("says in the schedule field what setting one does and what refuses it, and its size", () => {
    const schema = JSON.stringify(accountsTool.inputSchema);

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
