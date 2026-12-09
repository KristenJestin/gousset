import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";

import { connectMcp, expect, test } from "../src/test";

// Issue #387, "How to verify", through the official MCP client and the real OAuth flow, on a token
// that reads only: `help` is a read. The detail of `accounts` moved from its description, its
// action field's description and its fields' descriptions to its help, never lost (docs/mcp.md,
// §4, "The budget"): each text moved is read here in the answer of the help it moved to, word for
// word.

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

const NAMING =
  "Name an account by `name`, as `list` writes it (any case), with `institution` when two share it. Amounts are decimal strings in the account's currency. Refused, saying what to do: an unknown or ambiguous name, a currency off ISO 4217's list, a card without `settles_into` (its current account) or another kind with one, a new currency once the account has lines, closing a closed account, a balance on an account kept by its lines, an expiry before its credit.";

const USE =
  'Use `list` for "how much do I have, and where?", `show` for "does my balance match my bank\'s?" or "what expires when on my meal vouchers?", the writes to set the user\'s accounts up.';

const ENVELOPE = "list and show give a tax envelope's cap, room left and key date.";

const SCHEDULE = [
  "schedule: the loan's amortization schedule, the bank's table as text: a header line naming its columns, then one line per instalment, oldest first, fields apart by ; or , or tabs (pasted from a spreadsheet).",
  "Columns by name, in English or French: a day (date, date d'échéance), interest (intérêts), capital (amortissement) and capital left (capital restant dû); instalment (mensualité) and insurance (assurance) when it has them; an instalment's number (N°, no, numéro), which tells a table that starts mid-loan (see mid_loan); others are read past.",
  "Days 2026-03-10 or 10/03/2026; amounts in the loan's currency, signs read past.",
  "Each row adds up: instalment = interest + insurance + capital; capital left = the row before's less this capital (the first row's capital and capital left make what was owed before it), but the last row may say 0 with a rounding gap of 100 minor units at most (1.00 in a two-decimal currency), which the result names.",
  "At most 600 rows.",
  "The text holds at most 200,000 characters.",
  "It replaces the loan's schedule: a line that paid an instalment of the same day and amount keeps it, as the user left it (its category too); every other line that paid one is freed, a whole expense again, and the result names it.",
  "Then each line paying an instalment is found and split: its interest and insurance stay its expense, its capital is the debt going down, set aside.",
  "Refused, nothing kept: a header without those columns, a row that does not add up or chain, a text past these sizes, an account that is no loan, a loan whose kind or currency changed meanwhile (send it again).",
  String.raw`Example: "date;instalment;interest;insurance;capital;capital left\n2026-02-10;640.00;208.00;25.00;407.00;119593.00\n2026-03-10;640.00;207.00;25.00;408.00;119185.00"`,
].join(" ");

