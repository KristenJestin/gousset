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
  Today,
  Transfers,
  memoryAccountStore,
  memoryCategoryStore,
  memoryLineStore,
} from "@gousset/core";
import { storedAs } from "@gousset/core/account-values";
import type { AccountRecord, PlannedAccount, PlannedPayment, PlannedRows } from "@gousset/core";
import { UserData } from "@gousset/db/user-data";
import { Effect, Layer } from "effect";
import { describe, expect, test } from "vite-plus/test";

import { goussetServer } from "../gousset";
import { ERROR_LIMIT, RESULT_LIMIT } from "../results";
import { callText, connectInProcess } from "../test-client";
import type { Caller } from "../tool";

// `planned` `month` (#283) and what `month` `summary` says of the planned payments (#281), through
// the official client: the invented March of #277, read on 2026-03-20, from the rows a
// `PlannedFacts` of the test's gives. The reads of the database are the end-to-end tests'
// (planned-review.spec). Every name and amount is invented.

const reader: Caller = { userId: "ada", canWrite: false, currency: "EUR" };
const TODAY = "2026-03-20";
const eur = (minor: number) => ({ minor, currency: "EUR" });

const CURRENT: PlannedAccount = {
  id: "current",
  name: "Everyday account",
  institution: null,
  currency: "EUR",
  kind: "current",
};

function payment(
  id: string,
  name: string,
  kind: "expense" | "income",
  minor: number,
  schedule: Partial<PlannedPayment["schedule"]> = {},
  tolerance: PlannedPayment["tolerance"] = { kind: "exact" },
): PlannedPayment {
  return {
    id,
    name,
    kind,
    amount: eur(minor),
    tolerance,
    amounts: [{ from: schedule.startsOn ?? "2026-01-01", amount: eur(minor), tolerance }],
    account: CURRENT,
    category: null,
    merchant: null,
    labelPattern: null,
    schedule: {
      rhythm: "monthly",
      every: 1,
      dayRule: "start_day",
      shift: "none",
      startsOn: "2026-01-01",
      endsOn: null,
      count: null,
      endedOn: null,
      ...schedule,
    },
    pausedSince: null,
    endedOn: null,
  };
}

const MARCH: PlannedRows = {
  country: "FR",
  payments: [
    payment(
      "insurance",
      "Car insurance",
      "expense",
      64_000,
      { rhythm: "yearly", startsOn: "2026-03-15", shift: "after" },
      { kind: "percent", percent: 5 },
    ),
    payment("phone", "Phone - Mobileco", "expense", 999),
    payment(
      "salary",
      "Salary - Example Corp",
      "income",
      215_000,
      { dayRule: "last_business_day", startsOn: "2026-01-30" },
      { kind: "percent", percent: 5 },
    ),
  ],
  skips: [],
  matches: [
    {
      paymentId: "insurance",
      occursOn: "2026-03-15",
      lineId: "0190a7f0-0000-7000-8000-000000000001",
      byUser: false,
      label: "PRLV CAR INSURANCE EXAMPLE 2026",
      bookedOn: "2026-03-16",
      amountMinor: -65_210,
    },
  ],
  instalments: [],
};

/** The current account, -656.30 today (the insurance and a bakery run). */
const CURRENT_RECORD: AccountRecord = {
  id: "current",
  name: "Everyday account",
  ...storedAs("current"),
  institution: null,
  currency: "EUR",
  mode: "lines",
  openingBalanceMinor: -65_630,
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
};

