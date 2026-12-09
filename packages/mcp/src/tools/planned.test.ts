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
  memoryLineStore,
} from "@gousset/core";
import { UserData } from "@gousset/db/user-data";
import { Effect, Layer } from "effect";
import { describe, expect, test } from "vite-plus/test";

import type { PlannedList } from "@gousset/core";
import { goussetServer } from "../gousset";
import { RESULT_LIMIT, pageOf } from "../results";
import { callText, connectInProcess } from "../test-client";
import type { Caller } from "../tool";
import { listText, occurrenceText, spanOf } from "./planned";

// The planned tool through the official client (#278): its help, its refusals before anything is
// read, and the holidays' country, on a `UserData` that keeps the country alone. Planned payments
// themselves are written and read through the database, end to end (planned-mcp.spec).

const reader: Caller = { userId: "ada", canWrite: false, currency: "EUR" };
const writer: Caller = { userId: "ada", canWrite: true, currency: "EUR" };

/** The official client as `caller`, the user's country kept in `countries`. */
async function connect(caller: Caller) {
  const countries = new Map([["ada", "FR"]]);

  const userData = Layer.mock(UserData, {
    holidayCountryOf: (owner) => Effect.succeed(countries.get(owner) ?? null),
    setHolidayCountry: (owner, country) =>
      Effect.sync(() => {
        countries.set(owner, country);
      }),
  });

  const client = await connectInProcess(
    goussetServer,
    {
      run: (effect) =>
        Effect.runPromiseExit(
          Effect.provide(
            effect,
            Layer.mergeAll(
              memoryAccountStore(),
              memoryLineStore(),
              memoryCategoryStore(),
              Layer.mock(Imports, {}),
              Layer.mock(ImportProfiles, {}),
              Layer.mock(DataExport, {}),
              Layer.mock(Merchants, {}),
              Layer.mock(Transfers, {}),
              Layer.mock(Expenses, {}),
              userData,
              Layer.mock(RuleJobs, {}),
              Layer.mock(ReceiptStorage, {}),
              Layer.mock(Institutions, {}),
              Layer.mock(Subscriptions, {}),
              Layer.mock(MonthFacts, {}),
              Layer.mock(PlannedFacts, {}),
              Layer.mock(Investments, {}),
              Layer.mock(HandPrices, {}),
            ),
          ),
        ),
    },
    caller,
    "2025-11-25",
  );

  return { client, countries };
}

const euros = (minor: number) => ({ minor, currency: "EUR" });