/** Each text moved, and the `about` whose help answers it. */
const MOVED = [
  // The description's sentences, each in the help of the action it is about.
  [
    "list",
    "The user's accounts: read them, and create and change them as Gousset's accounts page does.",
  ],
  [
    "list",
    "`list`: every account by group (available, restricted, savings and investments, owed) with its balance today and how far its statements go, each group's totals per currency (never converted), closed accounts apart.",
  ],
  ["list", ENVELOPE],
  ["list", USE],
  [
    "show",
    "`show`: one account's balance, its last lines newest first with the balance after each (`lines`, 1 to 100, 20 by default; the result writes the call to read older ones), the check against its latest statement balance, and a benefit account's credits: order of use, what is left, what expires when.",
  ],
  ["show", ENVELOPE],
  ["show", "show also gives a loan's schedule, with its instalments around today."],
  ["show", USE],
  ["show", NAMING],
  ["create", "Writes need a connection allowed to write."],
  [
    "create",
    "`create` needs `name` and `kind`, and is not idempotent: a repeat makes a second account, so list first.",
  ],
  ["create", NAMING],
  [
    "create",
    'Examples: {"action":"show","name":"Livret A","institution":"Riverside Bank"} · {"action":"create","name":"Deferred card","kind":"card","settles_into":"Current account","opening_balance":"-120.40"} · {"action":"note_balance","name":"Mortgage","day":"2026-10-31","balance":"-149500"}',
  ],
  ["edit", "`edit` changes only what it is given."],
  ["edit", NAMING],
  ["close", "`close` keeps the lines and leaves the totals; `reopen` undoes it."],
  ["close", NAMING],
  ["reopen", "`close` keeps the lines and leaves the totals; `reopen` undoes it."],
  [
    "note_balance",
    '`note_balance`: the balance of an account kept by a noted balance (`mode` balance), one a day (`""` removes it); it makes the day\'s movement line, in its `category`.',
  ],
  ["note_balance", NAMING],
  [
    "set_expiry",
    "`set_expiry`: when a benefit credit expires, by its handle from the `lines` tool.",
  ],
  ["set_expiry", NAMING],
  [
    "schedule",
    "schedule (a write): a loan's amortization schedule, the bank's table in the schedule field, in place of the one before: each line paying an instalment is split, its interest and insurance an expense, its capital the debt going down, set aside.",
  ],
  [
    "delete",
    "delete (a write), only on the user's word, removes for good an account made by mistake that holds nothing (no line of any source, no balance, no import done or under way, an opening balance of 0, no card debited from it, no subject naming it) and changes the rules that name it, each turned off or rid of its condition account is not it, which the answer lists; show lists first what keeps it and what becomes of those rules. One that holds anything is refused with what it holds: close it instead, which keeps its history.",
  ],
  [
    "institutions",
    "institutions: the user's banks by name, each with its accounts, its look, and its open accounts' total per currency, loans included.",
  ],
  [
    "institution_edit",
    "institution_edit (a write): a bank's new_name (its accounts follow), color, logo.",
  ],
  [
    "institution_merge",
    "institution_merge (a write): moves the accounts of institution to into, which keeps its look, taking the other's colour or logo when it has none, then deletes institution.",
  ],
  ["institution_delete", "institution_delete (a write): a bank no account is at, open or closed."],
  // The action field's sentences, action by action: in the same helps.
  // Each field's description as it was, in the help about that field.
  ["name", "The account's name, as list writes it (any case). create: the new account's name."],
  [
    "institution",
    "The account's bank or issuer, when two accounts share the name. create: the new account's, the user's bank of that exact name, made when none has it. institution_edit, institution_merge, institution_delete: the bank, as institutions lists it.",
  ],
  ["lines", "show: how many of the last lines to give, 1 to 100; 20 if left out."],
  [
    "before",
    "show: an opaque handle to read lines older than the last page, exactly as the result gives it. Never made up.",
  ],
  [
    "instalments_from",
    "show, a loan with a schedule: its instalments due on or after this day, YYYY-MM-DD, oldest first, 24 at a time, each with its capital left and the line that paid it, in place of the account's lines; the result writes the call that reads the next ones. Left out, show gives the instalments around today and the call that reads them all from the first.",
  ],
  [
    "kind",
    "create, edit: card is a deferred debit card; benefit holds restricted money (meal vouchers, gift cards); per is a retirement savings plan, locked until envelope_key_date.",
  ],
  [
    "mode",
    "create, edit: lines, kept by its imported lines (the default), or balance, a balance noted by hand (a loan, say). From balance to lines deletes its movements: refused while one holds a receipt.",
  ],
  [
    "opening_balance",
    'create, edit: the balance before its first line, a decimal in its currency with a point for decimals ("-1,234.56"); 0 when left out on create.',
  ],
  [
    "settles_into",
    "create, edit, a card only, which needs it: the name of the open current account it is debited from each month.",
  ],
  ["settles_into_institution", "The bank of settles_into, when two accounts share its name."],
  [
    "credit_order",
    "create, edit, a benefit account: which credits are used first; oldest_first unless the issuer uses the soonest to expire first.",
  ],
  [
    "top_up_days",
    "create, edit, a benefit account: the days, 0 to 7, its issuer takes to charge a purchase's rest to a bank card: a bank line naming the issuer that soon after a card line that used up the card or its cap joins that purchase as one expense, the lines already there too; 3 by default.",
  ],
  [
    "top_up_cap",
    'create, edit, a benefit account: the most it pays a day, a decimal; "" when unknown.',
  ],
  [
    "envelope",
    'create, edit, a savings or securities account: the name of a tax envelope of the user\'s own ("LDDS"); "" for none. livret_a, pea, life_insurance and per are kinds, each with its envelope.',
  ],
  [
    "contribution_cap",
    'create, edit, an account under an envelope: the most that may be paid in, a decimal; "" for the legal cap (PEA 150,000, Livret A 22,950; none otherwise). Left out: unchanged, the legal one for a new envelope.',
  ],
  [
    "envelope_key_date",
    'create, edit, under an envelope: its key date, YYYY-MM-DD; "" for its rule (5 years after opened_on for a PEA, 8 for life insurance; for a PER the retirement day; none otherwise). Left out: unchanged, its rule for a new envelope.',
  ],
  [
    "issuer_aliases",
    'create, edit, a benefit account: other names its issuer goes by on bank lines, as a brand of it (["MealPass"]), each looked for as the institution is to match its top-ups; no comma; [] removes them, left out keeps them.',
  ],
  [
    "borrowed",
    'create, edit, a loan: what was borrowed, a decimal in its currency ("150000.00"), as the loan\'s offer says; "" when unknown. Its schedule names it; one that starts mid-loan never counts it.',
  ],
  [
    "category",
    'create, edit, an account kept by its balance: the category its movements go to, as categories list writes it ("Parent > Child" for a child); "" for none. Refused for an investment account or a loan: their movements are changes in value, with no category.',
  ],
  [
    "category_kind",
    "create, edit: the category's kind, when an expense and an income one share its name.",
  ],
  ["new_name", "edit: the account's new name. institution_edit: the bank's."],
  ["new_institution", 'edit: its new bank or issuer; "" removes it.'],
  ["iban", 'edit: the IBAN imported files recognise it by; "" clears it. See help.'],
  ["number", 'edit: the account number OFX files give (ACCTID); "" clears it.'],
  ["color", "institution_edit: the bank's avatar colour; automatic: chosen from its name."],
  [
    "logo",
    'institution_edit: its logo in base64, PNG, JPEG or WebP, 256 KiB at most; "" removes it.',
  ],
  ["into", "institution_merge: the bank kept, by name."],
  [
    "balance",
    'note_balance: the balance, a decimal in the account\'s currency ("-149,500.00"); on a day already noted it corrects that balance. "" removes the balance noted on day, with its movement; refused while that movement holds a receipt. On an investment account kept by its lines, its cash\'s value alone (a life insurance\'s euro fund), whose movement is its interest.',
  ],
  ["line", "set_expiry: the credit's line handle, as lines search gives it."],
  [
    "expires_on",
    'set_expiry: the day the credit expires, YYYY-MM-DD, or "" to take its expiry away.',
  ],
  ["schedule", SCHEDULE],
  [
    "mid_loan",
    "schedule: true when the table starts mid-loan, its first row not the loan's first instalment, and has no number column saying so (a first row numbered past 1 says it alone). Its first row's capital and capital left are then the capital left on the instalment before, never what was borrowed. Left out: a table without numbers is the whole loan.",
  ],
  [
    "currency",
    "create, edit: an ISO 4217 code; EUR when left out on create. Fixed once the account has a line or a balance.",
  ],
  ["opened_on", "create, edit: the day it was opened, YYYY-MM-DD."],
  ["closed_on", "close: the day it was closed, YYYY-MM-DD; today when left out."],
  ["day", "note_balance: the day the balance is at the end of; today when left out."],
] as const;

/** The text of `accounts`' help about one action or field, and whether it is an error. */
async function helpAbout(client: Client, about: string) {
  const result = await client.callTool({ name: "accounts", arguments: { action: "help", about } });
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

test("every moved sentence is found in an answer of accounts help", async ({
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

test("accounts lists under 4,000 characters, its description under 2,000", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const { tools } = await client.listTools();
  const accounts = tools.find((tool) => tool.name === "accounts");

  expect(JSON.stringify(accounts).length).toBeLessThan(4000);
  expect(accounts?.description?.length ?? 0).toBeGreaterThan(0);
  expect(accounts?.description?.length ?? 0).toBeLessThan(2000);
});

test("every action and field with help answers, and the index names them", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const listed = await client.callTool({ name: "accounts", arguments: { action: "help" } });
  const [first] = listed.content ?? [];
  const text = first?.type === "text" ? first.text : "";

  for (const [about] of MOVED) {
    expect(text, about).toContain(about);
  }
});
