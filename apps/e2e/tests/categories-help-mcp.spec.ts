import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";

import { connectMcp, expect, test } from "../src/test";

// Issue #548, "How to verify", through the official MCP client and the real OAuth flow, on a token
// that reads only: `help` is a read. The detail of `categories` moved from its description and its
// fields' descriptions to its help, never lost (docs/mcp.md, §4, "The budget"): each text moved is
// read here in the answer of the help it moved to, word for word.

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

const ICONS =
  "housing, rent, home-purchase, moving, energy, insurance, repairs, groceries, supermarket, market, bakery, transport, fuel, train, car, parking, restaurants, cafe, takeaway, health, doctor, pharmacy, personal-care, leisure, sport, culture, travel, hobbies, games, shopping, clothes, electronics, garden, subscriptions, phone, streaming, software, family, children, education, books, gifts, pets, fees, bank, loan, cash, taxes, salary, pay, bonus, benefits, investments, interest, dividends, reimbursements, expense-claims, other";

const COLORS = "red, orange, amber, olive, green, teal, cyan, blue, indigo, violet, pink, grey";

const NAMING = `Name a category as \`list\` writes it (any case): a name alone is the top-level category of that name, else the one child of that name; "Parent > Child" names a child. Add \`kind\` when an expense and an income category share it. A benchmark is "automatic", "none", or a decimal amount a month in the user's currency. An icon and a colour are keys of closed lists (the arguments give them; colours: ${COLORS}); "none" clears one, and a child with no colour of its own is shown in its parent's.`;

const REFUSED =
  'Refused, with what to do: a third level (a category under a child, or one with children under a parent), a parent or merge target of the other kind, a name its siblings already have or holding ">", archiving or merging away the fallback, an archived parent or target, a benchmark that is no decimal from 0, an icon or a colour off its list. Every action but list needs the write scope.';

const KIND =
  "expense or income. create: the new category's (its parent's, or expense, if left out). list: that kind only. Otherwise: tells apart an expense and an income category of the same name (\"Other\").";

const CATEGORY =
  'edit, merge, archive: the category, by its name or "Parent > Child", as list writes it (any case).';

const PARENT =
  "create, edit: the top-level category to go under, by name. Left out on create: a top-level category.";

const INTO = 'merge: the category that takes every entry, by name or "Parent > Child".';

const BENCHMARK =
  'create, edit: "automatic" (the six-month average; the default), "none", or a fixed monthly amount in the user\'s currency, a decimal ("450", "85.50").';

const ICON = `create, edit: its icon, one of: ${ICONS}. "none" or null: no icon.`;

const COLOR = `create, edit: its colour, one of: ${COLORS}. "none" or null: none of its own, a child then shown in its parent's.`;

const OPERATION =
  'edit: "loan", "fee" or "interest": the category takes the lines of its kind whose label says they are a loan\'s instalment, a bank fee or interest, from the category that took them; "none" clears it. One per kind and operation; lines still classified by default follow.';

/** Each text moved, and the `about` whose help answers it. */
const MOVED = [
  // The description's sentences, each in the help of the action it is about.
  [
    "list",
    "`list` gives both trees with each category's entries, benchmark, icon, colour and monthly average over the six full months before this one (counting only those from the user's first entry on, as an automatic benchmark does), marks the fallback (\"Other\", where unclassified lines go) and, with `archived: true`, adds the archived ones.",
  ],
  ["list", 'Examples: {"action":"list"}'],
  ["create", "`create` makes one;"],
  ["create", NAMING],
  ["create", REFUSED],
  [
    "create",
    'Examples: {"action":"create","name":"Water","parent":"Housing"} · {"action":"create","name":"Pets","icon":"pets","color":"green"}',
  ],
  [
    "edit",
    "`edit` renames it, moves it under another top-level category (`parent`) or to the top (`top_level: true`), or sets its benchmark, `icon`, `color` or `operation` (the bank's lines it takes);",
  ],
  ["edit", NAMING],
  ["edit", REFUSED],
  [
    "edit",
    'Examples: {"action":"edit","category":"Housing > Rent","icon":"rent","color":"none"} · {"action":"edit","category":"Groceries > Bakery","parent":"Eating out","benchmark":"40"}',
  ],
  [
    "merge",
    "`merge` moves every entry of `category`, and every merchant's default category on it, into `into` (its children go under `into`, or into `into`'s child of the same name) and deletes it;",
  ],
  ["merge", NAMING],
  ["merge", REFUSED],
  ["merge", 'Examples: {"action":"merge","category":"Market","into":"Groceries > Supermarket"}'],
  [
    "archive",
    "`archive` hides it from choices while its entries keep it, `restore: true` brings it back.",
  ],
  ["archive", NAMING],
  ["archive", REFUSED],
  ["archive", 'Examples: {"action":"archive","category":"Family","restore":true}'],
  // Each shrunk field's description as it was, in the help about that field, and in the help of
  // the actions that take it.
  ["kind", KIND],
  ["list", `kind: ${KIND}`],
  ["create", `kind: ${KIND}`],
  ["edit", `kind: ${KIND}`],
  ["merge", `kind: ${KIND}`],
  ["archive", `kind: ${KIND}`],
  ["category", CATEGORY],
  ["edit", `category: ${CATEGORY}`],
  ["merge", `category: ${CATEGORY}`],
  ["archive", `category: ${CATEGORY}`],
  ["parent", PARENT],
  ["create", `parent: ${PARENT}`],
  ["edit", `parent: ${PARENT}`],
  ["into", INTO],
  ["merge", `into: ${INTO}`],
  ["benchmark", BENCHMARK],
  ["create", `benchmark: ${BENCHMARK}`],
  ["edit", `benchmark: ${BENCHMARK}`],
  ["icon", ICON],
  ["create", `icon: ${ICON}`],
  ["edit", `icon: ${ICON}`],
  ["color", COLOR],
  ["create", `color: ${COLOR}`],
  ["edit", `color: ${COLOR}`],
  ["operation", OPERATION],
  ["edit", `operation: ${OPERATION}`],
] as const;

/** The text of `categories`' help about one action or field, and whether it is an error. */
async function helpAbout(client: Client, about: string) {
  const result = await client.callTool({
    name: "categories",
    arguments: { action: "help", about },
  });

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

test("every moved sentence is found in an answer of categories help", async ({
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

test("categories lists under 4,000 characters, its description under 2,000", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const { tools } = await client.listTools();
  const categories = tools.find((tool) => tool.name === "categories");

  expect(JSON.stringify(categories).length).toBeLessThan(4000);
  expect(categories?.description?.length ?? 0).toBeGreaterThan(0);
  expect(categories?.description?.length ?? 0).toBeLessThan(2000);
});

test("every action and field with help answers, and the index names them", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const listed = await client.callTool({ name: "categories", arguments: { action: "help" } });
  const [first] = listed.content ?? [];
  const text = first?.type === "text" ? first.text : "";

  for (const [about] of MOVED) {
    expect(text, about).toContain(about);
  }
});
