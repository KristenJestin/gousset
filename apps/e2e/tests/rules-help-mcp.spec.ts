import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";

import { connectMcp, expect, test } from "../src/test";

// Issue #550, "How to verify", through the official MCP client and the real OAuth flow, on a token
// that reads only: `help` is a read. The detail of `rules` moved from its description and its
// fields' descriptions to its help, never lost (docs/mcp.md, §6): each text moved is read here in
// the answer of the help it moved to, word for word.

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

const INTRO =
  "Rules classify lines by themselves: conditions a line must all meet, and a merchant, a category or both to set; tried in order, the first that applies wins.";

const NEW_LINES =
  "They classify each new line; lines already there change only with `apply_to_past`, which leaves earlier rules' lines, and hand-classified ones unless `include_by_hand: true`.";

const READS =
  "`list`: in order, each a sentence ending with its id; `show`: one, with its effect on the lines already there.";

const SUBJECT =
  "A rule may also match the line's merchant (a `merchant` condition) and attach a `subject`, both by name: every rule a line meets attaches its subject.";

const WRITES = "Writes (write scope):";

const CONDITION =
  'A condition is {"field","operator","value"}: label (contains, startsWith, endsWith, eq, notContains; any case); account (eq, neq; by name as `accounts` lists it, with "institution" when two share it); amount (eq, neq, gte, lte, gt, lt, between; no sign, in the account\'s currency: 12.5 for 12.50); direction (eq: "out", "in"); day of the month (eq, gte, lte, between; 1 to 31); date (eq, gte, lte, between; YYYY-MM-DD). between takes [low, high], both included. At most 10.';

const REFUSED =
  "Refused, saying what to do: no or too many conditions, a malformed value, an unknown or ambiguous name, nothing set, an archived category, an unknown id, 200 rules.";

const MERCHANT_CONDITION =
  'merchant: the line\'s merchant, eq and its name as merchants lists it: {"field":"merchant","operator":"eq","value":"Fuelstop"}. The others: see the description.';

const SUBJECT_FIELD =
  'create, edit: the subject it attaches, by its path or its own name, not archived; null clears. Example: {"action":"create","conditions":[{"field":"merchant","operator":"eq","value":"Fuelstop"}],"subject":"House > Garden shed"}';

const TRANSFER_FIELD =
  'create, edit: in place of merchant, category and subject, the account kept by its balance (a PEA) its lines are transfers with: Gousset makes its side, as lines pair does. By name as accounts lists it; null clears. Example: {"action":"create","conditions":[{"field":"label","operator":"contains","value":"TRANSFER TO NORTHBROKER"}],"transfer":"PEA (NorthBroker)"}';

/** Each text moved, and the `about` whose help answers it. */
const MOVED = [
  // The description's sentences, each in the help of the action it is about.
  ["list", INTRO],
  ["list", NEW_LINES],
  ["list", READS],
  ["list", SUBJECT],
  ["show", READS],
  ["show", SUBJECT],
  ["create", WRITES],
  [
    "create",
    '`create` (`conditions`; `merchant`, `category` ("Parent > Child"; `kind` when both kinds have the name) or both, by name; `from_correction: true` after a correction)',
  ],
  ["create", SUBJECT],
  ["create", CONDITION],
  ["create", REFUSED],
  ["edit", WRITES],
  [
    "edit",
    "`edit` one by `rule` (its id): `conditions` (replaced whole), `merchant` or `category` (null clears), `enabled`, `place` (from 1)",
  ],
  ["edit", SUBJECT],
  ["edit", CONDITION],
  ["edit", REFUSED],
  ["disable", WRITES],
  ["disable", "`disable` turns one off"],
  ["apply_to_past", WRITES],
  ["apply_to_past", "`apply_to_past` waits up to 15 s and answers how many lines changed"],
  ["apply_to_past", NEW_LINES],
  // Each field's description as it was, in the help about that field.
  ["conditions", CONDITION],
  ["conditions", MERCHANT_CONDITION],
  ["subject", SUBJECT_FIELD],
  ["transfer", TRANSFER_FIELD],
  // The fields' texts are read in place in the help of the actions that take them.
  ["create", MERCHANT_CONDITION],
  ["create", SUBJECT_FIELD],
  ["create", TRANSFER_FIELD],
  ["edit", MERCHANT_CONDITION],
  ["edit", SUBJECT_FIELD],
  ["edit", TRANSFER_FIELD],
] as const;

/** The text of `rules`' help about one action or field, and whether it is an error. */
async function helpAbout(client: Client, about: string) {
  const result = await client.callTool({ name: "rules", arguments: { action: "help", about } });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

async function readOnlyClient(page: Page, baseURL: string | undefined, clientId: string) {
  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadOnly,
    scope: "read",
    clientId,
  });

  return client;
}

test("every moved sentence is found in an answer of rules help", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const answers = new Map<string, string>();

  for (const [about] of MOVED) {
    if (!answers.has(about)) {
      const { text, isError } = await helpAbout(client, about);

      expect(isError, text).toBe(false);
      answers.set(about, text);
    }
  }

  for (const [about, said] of MOVED) {
    expect(answers.get(about), `${about}: ${said}`).toContain(said);
  }
});

test("rules lists under 4,000 characters, its description under 2,000", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const { tools } = await client.listTools();
  const rules = tools.find((tool) => tool.name === "rules");

  expect(JSON.stringify(rules).length).toBeLessThan(4000);
  expect(rules?.description?.length ?? 0).toBeGreaterThan(0);
  expect(rules?.description?.length ?? 0).toBeLessThan(2000);
});

test("every action and field with help answers, and the index names them", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const listed = await client.callTool({ name: "rules", arguments: { action: "help" } });
  const [first] = listed.content ?? [];
  const text = first?.type === "text" ? first.text : "";

  for (const [about] of MOVED) {
    expect(text, about).toContain(about);
  }
});
