import type { Page } from "@playwright/test";
import type { Client } from "@modelcontextprotocol/client";
import { Schema } from "effect";

import { connectMcp, expect, test } from "../src/test";

// The scenarios of issue #328, "How to verify", one test each, through the official MCP client and
// the real OAuth flow, on a token that reads only: `help` is a read in every tool, the harness's
// write-only `e2e_probe` among them.

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

/** One value of `action`, when the schema lists its values as choices. */
const Choice = Schema.Struct({
  const: Schema.optional(Schema.String),
  enum: Schema.optional(Schema.Array(Schema.String)),
});

/** The actions a choice lists. */
function valuesOf(choice: typeof Choice.Type) {
  return choice.enum ?? (choice.const === undefined ? [] : [choice.const]);
}

/** What these tests read of a listed tool's schema: its actions, and the `about` help reads. */
const HelpSchema = Schema.Struct({
  properties: Schema.Struct({
    action: Schema.Struct({
      enum: Schema.optional(Schema.Array(Schema.String)),
      anyOf: Schema.optional(Schema.Array(Choice)),
      oneOf: Schema.optional(Schema.Array(Choice)),
    }),
    about: Schema.Struct({ type: Schema.Literal("string") }),
  }),
});

/** The text of a tool's answer, and whether it is an error. */
async function callText(client: Client, name: string, args: { [key: string]: string }) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

/** Every listed tool, with its actions as listed, help among them, and its actions but help. */
async function toolsAndActions(client: Client) {
  const { tools } = await client.listTools();

  return tools.map((tool) => {
    const { action } = Schema.decodeUnknownSync(HelpSchema)(tool.inputSchema).properties;

    const listed = action.enum ?? (action.anyOf ?? action.oneOf ?? []).flatMap(valuesOf);

    return {
      name: tool.name,
      listed,
      actions: listed.filter((each) => each !== "help"),
    };
  });
}

async function readOnlyClient(page: Page, baseURL: string | undefined, clientId: string) {
  const session = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadOnly,
    scope: "read",
    clientId,
  });

  expect(session.tokens()?.scope?.split(" ")).not.toContain("write");

  return session.client;
}

test("help without about lists the tool's actions", async ({ userPage, baseURL, mcpClientId }) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);

  for (const { name, actions } of await toolsAndActions(client)) {
    const { text, isError } = await callText(client, name, { action: "help" });

    expect(isError, text).toBe(false);
    expect(text, name).toMatch(new RegExp(`^${name}: its actions, one line each\\.`));

    for (const action of actions) {
      expect(text, `${name} ${action}`).toContain(`\n- ${action}: `);
    }

    expect(text).toContain(`${name} {"action":"help","about":"${actions[0] ?? ""}"}`);
  }
});

test("help with about set to an action answers its text", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);

  for (const { name, actions } of await toolsAndActions(client)) {
    for (const action of actions) {
      const { text, isError } = await callText(client, name, { action: "help", about: action });

      expect(isError, text).toBe(false);
      expect(text.startsWith(`${name} ${action}: `), text).toBe(true);
    }
  }

  // An action's call, written in full, ready to make.
  const split = await callText(client, "lines", { action: "help", about: "split" });

  expect(split.text).toContain('A call: lines {"action":"split","line":"<a handle search gave>"');
});

test("an unknown about is refused with a valid call, under 2,000 characters", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);

  for (const { name, actions } of await toolsAndActions(client)) {
    const { text, isError } = await callText(client, name, { action: "help", about: "nothing" });

    expect(isError).toBe(true);
    expect(text).toContain(`"nothing" is neither an action of ${name}`);
    expect(text).toContain(actions.join(", "));
    expect(text).toContain(`A valid call: ${name} {"action":"help","about":"${actions[0] ?? ""}"}`);
    expect(text.length).toBeLessThan(2000);
  }
});

test("a token with the read scope only can call help", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);

  // The harness's tool does nothing but write: its write is refused, its help answered.
  const refused = await callText(client, "e2e_probe", { action: "write" });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("allowed to read only");

  expect(await callText(client, "e2e_probe", { action: "help" })).toEqual({
    text: 'e2e_probe: its actions, one line each.\n- write: changes nothing (writes).\nFor an action\'s or a field\'s detail and the call to make: e2e_probe {"action":"help","about":"write"}',
    isError: false,
  });

  const deleting = await callText(client, "lines", { action: "help", about: "delete_receipt" });

  expect(deleting.isError).toBe(false);
  expect(deleting.text).toContain("lines delete_receipt: deletes one of a line's receipts");
});

test("a call with a wrong argument gets an error that names the help call", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);

  // An argument of the wrong type: that action's help.
  const wrong = await callText(client, "lines", { action: "search", limit: "many" });

  expect(wrong.isError).toBe(true);
  expect(wrong.text).toContain('Help: lines {"action":"help","about":"search"}');
  expect(wrong.text).toContain("A valid call: lines ");
  expect(wrong.text.length).toBeLessThan(2000);

  // An action the tool does not have: the tool's help.
  const unknown = await callText(client, "month", { action: "budget" });

  expect(unknown.isError).toBe(true);
  expect(unknown.text).toContain('Help: month {"action":"help"}');
});

test("the listing grows only by help among the actions and the about field", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);

  for (const { name, listed } of await toolsAndActions(client)) {
    expect(listed.at(-1), name).toBe("help");
    expect(
      listed.filter((each) => each === "help"),
      name,
    ).toHaveLength(1);
  }

  expect(client.getInstructions()).toContain('Every tool answers {"action":"help"}');
});