describe("planned", () => {
  test("is listed with its title, and writes: not read only", async () => {
    const { client } = await connect(reader);
    const { tools } = await client.listTools();
    const planned = tools.find((tool) => tool.name === "planned");

    expect(planned?.title).toBe("Planned payments");
    expect(planned?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
  });

  // #546: the detail is in the help, so the tool lists in what a call needs (docs/mcp.md, §6).
  test("lists under 4,000 characters, its description under 2,000", async () => {
    const { client } = await connect(reader);
    const { tools } = await client.listTools();
    const planned = tools.find((tool) => tool.name === "planned");

    expect(JSON.stringify(planned).length).toBeLessThan(4000);
    expect(planned?.description?.length ?? 0).toBeGreaterThan(0);
    expect(planned?.description?.length ?? 0).toBeLessThan(2000);
  });

  test("help lists every action, one line each", async () => {
    const { client } = await connect(reader);
    const { text, isError } = await callText(client, "planned", { action: "help" });

    expect(isError).toBe(false);

    for (const action of [
      "list",
      "show",
      "create",
      "edit",
      "pause",
      "resume",
      "end",
      "skip",
      "unskip",
      "link",
      "unlink",
      "delete",
      "country",
      "set_country",
    ]) {
      expect(text).toContain(`- ${action}:`);
    }
  });

  test("a write is refused to a connection allowed to read only", async () => {
    const { client } = await connect(reader);
    const { text, isError } = await callText(client, "planned", { action: "pause", name: "Phone" });

    expect(isError).toBe(true);
    expect(text).toContain("this connection was allowed to read only");
  });

  test("delete is a write the token must be allowed, and says how to get it", async () => {
    const { client } = await connect(reader);

    const { text, isError } = await callText(client, "planned", {
      action: "delete",
      name: "Phone - Mobileco",
    });

    expect(isError).toBe(true);
    expect(text).toContain("this connection was allowed to read only");
  });

  test("delete needs the payment's name, with a valid call", async () => {
    const { client } = await connect(writer);
    const { text, isError } = await callText(client, "planned", { action: "delete" });

    expect(isError).toBe(true);
    expect(text).toContain("delete needs name");
    expect(text).toContain('planned {"action":"list"}');
  });

  test("help says what delete keeps, and the description no longer says nothing is deleted", async () => {
    const { client } = await connect(reader);
    const { tools } = await client.listTools();
    const planned = tools.find((tool) => tool.name === "planned");

    expect(planned?.description).not.toContain("Nothing is deleted");
    expect(planned?.description).toContain("only on the user's word");

    const { text } = await callText(client, "planned", { action: "help", about: "delete" });

    expect(text).toContain("no line, entry or category changes");
    expect(text).toContain('planned {"action":"delete","name":"Phone - Mobileco"}');
  });

  test("create names the fields it lacks, with a valid call", async () => {
    const { client } = await connect(writer);

    const { text, isError } = await callText(client, "planned", {
      action: "create",
      name: "Phone - Mobileco",
    });

    expect(isError).toBe(true);
    expect(text).toContain("create needs account, kind, amount, rhythm, starts_on");
    expect(text).toContain('planned {"action":"create","name":"Phone - Mobileco"');
  });

  test("a wrong day is refused before anything is read", async () => {
    const { client } = await connect(writer);

    const { text, isError } = await callText(client, "planned", {
      action: "skip",
      name: "Phone - Mobileco",
      on: "2026-02-30",
    });

    expect(isError).toBe(true);
    expect(text).toContain("not in the calendar");
  });

  test("the holidays' country: France by default, changed to Belgium, never to a code unknown", async () => {
    const { client, countries } = await connect(writer);

    expect((await callText(client, "planned", { action: "country" })).text).toContain(
      "public holidays of FR",
    );

    const kept = await callText(client, "planned", { action: "set_country", country: "be" });

    expect(kept).toEqual({
      text: "Planned payments now move off the public holidays of BE.",
      isError: false,
    });
    expect(countries.get("ada")).toBe("BE");

    const unknown = await callText(client, "planned", { action: "set_country", country: "XX" });

    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain("Gousset knows no public holidays for that code");
    expect(unknown.text).toContain('planned {"action":"set_country","country":"FR"}');
    expect(countries.get("ada")).toBe("BE");
  });

  test("show with only `to` reads the year before it, as `from` alone reads the year after", () => {
    expect(spanOf(undefined, undefined)).toBeUndefined();
    expect(spanOf(undefined, "2026-03-31")).toEqual({ from: "2025-03-31", to: "2026-03-31" });
    expect(spanOf("2026-03-01", undefined)).toEqual({ from: "2026-03-01", to: "2027-03-01" });
    expect(spanOf("2026-03-01", "2026-03-31")).toEqual({ from: "2026-03-01", to: "2026-03-31" });
  });

  test("show says what only `to` reads in its help", async () => {
    const { client } = await connect(reader);
    const { text } = await callText(client, "planned", { action: "help", about: "show" });

    expect(text).toContain("a year before to");
  });

  test("a list over the limit is paged, each page with the next call written, nothing lost", () => {
    const payments: PlannedList["payments"] = Array.from({ length: 300 }, (_, index) => ({
      payment: {
        id: `0190a7f0-0000-7000-8000-${String(index).padStart(12, "0")}`,
        name: `Payment ${String(index + 1).padStart(4, "0")} - Mobileco`,
        kind: "expense",
        amount: { minor: 999, currency: "EUR" },
        tolerance: { kind: "exact" },
        amounts: [
          {
            from: "2026-01-01",
            amount: { minor: 999, currency: "EUR" },
            tolerance: { kind: "exact" },
          },
        ],
        account: {
          id: "a",
          name: "Everyday account",
          institution: null,
          currency: "EUR",
          kind: "current",
        },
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
        },
        pausedSince: null,
        endedOn: null,
      },
      status: "active",
      next: null,
      latest: null,
    }));

    const text = listText({ today: "2026-12-03", country: "FR", payments });

    expect(text.length).toBeGreaterThan(RESULT_LIMIT);

    const named = new Set<string>();
    let cursor: string | undefined;

    for (let turn = 0; turn < 20; turn += 1) {
      const page = pageOf(text, cursor, (next) => `planned {"action":"list","cursor":"${next}"}`);

      if ("outOfRange" in page) {
        break;
      }

      expect(page.text.length).toBeLessThanOrEqual(RESULT_LIMIT);

      for (const [name] of page.text.matchAll(/Payment \d{4} - Mobileco/g)) {
        named.add(name);
      }

      cursor = /Read on with: planned \{"action":"list","cursor":"(\d+)"\}/.exec(page.text)?.[1];

      if (cursor === undefined) {
        break;
      }
    }

    expect(named.size).toBe(300);
  });

  test("link names what it lacks: the occurrence's day and the line, with a valid call", async () => {
    const { client } = await connect(writer);

    const { text, isError } = await callText(client, "planned", {
      action: "link",
      name: "Phone - Mobileco",
      on: "2026-03-01",
    });

    expect(isError).toBe(true);
    expect(text).toContain("link needs line");
    expect(text).toContain(
      'planned {"action":"link","name":"Phone - Mobileco","on":"2026-03-01","line":',
    );
  });

  test("the call a refusal gives is valid as it stands: a handle in the form lines uses", async () => {
    const { client } = await connect(writer);

    const link = await callText(client, "planned", { action: "link", name: "Phone - Mobileco" });

    const unlink = await callText(client, "planned", {
      action: "unlink",
      name: "Phone - Mobileco",
    });

    expect(link.isError).toBe(true);

    expect(link.text).toMatch(
      /planned \{"action":"link","name":"Phone - Mobileco","on":"2026-03-01","line":"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}"\}/,
    );

    expect(unlink.isError).toBe(true);

    expect(unlink.text).toContain(
      'planned {"action":"unlink","name":"Phone - Mobileco","on":"2026-03-01"}',
    );
  });

  test("help about amount_from says what a new amount from a day keeps, with a call", async () => {
    const { client } = await connect(reader);
    const { text } = await callText(client, "planned", { action: "help", about: "amount_from" });

    expect(text).toContain("keep the amount they had");

    expect(text).toContain(
      'planned {"action":"edit","name":"Internet - Netco","amount":"29.99","amount_from":"2026-04-05"}',
    );
  });

  test("a list gives each amount of a payment with the day it took effect", () => {
    const text = listText({
      today: "2026-12-03",
      country: "FR",
      payments: [
        {
          payment: {
            id: "0190a7f0-0000-7000-8000-000000000449",
            name: "Internet - Netco",
            kind: "expense",
            amount: euros(2999),
            tolerance: { kind: "exact" },
            amounts: [
              { from: "2023-01-05", amount: euros(2499), tolerance: { kind: "exact" } },
              { from: "2026-04-05", amount: euros(2999), tolerance: { kind: "exact" } },
            ],
            account: {
              id: "a",
              name: "Everyday account",
              institution: null,
              currency: "EUR",
              kind: "current",
            },
            category: null,
            merchant: null,
            labelPattern: "NETCO",
            schedule: {
              rhythm: "monthly",
              every: 1,
              dayRule: "start_day",
              shift: "none",
              startsOn: "2023-01-05",
              endsOn: null,
              count: null,
              endedOn: null,
            },
            pausedSince: null,
            endedOn: null,
          },
          status: "active",
          next: null,
          latest: null,
        },
      ],
    });

    expect(text).toContain(
      "Amounts: 24.99 EUR exact from 2023-01-05, 29.99 EUR exact from 2026-04-05.",
    );
  });

  test("a list gives what the next occurrence expects, not a price still to come", () => {
    const exact = { kind: "exact" } as const;

    const text = listText({
      today: "2026-12-03",
      country: "FR",
      payments: [
        {
          payment: {
            id: "0190a7f0-0000-7000-8000-000000000449",
            name: "Internet - Netco",
            kind: "expense",
            amount: euros(2999),
            tolerance: exact,
            amounts: [
              { from: "2023-01-05", amount: euros(2499), tolerance: exact },
              { from: "2027-04-05", amount: euros(2999), tolerance: exact },
            ],
            account: {
              id: "a",
              name: "Everyday account",
              institution: null,
              currency: "EUR",
              kind: "current",
            },
            category: null,
            merchant: null,
            labelPattern: "NETCO",
            schedule: {
              rhythm: "monthly",
              every: 1,
              dayRule: "start_day",
              shift: "none",
              startsOn: "2023-01-05",
              endsOn: null,
              count: null,
              endedOn: null,
            },
            pausedSince: null,
            endedOn: null,
          },
          status: "active",
          next: {
            index: 47,
            occursOn: "2026-12-05",
            dueOn: "2026-12-05",
            amount: euros(2499),
            state: "to_come",
            paidBy: null,
          },
          latest: null,
        },
      ],
    });

    expect(text).toContain("Internet - Netco: expense from Everyday account, 24.99 EUR exact");
  });

  test("help says how a line pays an occurrence, and how to unlink it", async () => {
    const { client } = await connect(reader);
    const link = await callText(client, "planned", { action: "help", about: "link" });
    const show = await callText(client, "planned", { action: "help", about: "show" });

    expect(link.text).toContain("lines");
    expect(show.text).toContain("late");
    expect(show.text).toContain("amount changed");
  });
});

