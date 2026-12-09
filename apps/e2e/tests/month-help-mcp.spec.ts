import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";

import { connectMcp, expect, test } from "../src/test";

// Issue #549, "How to verify", through the official MCP client and the real OAuth flow, on a token
// that reads only: `help` is a read. The detail of `month` moved from its description and its `by`
// field's description to its help, never lost (docs/mcp.md, §4, "The budget"): each text moved is
// read here in the answer of the help it moved to, word for word.

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

/** Each text moved, and the `about` whose help answers it. */
const MOVED = [
  [
    "summary",
    '`summary`, for "how did my month go?" or "what is left?": received (a line coming back that may be a refund is left out and counted apart until the user answers), spent against the average and the previous month, set aside (net transfers onto savings and investments), left (received less spent and set aside) with what benefit accounts received and paid apart, what planned payments still bring or take and each available account\'s expected end of month (planned month), incomes and transfers, lines to review (review settles them), imports, flags. Changes in value of investment accounts and in debt of loans kept by their balance are given apart, never received nor spent.',
  ],
  [
    "spending",
    '`spending`, by category (default) or merchant: each row at net cost, on the day it happened, against its average and the previous month; a transfer is never spending. Categories with children, benchmark and drift. A merchant is who was paid, else a payment intermediary (PayPal) when nothing better is known; "no merchant" holds expenses naming several or none, last. By subject: each subject with an expense in the month, by path, a parent with its children\'s expenses, each once; an expense counts whole in each of its subjects, so rows never add up.',
  ],
  [
    "subscriptions",
    "`subscriptions`, with `month` (YYYY-MM, the current one if left out; a month to come is refused): the payments that recur (merchant, weekly, monthly or yearly, usual price, last paid day and amount, next expected day), those that stopped (the expected day that did not come) and the prices that rose (from, to). Detected on read from the user's own expenses of the three years up to the month's end (today, in the current month): one merchant paid at a steady rhythm and price, at least 4 times weekly, 3 monthly or 2 yearly; a bill that varies is none. A merchant the user says is no subscription is never proposed: merchants edit with subscription false; true proposes it again. Apart, the purchases paid in monthly instalments that run in the month: each with its count, how many are paid and its end, never stopped; one whose labels number it (n/N) or name a credit intermediary (Klarna) is proposed until the user confirms it with merchants edit with paid_on and instalments.",
  ],
  [
    "benchmarks",
    "`benchmarks`, with `month` (the current one if left out): every expense category's spending against its benchmark, the categories that drift above it first. Use it for \"am I spending more than usual?\" or \"which categories went over?\". Each category: what its expenses cost in the month, each at its net cost (payments less refunds; a split line counts its share in each category; transfers are no spending), a top-level category with its children's; then its benchmark: the monthly average of the six months before (automatic), an amount the user set (set), or none. An automatic benchmark counts only the full months from the user's first entry on, so a new user's is the average of fewer months; there is none yet for a category with nothing spent, net, in those months. A category drifts when it cost more than its benchmark, by any amount; one without a benchmark never drifts. Amounts are in the user's currency; spending on accounts of another currency is shown apart, never converted nor compared. Archived categories show only when they had spending that month. To change a benchmark, use categories edit.",
  ],
  // The examples line of the description: each call is the `A call:` of its action's help.
  ["summary", '{"action":"summary"}'],
  ["spending", '{"action":"spending","by":"merchant","month":"2026-10"}'],
  ["days", '{"action":"days","name":"Groceries > Bakery"}'],
  ["benchmarks", '{"action":"benchmarks"}'],
  // The `by` field's description as it was, in the help about that field and about `days`.
  [
    "by",
    "spending, days: category (default), merchant or subject. By subject, an expense counts whole in each of its subjects and once in a parent: the rows never add up.",
  ],
  [
    "days",
    "spending, days: category (default), merchant or subject. By subject, an expense counts whole in each of its subjects and once in a parent: the rows never add up.",
  ],
] as const;

/** The text of `month`'s help about one action or field, and whether it is an error. */
async function helpAbout(client: Client, about: string) {
  const result = await client.callTool({ name: "month", arguments: { action: "help", about } });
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

test("every moved sentence is found in an answer of month help", async ({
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

test("month lists under 4,000 characters, its description under 2,000", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const { tools } = await client.listTools();
  const month = tools.find((tool) => tool.name === "month");

  expect(JSON.stringify(month).length).toBeLessThan(4000);
  expect(month?.description?.length ?? 0).toBeGreaterThan(0);
  expect(month?.description?.length ?? 0).toBeLessThan(2000);
});

test("every action and field with help answers, and the index names them", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const listed = await client.callTool({ name: "month", arguments: { action: "help" } });
  const [first] = listed.content ?? [];
  const text = first?.type === "text" ? first.text : "";

  for (const about of new Set(MOVED.map(([topic]) => topic))) {
    expect(text, about).toContain(about);
  }
});
