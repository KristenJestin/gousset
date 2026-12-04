import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";

import { connectMcp, expect, test } from "../src/test";

// Issue #329, "How to verify", through the official MCP client and the real OAuth flow, on a token
// that reads only: `help` is a read. The detail of `lines` moved from its description and its
// fields' descriptions to its help, never lost (docs/mcp.md, §4, "The budget"): each text moved is
// read here in the answer of the help it moved to, word for word.

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

/** Each text moved, and the `about` whose help answers it. */
const MOVED = [
  // The description, sentence by sentence.
  [
    "search",
    "`search` finds lines by a piece of their label, memo or counterparty (`text`, any case), one account (`account`), a period (`from`, `to`, YYYY-MM-DD, both included), an amount range (`amount_min`, `amount_max`), or the lines to review (`to_review: true`, listed only then: near duplicates held, transfers whose other side the user chooses, and every counted line still classified by default, that is not classified yet); newest first, with how many match in all, each line's category and its handle.",
  ],
  [
    "show",
    "`show` gives one line by that handle: its account, days, amount (and the amount in another currency), label, memo, counterparty, category, expiry, the line a held one looks like, its transfer, and the import it came from or how it was made.",
  ],
  [
    "classify",
    'Writes, with the write scope: `classify` says what `line` is, by `kind`: "transfer", "expense" or "income".',
  ],
  [
    "classify",
    'With "expense" or "income", the line goes in `category`, named as `categories` list writes it (any case): a name alone is the top-level category of that name, else its one child; "Parent > Child" names a child.',
  ],
  ["classify", "Without `category`, the kind's fallback."],
  ["classify", "`kind` may be left out with a category: the line's own."],
  ["classify", "Kept as the user's choice: no rule changes it unasked."],
  [
    "classify",
    "The answer proposes the `rules` call that classifies lines like it the same way from then on.",
  ],
  [
    "classify",
    'Refused, with what to do: a line held, discarded or of no amount (no expense nor income), a side of a transfer (unpair it first), a line split across several expenses, a kind or category of the other kind than the line\'s (money out is an expense, money in an income), an archived category, an unknown or ambiguous category name (with the names to choose from), a category with "transfer".',
  ],
  [
    "pair",
    "`pair` pairs `line` and `other` as one transfer, never spending; `line` alone: its only candidate; neither: every clear pair.",
  ],
  ["pair", '`classify` `kind` "transfer" is the same; `unpair` undoes it.'],
  ["pair", "Refused: lines of one account or direction, a paired line, several candidates."],
  [
    "pair",
    "With `account` in place of `other`, an account kept by its balance: Gousset makes its side, which its noted balances' movements then leave out; refused for an account kept by its lines or of another currency.",
  ],
  ["link", "An expense counts once, at payments less refunds."],
  [
    "link",
    "`link` adds `line` to `into`'s expense: a payment if its money goes the same way (75 paid 25 + 50 on two accounts), else a refund; `unlink` undoes it.",
  ],
  ["split", "`split` spreads it over categories."],
  [
    "link",
    "Refused: transfer sides, held lines, another currency, a refund above the net cost, linking a split line.",
  ],
  ["link", "`show` gives the expense and purchases it may cancel."],
  [
    "search",
    "`account` is the name as `accounts` lists it (any case); add `institution` when two accounts share it.",
  ],
  ["search", "An unknown or ambiguous name is refused with the names to choose from."],
  [
    "search",
    'Amounts are decimal strings in each account\'s own currency, without sign or currency, compared with the line\'s absolute amount: a -42.90 EUR payment matches "amount_min":"40".',
  ],
  [
    "search",
    "A period that ends before it starts, an amount that is no decimal, or an `after` no result gave is refused.",
  ],
  [
    "search",
    "`limit` is 1 to 100 lines, 50 by default; when more remain, the result writes the exact next call with `after`: copy it.",
  ],
  [
    "search",
    'Examples: {"action":"search","text":"corner cafe","account":"Current account","institution":"Riverside Bank","from":"2026-10-01"} · {"action":"search","amount_min":"40","amount_max":"45.50"} · {"action":"show","line":"<a handle search gave>"} · {"action":"classify","line":"<a handle search gave>","kind":"expense","category":"Groceries > Bakery"} · {"action":"pair","line":"<a handle search gave>","account":"Gift card"}',
  ],
  // The action field's description, action by action.
  [
    "link",
    "link: a line becomes a payment or a refund of another line's expense; a side of a transfer from a benefit account funds it, which keeps its cost (writes).",
  ],
  ["unlink", "unlink: a line leaves its expense, or unfunds (writes)."],
  [
    "refuse_refund",
    "refuse_refund: a line coming back that show proposes as a refund is none: an ordinary income, counted as received, never proposed again; a maybe refund counts as no income until the user confirms it (link) or refuses it (writes).",
  ],
  [
    "delete_receipt",
    "delete_receipt: deletes one of a line's receipts and its file, for good, only on the user's word; show lists them with their handles. Attaching one is the browser's: MCP carries no file (writes).",
  ],
  // Each field's description, as it was.
  ["text", "search: a piece of the label, memo or counterparty's name, any case."],
  [
    "account",
    "search: one account's lines, by its name as accounts lists it (any case). pair, classify: in place of other, an account kept by its balance, whose side Gousset makes.",
  ],
  [
    "institution",
    "search, pair, classify: the account's bank or issuer, when two accounts share the name.",
  ],
  [
    "subject",
    'search: the lines of the expenses attached to this subject or to one within it, by its path ("House > Garden shed") or its own name, as subjects lists it.',
  ],
  ["from", "search: booked on or after this day, YYYY-MM-DD."],
  ["to", "search: booked on or before this day, YYYY-MM-DD."],
  [
    "amount_min",
    'search: the least absolute amount, a decimal in each account\'s currency ("40", "12.50").',
  ],
  ["amount_max", "search: the greatest absolute amount, the same way."],
  [
    "to_review",
    "search: true for the lines to review only: near duplicates held, lines whose transfer's other side the user chooses among several, and every counted line still classified by default (not classified yet).",
  ],
  ["limit", "search: how many lines, 1 to 100; 50 if left out."],
  [
    "after",
    "search: an opaque handle to read on, exactly as the result's next call gives it. Never made up.",
  ],
  [
    "line",
    "show, pair, classify, unpair, link, unlink, split, refuse_refund: the line's handle, as search gives it.",
  ],
  ["receipt", "delete_receipt: the receipt's handle, as show gives it after each receipt."],
  [
    "other",
    "pair, classify: the handle of the transfer's other side; left out, the line's only candidate.",
  ],
  [
    "into",
    "link: the handle of a line of the expense that line joins or funds: one of its payments or refunds.",
  ],
  [
    "lines",
    'link: in place of line, several handles that join into\'s expense in one call, all or none: the refunds of one purchase show proposes together; leave one out to keep it apart. ["<a refund\'s handle>","<another\'s>"].',
  ],
  [
    "shares",
    'split: 1 to 20 shares, adding up to the line\'s absolute amount; one share puts the line back in one category. A 75 line: [{"category":"Groceries","amount":"30"},{"category":"Home","amount":"45"}].',
  ],
  ["shares", "A category of the line's kind, named as for classify."],
  [
    "shares",
    'Its share, a decimal in the account\'s currency, without sign nor currency ("30", "12.50").',
  ],
  [
    "shares",
    'Its subjects, by path or name, as subjects lists them; [] for none; left out, the subjects the line had. A 75 line for the van and the trip: [{"category":"Transport > Fuel","amount":"40","subjects":["Van"]},{"category":"Transport > Fuel","amount":"35","subjects":["Alps 2026"]}].',
  ],
  [
    "kind",
    "classify: what the line is: transfer (one side of money moved between two of the user's accounts), expense (money out) or income (money in), in category, or in that kind's fallback when category is left out. Left out with a category: the line's own kind.",
  ],
  [
    "category",
    'classify, with kind expense or income: the category as categories list writes it (any case): a name alone is the top-level category of that name, else its one child; "Parent > Child" names a child. Left out: the kind\'s fallback.',
  ],
  // The description's own example (#415, moved to make room for the merchant and category filters).
  [
    "classify",
    '{"action":"classify","line":"<a handle search gave>","kind":"expense","category":"Groceries > Bakery"}',
  ],
] as const;

/** The text of `lines`' help about one action or field, and whether it is an error. */
async function helpAbout(client: Client, about: string) {
  const result = await client.callTool({ name: "lines", arguments: { action: "help", about } });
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

test("every moved sentence is found in an answer of lines help", async ({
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

test("lines lists under 4,000 characters, its description under 2,000", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const { tools } = await client.listTools();
  const lines = tools.find((tool) => tool.name === "lines");

  expect(JSON.stringify(lines).length).toBeLessThan(4000);
  expect(lines?.description?.length ?? 0).toBeGreaterThan(0);
  expect(lines?.description?.length ?? 0).toBeLessThan(2000);
});
