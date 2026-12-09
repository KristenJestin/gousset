import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";

import { connectMcp, expect, test } from "../src/test";

// Issue #547, "How to verify", through the official MCP client and the real OAuth flow, on a token
// that reads only: `help` is a read. The detail of `investments` moved from its description and its
// fields' descriptions to its help, never lost (docs/mcp.md, §4, "The budget"): each text moved is
// read here in the answer of the help it moved to, word for word.

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

const INTRO =
  "The user's investments: each investment account (PEA, life insurance, securities account), its positions by ISIN, at cost and at value, and their operations.";

const COST = "At cost is what was paid, fees included.";

const VALUE =
  "The value is the units at the latest price, in the security's currency, with the price's day, fetched daily or entered by hand, stale past 5 days; without a price, the result says why.";

const RETURNS =
  "Net contributions (what came from the user's pocket, less what went back), gain (value less what the user and the employer put in, realised and latent apart, with its percent) and annualised money-weighted return, per account, per position and over all accounts of a currency; an account kept by a noted balance is worth its latest one, its figures as of that day, its gain not split; a figure that cannot be sure is left out and the result says why (no price, another currency, earlier operations missing, no balance noted yet, under a year of history for the return).";

const LIST =
  "`list`: every investment account with its envelope (its cap, the room left under it, its key date and how far off) and cash, its open positions (security, ISIN, units, average cost, cost, value, returns; incomplete when more was sold than held), its total when every position is valued in its currency, its net contributions by year, gain and return.";

const SHOW =
  "`show` with `account`: its envelope and returns, then its operations, newest first, 20 a page (`limit`; the result writes the next call); with `isin`, alone or with `account`, one position, its returns and its operations.";

const HISTORY =
  "`history` with `account`: its value over time and what was put in beneath it, newest first, 100 days a page; without, over all accounts of each currency, the days of a page shared among them.";

const USE =
  "Use it for \"what do I hold, what did it cost, what is it worth, what did I put in and gain?\"; `accounts` for every account's balance, `lines` for other accounts' lines, `imports` to bring in a broker's operations file.";

const WRITES = "Writes need a connection allowed to write.";

const ADD =
  "`add_operation` enters one by hand on an investment account kept by its lines; not idempotent: a repeat adds a second.";

const EDIT =
  "`edit_operation` corrects one, by its `operation` handle from `show` and its `account`, given whole as for add.";

const DELETE = "`delete_operation` deletes one and its cash line.";

const PAIRED = "A deposit or a withdrawal is paired at once with its only transfer candidate.";

const ENTER_PRICE =
  "`enter_price` enters a price by hand: `isin`, a `day` up to today, `unit_price` in the security's currency; it replaces that day's and values the position whatever it lacked.";

const DELETE_PRICE = "`delete_price` deletes one, by `isin` and `day`.";

const AMOUNT =
  "`amount` is the cash the operation moved, signed, fees included: negative for a purchase, a fee or a withdrawal, positive for a sale, a dividend or a deposit.";

const TRADE =
  "A purchase and a sale need `isin`, `quantity` and `unit_price` (decimal strings, a point for decimals), a dividend `isin`; a dividend's `fees` is its tax withheld.";

const REFUSED =
  "Refused, saying what to do: a wrong sign, an ISIN whose check digit fails, a quantity of zero, an account that is no investment or is kept by a noted balance, a price of zero or a day after today.";

const EXAMPLES =
  'Example, a purchase of 2.9791 units at 112.4519 with 0.99 of fees: {"action":"add_operation","account":"Northbank PEA","kind":"purchase","day":"2026-10-14","isin":"XX0000000002","quantity":"2.9791","unit_price":"112.4519","fees":"0.99","amount":"-335.99"}; a price entered by hand: {"action":"enter_price","isin":"XX0000000002","day":"2026-11-27","unit_price":"116.40"}';

/** Each text moved, and the `about` whose help answers it. */
const MOVED = [
  ["list", INTRO],
  ["list", COST],
  ["show", COST],
  ["list", VALUE],
  ["show", VALUE],
  ["list", RETURNS],
  ["show", RETURNS],
  ["history", RETURNS],
  ["list", LIST],
  ["show", SHOW],
  ["history", HISTORY],
  ["list", USE],
  ["show", USE],
  ["history", USE],
  ["add_operation", WRITES],
  ["edit_operation", WRITES],
  ["delete_operation", WRITES],
  ["enter_price", WRITES],
  ["delete_price", WRITES],
  ["add_operation", ADD],
  ["edit_operation", EDIT],
  ["delete_operation", DELETE],
  ["add_operation", PAIRED],
  ["edit_operation", PAIRED],
  ["enter_price", ENTER_PRICE],
  ["delete_price", DELETE_PRICE],
  ["add_operation", AMOUNT],
  ["edit_operation", AMOUNT],
  ["add_operation", TRADE],
  ["edit_operation", TRADE],
  ["add_operation", REFUSED],
  ["edit_operation", REFUSED],
  ["enter_price", REFUSED],
  ["add_operation", EXAMPLES],
  ["enter_price", EXAMPLES],
  ["account", "An investment account's name, as list writes it (any case)."],
  [
    "isin",
    "show: one position. add_operation, edit_operation: the security of a purchase, a sale, a dividend (a fee may name one). enter_price, delete_price: the security priced.",
  ],
  [
    "limit",
    "show: operations a page, 20 by default; history: days a page, 100 by default. 1 to 100.",
  ],
  ["amount", "The cash moved, signed, fees included, a decimal in the account's currency."],
  [
    "paid_by",
    'deposit: "employer" for what an employer paid in (a PER), an income, never a transfer; "user" by default.',
  ],
  ["quantity", 'purchase, sale: units, a decimal ("2.9791").'],
  [
    "unit_price",
    "purchase, sale: one unit's price, a decimal. enter_price: in the security's currency.",
  ],
] as const;

/** The text of `investments`' help about one action or field, and whether it is an error. */
async function helpAbout(client: Client, about: string) {
  const result = await client.callTool({
    name: "investments",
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

test("every moved sentence is found in an answer of investments help", async ({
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

test("investments lists under 4,000 characters, its description under 2,000", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const { tools } = await client.listTools();
  const investments = tools.find((tool) => tool.name === "investments");

  expect(JSON.stringify(investments).length).toBeLessThan(4000);
  expect(investments?.description?.length ?? 0).toBeGreaterThan(0);
  expect(investments?.description?.length ?? 0).toBeLessThan(2000);
});

test("every action and field with help answers, and the index names them", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const listed = await client.callTool({ name: "investments", arguments: { action: "help" } });
  const [first] = listed.content ?? [];
  const text = first?.type === "text" ? first.text : "";

  for (const [about] of MOVED) {
    expect(text, about).toContain(about);
  }
});
