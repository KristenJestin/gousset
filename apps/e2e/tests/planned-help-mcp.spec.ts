import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";

import { connectMcp, expect, test } from "../src/test";

// Issue #546, "How to verify", through the official MCP client and the real OAuth flow, on a token
// that reads only: `help` is a read. The detail of `planned` moved from its description and its
// fields' descriptions to its help, never lost (docs/mcp.md, section 6): each text moved is read
// here in the answer of the help it moved to, word for word.

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

/** Each text moved, and the `about` whose help answers it. */
const MOVED = [
  [
    "show",
    "`show`: one, and its occurrences from the month's start (or `from` to `to`) with their state: to come, paid (the line that paid it), paid with the amount changed, late (its window passed with no line), skipped, paused.",
  ],
  ["show", 'Examples: {"action":"show","name":"Phone - Mobileco"}'],
  [
    "month",
    "`month` (month, the current one if left out): every occurrence due in it with its state, and the loans' instalments from their schedule; what is still to come, and each available account's expected end of month.",
  ],
  [
    "create",
    '`create` needs name, account, kind, amount, rhythm, starts_on (or from_subscription, a merchant of `month` subscriptions); optional approx (exact, "5%", "20.00"), category, merchant (or label, a text the line\'s label contains), every, day_rule, shift, and ends_on or count (neither: it goes on).',
  ],
  [
    "create",
    "A day: day_rule start_day is starts_on's day of the month, held to a shorter month's last (a 31st is 30 April, 02-29 is 02-28 in a common year), or its weekday weekly; last_day; last_business_day. shift moves a weekend or a public holiday to the business day before or after.",
  ],
  [
    "create",
    '{"action":"create","name":"Salary - Example Corp","account":"Everyday account","kind":"income","amount":"2150","approx":"5%","rhythm":"monthly","day_rule":"last_business_day","starts_on":"2026-01-31"}',
  ],
  [
    "edit",
    "`edit` changes the fields given (rename for the name); amount_from: a new price from a day.",
  ],
  ["pause", "`pause` (from on, today by default) stops expecting it"],
  ["resume", "`resume` expects it again from today, the occurrences of the pause skipped."],
  ["end", "`end` (on, today by default) keeps its past occurrences, ends it for good."],
  ["skip", "`skip` and `unskip`: an occurrence, by its day."],
  ["unskip", "`skip` and `unskip`: an occurrence, by its day."],
  [
    "link",
    "Each import, a create and an edit link the lines that pay an occurrence: its account, amount, merchant or label, near its day. `link` a line by hand (on, line), `unlink` it (on): never linked again by itself.",
  ],
  [
    "unlink",
    "Each import, a create and an edit link the lines that pay an occurrence: its account, amount, merchant or label, near its day. `link` a line by hand (on, line), `unlink` it (on): never linked again by itself.",
  ],
  [
    "delete",
    "`delete`, only on the user's word, removes one for good, any state; the lines that paid it stay, paid by none.",
  ],
  [
    "country",
    "Public holidays are those of the user's country (France by default): `country` reads it, `set_country` changes it.",
  ],
  [
    "set_country",
    "Public holidays are those of the user's country (France by default): `country` reads it, `set_country` changes it.",
  ],
  ["kind", "create, edit: expense (money out) or income (money in)."],
  [
    "amount",
    'create, edit: what is expected, a positive decimal in the account\'s currency ("9.99").',
  ],
  ["approx", 'create, edit: "exact" (default), a percentage ("5%") or an amount ("20.00").'],
  ["category", 'create, edit: its category ("Parent > Child"); edit: "none" clears it.'],
  ["merchant", 'create, edit: who is paid or pays, a merchant\'s name; edit: "none" clears it.'],
  [
    "label",
    'create, edit: a text the line\'s label contains to pay it, read when no merchant is set; edit: "none" clears it.',
  ],
  ["every", "create, edit: every that many weeks, months or years, 1 to 12; 1 if left out."],
  [
    "day_rule",
    "create, edit: the day of starts_on (default), the month's last day, or its last business day.",
  ],
  [
    "shift",
    "create, edit: a day that is a weekend or a public holiday stays (none, default) or moves to the business day before or after.",
  ],
  ["count", "create, edit: or how many times it comes, 1 to 1200."],
  ["line", "link: the line, by its handle as lines gives it."],
  ["create", "create, edit: expense (money out) or income (money in)."],
  ["edit", "create, edit: expense (money out) or income (money in)."],
  [
    "create",
    'create, edit: what is expected, a positive decimal in the account\'s currency ("9.99").',
  ],
  [
    "edit",
    'create, edit: what is expected, a positive decimal in the account\'s currency ("9.99").',
  ],
  ["create", 'create, edit: "exact" (default), a percentage ("5%") or an amount ("20.00").'],
  ["edit", 'create, edit: "exact" (default), a percentage ("5%") or an amount ("20.00").'],
  ["create", 'create, edit: its category ("Parent > Child"); edit: "none" clears it.'],
  ["edit", 'create, edit: its category ("Parent > Child"); edit: "none" clears it.'],
  ["create", 'create, edit: who is paid or pays, a merchant\'s name; edit: "none" clears it.'],
  ["edit", 'create, edit: who is paid or pays, a merchant\'s name; edit: "none" clears it.'],
  [
    "create",
    'create, edit: a text the line\'s label contains to pay it, read when no merchant is set; edit: "none" clears it.',
  ],
  [
    "edit",
    'create, edit: a text the line\'s label contains to pay it, read when no merchant is set; edit: "none" clears it.',
  ],
  ["create", "create, edit: every that many weeks, months or years, 1 to 12; 1 if left out."],
  ["edit", "create, edit: every that many weeks, months or years, 1 to 12; 1 if left out."],
  [
    "create",
    "create, edit: the day of starts_on (default), the month's last day, or its last business day.",
  ],
  [
    "edit",
    "create, edit: the day of starts_on (default), the month's last day, or its last business day.",
  ],
  [
    "create",
    "create, edit: a day that is a weekend or a public holiday stays (none, default) or moves to the business day before or after.",
  ],
  [
    "edit",
    "create, edit: a day that is a weekend or a public holiday stays (none, default) or moves to the business day before or after.",
  ],
  ["create", "create, edit: or how many times it comes, 1 to 1200."],
  ["edit", "create, edit: or how many times it comes, 1 to 1200."],
  ["link", "link: the line, by its handle as lines gives it."],
] as const;

/** The text of `planned`'s help about one action or field, and whether it is an error. */
async function helpAbout(client: Client, about: string) {
  const result = await client.callTool({ name: "planned", arguments: { action: "help", about } });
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

test("every moved sentence is found in an answer of planned help", async ({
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

test("planned lists under 4,000 characters, its description under 2,000", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const { tools } = await client.listTools();
  const planned = tools.find((tool) => tool.name === "planned");

  expect(JSON.stringify(planned).length).toBeLessThan(4000);
  expect(planned?.description?.length ?? 0).toBeGreaterThan(0);
  expect(planned?.description?.length ?? 0).toBeLessThan(2000);
});

test("every action and field with help answers, and the index names them", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const listed = await client.callTool({ name: "planned", arguments: { action: "help" } });
  const [first] = listed.content ?? [];
  const text = first?.type === "text" ? first.text : "";

  for (const [about] of MOVED) {
    expect(text, about).toContain(about);
  }
});