// An occurrence in `show`'s words (#279): its state, and the line that paid it, by its label.

describe("an occurrence, in words", () => {
  test("paid of another amount: the difference, the line's day, amount and label", () => {
    expect(
      occurrenceText({
        index: 0,
        occursOn: "2026-03-15",
        dueOn: "2026-03-16",
        amount: euros(64_000),
        state: "changed",
        paidBy: {
          id: "0190a7f0-0000-7000-8000-000000000001",
          label: "DIRECT DEBIT CAR INSURANCE",
          bookedOn: "2026-03-16",
          amount: euros(65_210),
          difference: euros(1210),
          byUser: false,
        },
      }),
    ).toBe(
      '- 2026-03-16 (its own day 2026-03-15): paid, amount changed by +12.10 EUR, by 652.10 EUR on 2026-03-16, "DIRECT DEBIT CAR INSURANCE" (line: 0190a7f0-0000-7000-8000-000000000001)',
    );
  });

  test("late and still to come say so, with no line", () => {
    const phone = {
      index: 2,
      occursOn: "2026-03-01",
      dueOn: "2026-03-01",
      amount: euros(999),
      paidBy: null,
    };

    expect(occurrenceText({ ...phone, state: "late" })).toBe(
      "- 2026-03-01: late (its window passed with no line)",
    );

    expect(occurrenceText({ ...phone, state: "to_come" })).toBe("- 2026-03-01: to come");
  });
});