/** The official client, on `rows` and Ada's current account, today being `day`. */
function connect(rows: PlannedRows = MARCH, day = TODAY) {
  return connectInProcess(
    goussetServer,
    {
      run: (effect) =>
        Effect.runPromiseExit(
          Effect.provide(
            effect,
            Layer.mergeAll(
              memoryAccountStore(new Map([["ada", { accounts: [CURRENT_RECORD] }]])),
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
              Layer.mock(Institutions, {}),
              Layer.succeed(Subscriptions, {
                charges: () => Effect.succeed([]),
                marksAPlanFor: () => Effect.succeed(false),
                purchaseFacts: () => Effect.succeed({ notes: new Map(), receipts: [] }),
                markInstalments: () => Effect.void,
                clearInstalments: () => Effect.void,
                accountOf: () => Effect.succeed(null),
              }),
              // A month of no line: the summary reads it, then what is planned.
              Layer.succeed(MonthFacts, {
                read: () =>
                  Effect.succeed({
                    accounts: [],
                    categories: [],
                    parts: [],
                    transfers: [],
                    merchants: [],
                    aliases: [],
                    firstDay: null,
                    benefitLines: [],
                    reach: [],
                    subjects: [],
                    entrySubjects: [],
                    charges: [],
                    maybeRefunds: [],
                  }),
              }),
              Layer.succeed(PlannedFacts, { read: () => Effect.succeed(rows) }),
              Layer.mock(Investments, {}),
              Layer.mock(HandPrices, {}),
              Layer.succeed(Today, { day: Effect.succeed(day) }),
            ),
          ),
        ),
    },
    reader,
    "2025-11-25",
  );
}

describe("planned month", () => {
  test("reads March on 2026-03-20: the phone late, the insurance changed, the salary to come", async () => {
    const client = await connect();

    const { text, isError } = await callText(client, "planned", {
      action: "month",
      month: "2026-03",
    });

    expect(isError, text).toBe(false);
    expect(text).toContain("Planned payments of 2026-03, read on 2026-03-20");

    expect(text).toContain(
      "- 2026-03-01: Phone - Mobileco, expense from Everyday account, 9.99 EUR: late (its window passed with no line)",
    );

    expect(text).toContain(
      '- 2026-03-16 (its own day 2026-03-15): Car insurance, expense from Everyday account, 640.00 EUR: paid, amount changed by +12.10 EUR, by 652.10 EUR on 2026-03-16, "PRLV CAR INSURANCE EXAMPLE 2026"',
    );

    expect(text).toContain(
      "- 2026-03-31: Salary - Example Corp, income into Everyday account, 2,150.00 EUR: to come",
    );

    expect(text).toContain("Still to come in 2026-03");
    expect(text).toContain("incomes 2,150.00 EUR, expenses 0.00 EUR");

    expect(text).toContain(
      "Everyday account: -656.30 EUR today, 1,493.70 EUR expected at the month's end",
    );

    expect(text.length).toBeLessThan(RESULT_LIMIT);
  });

  test("help names the month action", async () => {
    const client = await connect();
    const { text } = await callText(client, "planned", { action: "help" });

    expect(text).toContain("- month:");
  });

  test("refuses a month to come, with a valid call", async () => {
    const client = await connect();

    const { text, isError } = await callText(client, "planned", {
      action: "month",
      month: "2026-04",
    });

    expect(isError).toBe(true);
    expect(text).toContain('planned {"action":"month","month":"2026-03"}');
    expect(text.length).toBeLessThan(ERROR_LIMIT);
  });

  test("says when the month has no planned occurrence", async () => {
    const client = await connect({ ...MARCH, payments: [], matches: [] });
    const { text, isError } = await callText(client, "planned", { action: "month" });

    expect(isError, text).toBe(false);
    expect(text).toContain("No planned payment nor loan's instalment is due in 2026-03.");
  });
});

describe("month summary with planned payments", () => {
  test("says what is still to come, each account's end of month, and flags the late and the changed", async () => {
    const client = await connect();

    const { text, isError } = await callText(client, "month", {
      action: "summary",
      month: "2026-03",
    });

    expect(isError, text).toBe(false);
    expect(text).toContain("Still to come until 2026-03-31");
    expect(text).toContain(
      "- 2026-03-31: Salary - Example Corp, +2,150.00 EUR: received (planned, Everyday account)",
    );
    expect(text).toContain(
      "After what is planned: about 2,150.00 EUR left, once 2,150.00 EUR received.",
    );

    expect(text).toContain(
      "Everyday account: -656.30 EUR today, 1,493.70 EUR expected at the month's end",
    );

    expect(text).toContain(
      "- Phone - Mobileco is late: 9.99 EUR due 2026-03-01 on Everyday account, no line paid it.",
    );

    expect(text).toContain(
      "- Car insurance was paid 652.10 EUR on 2026-03-16, planned 640.00 EUR (+12.10 EUR).",
    );
  });
});
