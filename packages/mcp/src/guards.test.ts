import {
  DataExport,
  Expenses,
  ImportProfiles,
  Imports,
  Institutions,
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

import { goussetServer } from "./gousset";
import type { GoussetServices } from "./gousset";
import type { ServerDefinition } from "./server";
import type { Tool } from "./tool";
import { connectInProcess } from "./test-client";
import { accountsTool } from "./tools/accounts";
import { accountsTool as accountsBefore } from "./tools/accounts-before";
import { dataTool } from "./tools/data";
import { dataTool as dataBefore } from "./tools/data-before";

// The budget of docs/mcp.md ("The budget"). When a guard fails, nobody trims a description to make
// room: the maintainer decides. The tool listing stays under 60,000 characters (Kris, 2026-11-30),
// so that v0.6 joins dev; per-tool guards replace it later (#260). The server instructions stay
// under 3,500 characters (Kris, 2026-11-30): Claude Code keeps their first 4,096, and the rest
// leaves room for a line per tool up to 15. In characters, because the cut is.
const MAX_TOOLS = 15;
const MAX_LISTING_CHARACTERS = 60_000;
const MAX_DESCRIPTION_CHARACTERS = 4000;
const MAX_INSTRUCTION_CHARACTERS = 3500;

const reader = { userId: "guard", canWrite: false, currency: "EUR" };

async function listing(server: ServerDefinition<GoussetServices> = goussetServer) {
  const client = await connectInProcess(
    server,
    {
      // Listing calls no tool: the imports, the export and the rules are never reached.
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
              Layer.mock(UserData, {}),
              Layer.mock(RuleJobs, {}),
              Layer.mock(ReceiptStorage, {}),
              Layer.mock(Institutions, {}),
              Layer.mock(Subscriptions, {}),
              Layer.mock(MonthFacts, {}),
            ),
          ),
        ),
    },
    reader,
    "2025-11-25",
  );

  return (await client.listTools()).tools;
}

describe("the budget", () => {
  test(`at most ${MAX_TOOLS} tools`, async () => {
    expect((await listing()).length).toBeLessThanOrEqual(MAX_TOOLS);
  });

  test(`under ${MAX_LISTING_CHARACTERS} characters of definitions in the listing`, async ({
    annotate,
  }) => {
    const tools = await listing();
    const size = JSON.stringify(tools).length;
    const subjects = JSON.stringify(tools.find((tool) => tool.name === "subjects")).length;

    // Each run says the figures, so that a pull request reads them before and after (#300).
    await annotate(`The listing: ${size} characters, subjects ${subjects}.`);
    expect(size).toBeLessThan(MAX_LISTING_CHARACTERS);
  });

  test(`every description under ${MAX_DESCRIPTION_CHARACTERS} characters`, async () => {
    for (const tool of await listing()) {
      expect(tool.description?.length ?? 0, tool.name).toBeLessThan(MAX_DESCRIPTION_CHARACTERS);
    }
  });

  // #328: the listing grows by help among the actions and the about it reads, nothing more.
  test("every tool lists help among its actions, and the about it reads", async () => {
    for (const tool of await listing()) {
      const listed = tool.inputSchema.properties;

      expect(JSON.stringify(listed?.["action"]), tool.name).toContain('"help"');
      expect(listed?.["about"], tool.name).toStrictEqual({ type: "string" });
    }
  });

  test("every tool has a title, a description and its annotations", async () => {
    for (const tool of await listing()) {
      expect(tool.title, tool.name).toBeTruthy();
      expect(tool.description, tool.name).toBeTruthy();
      expect(tool.annotations?.openWorldHint, tool.name).toBe(false);
      expect(tool.annotations?.readOnlyHint, tool.name).toBeTypeOf("boolean");
      expect(tool.annotations?.idempotentHint, tool.name).toBeTypeOf("boolean");
      expect(tool.annotations?.destructiveHint, tool.name).toBe(!tool.annotations?.readOnlyHint);
    }
  });
});

async function sizes(server: ServerDefinition<GoussetServices>) {
  const tools = await listing(server);
  const each = tools.map((tool) => `${tool.name} ${JSON.stringify(tool).length}`);

  return `${JSON.stringify(tools).length} (${each.join(", ")})`;
}

// Temporary (#209): the listing before and after on one base, dev's `accounts` and `data` copied
// from origin/dev. It fails on purpose, so that its figures end the log. Removed with the copies
// before the merge.
test("prints the listing with dev's accounts and data, and with this branch's", async () => {
  const dev = new Map<Tool<GoussetServices>, Tool<GoussetServices>>([
    [accountsTool, accountsBefore],
    [dataTool, dataBefore],
  ]);

  const before = {
    ...goussetServer,
    tools: goussetServer.tools.map((tool) => dev.get(tool) ?? tool),
  };

  const figures = `Listing before: ${await sizes(before)}; after: ${await sizes(goussetServer)}`;

  expect(figures).toBe("");
});

describe("the instructions", () => {
  const { instructions } = goussetServer;

  test(`are under ${MAX_INSTRUCTION_CHARACTERS} characters`, () => {
    expect(instructions.length).toBeLessThan(MAX_INSTRUCTION_CHARACTERS);
  });

  test("name only tools that exist, and every tool", async () => {
    const named = new Set([...instructions.matchAll(/`([a-z_]+)`/g)].map(([, name]) => name));
    const tools = new Set((await listing()).map((tool) => tool.name));

    expect(named).toStrictEqual(tools);
  });
});
