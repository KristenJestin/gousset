import {
  DataExport,
  Expenses,
  ImportProfiles,
  Imports,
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
import { expect, test } from "vite-plus/test";

import { goussetServer } from "./gousset";
import { connectInProcess } from "./test-client";

// Temporary (#260): prints what each tool costs in the listing, for the study in docs/mcp.md. It is
// removed from the branch before its pull request is ready.

const reader = { userId: "figures", canWrite: false, currency: "EUR" };

async function listing() {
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
              Layer.mock(UserData, {}),
              Layer.mock(RuleJobs, {}),
              Layer.mock(ReceiptStorage, {}),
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

type Listed = Awaited<ReturnType<typeof listing>>;

const FIELD_DESCRIPTION = /"description":"(?:[^"\\]|\\.)*"/g;

/** Every `"description":"…"` of a schema's JSON, as written there. */
function fieldDescriptions(schema: string): ReadonlyArray<string> {
  return [...schema.matchAll(FIELD_DESCRIPTION)].map(([match]) => match);
}

/** The characters of the `$defs` the listing writes last in a schema, 0 without any. */
function definitionsLength(schema: string): number {
  const at = schema.lastIndexOf(',"$defs":');

  return at === -1 ? 0 : schema.length - 1 - at;
}

/** The values of the first enum of a schema: its `action`, the first field. */
function actionCount(schema: string): number {
  const start = schema.indexOf('"enum":[');

  return start === -1 ? 0 : schema.slice(start, schema.indexOf("]", start)).split('","').length;
}

const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean).length;

function figures(tools: Listed): string {
  const seen = new Map<string, number>();
  const rows: Array<string> = [];
  let names = 0;

  for (const tool of tools) {
    const whole = JSON.stringify(tool).length;
    const schema = JSON.stringify(tool.inputSchema);
    const descriptions = fieldDescriptions(schema);
    let described = 0;

    for (const text of descriptions) {
      seen.set(text, (seen.get(text) ?? 0) + 1);
      described += text.length;
    }

    // As the listing writes them: a quote or a line break costs two characters there.
    const description = JSON.stringify(tool.description ?? "").length - 2;
    const title = JSON.stringify(tool.title ?? "").length - 2;
    const annotations = JSON.stringify(tool.annotations ?? {}).length;
    const fields = Object.keys(tool.inputSchema.properties ?? {}).length;
    // `action` is the first field: its description, the first written, lists the actions again.
    const [actions = ""] = descriptions;
    const rest = whole - description - schema.length - title - annotations - tool.name.length;

    names += tool.name.length;
    rows.push(
      `${tool.name}: whole ${whole}, description ${description} (raw ${tool.description?.length ?? 0}), schema ${schema.length} (field descriptions ${described}, $defs ${definitionsLength(schema)}, fields ${fields}, actions ${actionCount(schema)}, action's description ${actions.length}), name ${tool.name.length}, title ${title}, annotations ${annotations}, rest ${rest}`,
    );
  }

  let repeated = 0;
  const repeats: Array<string> = [];

  for (const [text, count] of seen) {
    if (count > 1) {
      repeated += text.length * (count - 1);
      repeats.push(`${count}x ${text.length}: ${text.slice(15, 95)}`);
    }
  }

  const { instructions } = goussetServer;
  const [, toolPart = ""] = instructions.split("Which tool answers what:");
  const [perTool = ""] = toolPart.split("\n\nResults");

  return [
    `MCP surface (#260): listing ${JSON.stringify(tools).length}, ${tools.length} tools, names ${names}`,
    ...rows,
    `field descriptions repeated: ${repeated} characters beyond their first`,
    ...repeats,
    `instructions: ${instructions.length} characters, ${wordsOf(instructions)} words, of which ${wordsOf(perTool)} words (${perTool.length} characters) say which tool answers what`,
  ].join("\n");
}

test("prints what each tool costs (#260)", async () => {
  const tools = await listing();

  // oxlint-disable-next-line no-console -- temporary: the figures are read from CI's log for #260.
  console.log(figures(tools));

  expect(tools.length).toBeGreaterThan(0);
});
