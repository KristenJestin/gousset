import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";

import { connectMcp, expect, test } from "../src/test";

// Issue #389, "How to verify", through the official MCP client and the real OAuth flow, on a token
// that reads only: `help` is a read. The detail of `merchants` moved from its description and its
// fields' descriptions to its help, never lost (docs/mcp.md, §4, "The budget"): each text moved is
// read here in the answer of the help it moved to, word for word.

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

const INTRO =
  'Merchants: who was paid, recognised from the bank\'s labels. A label is cleaned ("CB GREENMARKET 2110 RIVERTON" becomes the cleaned label "GREENMARKET") and each cleaned label names one merchant; each import recognises its new lines\' merchants.';

const READS =
  "`list` gives them by name; `search` finds them by a piece of a name or of a cleaned label (`text`, any case); `show` gives one with its cleaned labels and latest lines.";

const NAMES =
  "Names are any case. An unknown name is refused with close names; a blank name or one over 100 characters, a merge into itself, or a cleaned label the merchant lacks is refused with a valid call.";

const PAGING =
  "`limit` is 1 to 100, 50 by default; when more remain, the result writes the next call with `after`: copy it.";

const WRITES = "Writes (need a connection allowed to read and write):";

/** Each text moved, and the `about` whose help answers it. */
const MOVED = [
  // The description's sentences, each in the help of the action it is about.
  ["list", INTRO],
  ["list", READS],
  ["list", PAGING],
  ["search", READS],
  ["search", PAGING],
  ["search", 'Examples: {"action":"search","text":"greenmarket"}'],
  ["show", "show: one merchant, its default category, cleaned labels and latest lines."],
  ["show", READS],
  ["show", NAMES],
  ["create", WRITES],
  [
    "create",
    "- `create` with `name`, and optionally `labels`, `category`, `intermediary`, `color`: makes a merchant by hand; the next imported lines whose labels clean as one of `labels` are its. Refused: a name taken, a label that cleans to nothing, or one naming another merchant (move it with edit alias and to).",
  ],
  ["create", NAMES],
  [
    "create",
    'Examples: {"action":"create","name":"Riverside Bakery","labels":["CB RIVERSIDE BAKERY"],"color":"amber"}',
  ],
  ["edit", WRITES],
  [
    "edit",
    "- `edit` with `color` (a key, or automatic), `labels` (adds them, refused as create), `logo` (base64 of a PNG, JPEG or WebP, 256 KiB at most, about 349,528 characters; it replaces the one it has; the user can also upload it in Gousset) or `clear_logo: true` (its initials again).",
  ],
  [
    "edit",
    "- `edit` with `name`: renames; refused when another merchant has the name (merge instead).",
  ],
  [
    "edit",
    "- `edit` with `alias` and `to`: moves one of the merchant's cleaned labels, and its lines, to the merchant named `to`, made when none has it: how a merchant is split.",
  ],
  [
    "edit",
    "- `edit` with `category`: sets the merchant's default category, the one its entries go in by default, expense or income, named as `categories` lists it (\"Parent > Child\" for a child; add `kind` when an expense and an income category share the name). `clear_category: true`, alone, clears it. Its entries not classified yet (classified by default) of that kind move to it, and still count as to review; cleared, they go back to the fallback; the user's own choices stay. An archived or unknown category is refused. Merging categories moves it; archiving keeps it, shown archived, and it then classifies nothing new.",
  ],
  [
    "edit",
    "- `edit` with `intermediary` true/false: marks it a payment intermediary (PayPal…), whose labels hide who was paid, or not.",
  ],
  [
    "edit",
    "- `edit` with `subscription` false: its payments are no subscription, and `month` subscriptions never proposes them again; true proposes them again.",
  ],
  [
    "edit",
    "- `edit` with `paid_on` (a day the series was paid, as `month` subscriptions writes it; another day is refused) and `instalments` (2 to 36; true when the user does not know how many): that series is a purchase in instalments, no subscription; false: never one. `clear_instalments` takes it back. A purchase's lines then say which instalment each is, and share one note and the receipts of all (`lines` show).",
  ],
  ["edit", NAMES],
  [
    "edit",
    'Examples: {"action":"edit","merchant":"Greenmarket","name":"Green Market"} · {"action":"edit","merchant":"Greenmarket","alias":"GREENMARKET FUEL","to":"Greenmarket Fuel"} · {"action":"edit","merchant":"Greenmarket","category":"Groceries > Supermarket"} · {"action":"edit","merchant":"Greenmarket","clear_category":true} · {"action":"edit","merchant":"Streamly","subscription":false}',
  ],
  ["merge", WRITES],
  [
    "merge",
    "- `merge`: moves every cleaned label of `merchant` to `into`, then deletes `merchant`; `into` keeps its default category, or takes `merchant`'s when it has none.",
  ],
  ["merge", NAMES],
  ["merge", 'Examples: {"action":"merge","merchant":"Green Mkt","into":"Greenmarket"}'],
  ["assign", WRITES],
  [
    "assign",
    "- `assign` with `line` (a `lines` handle) and `merchant`: sets who was paid on an intermediary's line, made when none has the name, as the user's choice, and proposes the `rules` call for the next ones. Refused: a label naming no intermediary, a line not one whole expense or income, an intermediary as `merchant`.",
  ],
  ["assign", NAMES],
  ["delete", WRITES],
  [
    "delete",
    "delete: deletes a merchant, its cleaned labels and logo, for good, only on the user's word (a write): its lines keep their category and have no merchant, and no import makes a merchant of its labels again (create, with labels, makes one by hand); refused while a rule names it, with those rules to change or delete first.",
  ],
  ["delete", NAMES],
  // Each field's description as it was, in the help about that field.
  ["text", "search: a piece of a merchant's name or of a cleaned label, any case."],
  ["limit", "list, search: how many merchants, 1 to 100; 50 if left out."],
  [
    "after",
    "list, search: an opaque handle to read on, exactly as the result's next call gives it. Never made up.",
  ],
  [
    "lineless",
    "list, search: true gives only the merchants no line names (marked no line), to tidy up: delete or merge them.",
  ],
  [
    "merchant",
    "show, edit, merge, assign, delete: the merchant's name, as list writes it (any case); assign makes it when none has it. merge: the one merged away and deleted.",
  ],
  [
    "labels",
    "create, edit: bank labels that name it, cleaned as imports clean them; edit adds them.",
  ],
  ["color", "create, edit: its avatar's colour; automatic: chosen from its name."],
  ["logo", "edit: its logo in base64, PNG, JPEG or WebP, 256 KiB at most."],
  ["alias", "edit: one of the merchant's cleaned labels, as show lists it, to move with to."],
  [
    "to",
    "edit, with alias: the name of the merchant the cleaned label moves to, made when none has it.",
  ],
  [
    "category",
    'create, edit: the merchant\'s default category, by its name or "Parent > Child" as categories list writes it (any case). Always a name: clear_category clears it. A well-known merchant (a supermarket chain, a phone operator…) comes with one from the list Gousset ships; setting or clearing it replaces it for good.',
  ],
  ["into", "merge: the name of the merchant kept."],
  ["intermediary", "create, edit: true marks it a payment intermediary."],
  ["clear_category", "edit: true clears the merchant's default category; alone, without category."],
  [
    "kind",
    'create, edit, with category: expense or income, when an expense and an income category share the name ("Other").',
  ],
  ["line", "assign: the line's handle, exactly as lines gives it."],
  [
    "subscription",
    "edit: false, its payments are no subscription and none is proposed again; true proposes them again.",
  ],
  [
    "paid_on",
    'edit, with instalments or clear_instalments: a day one payment of the series was made, YYYY-MM-DD, as month subscriptions writes it: {"action":"edit","merchant":"Bigshop","paid_on":"2026-06-05","instalments":4}.',
  ],
  [
    "instalments",
    "edit, with paid_on: that series is a purchase paid in this many monthly instalments, 2 to 36 (three years, as far back as detection reads): no subscription, it ends after the last. true: a purchase paid in instalments whose count the user does not know: it takes each next instalment as it comes, up to 36 (its first must stay within the three years read), is never stopped, and a count given later replaces it. false: it is no plan, never proposed as one.",
  ],
  ["clear_instalments", "edit, with paid_on: true takes back the user's answer, a plan or none."],
] as const;

/** The text of `merchants`' help about one action or field, and whether it is an error. */
async function helpAbout(client: Client, about: string) {
  const result = await client.callTool({ name: "merchants", arguments: { action: "help", about } });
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

test("every moved sentence is found in an answer of merchants help", async ({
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

test("merchants lists under 4,000 characters, its description under 2,000", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const { tools } = await client.listTools();
  const merchants = tools.find((tool) => tool.name === "merchants");

  expect(JSON.stringify(merchants).length).toBeLessThan(4000);
  expect(merchants?.description?.length ?? 0).toBeGreaterThan(0);
  expect(merchants?.description?.length ?? 0).toBeLessThan(2000);
});

test("every action and field with help answers, and the index names them", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const listed = await client.callTool({ name: "merchants", arguments: { action: "help" } });
  const [first] = listed.content ?? [];
  const text = first?.type === "text" ? first.text : "";

  for (const [about] of MOVED) {
    expect(text, about).toContain(about);
  }
});
