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

import { goussetServer } from "../gousset";
import { callText, connectInProcess } from "../test-client";
import type { Caller } from "../tool";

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
});
