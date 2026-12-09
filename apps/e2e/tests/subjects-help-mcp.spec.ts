import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";

import { connectMcp, expect, test } from "../src/test";

// Issue #388, "How to verify", through the official MCP client and the real OAuth flow, on a token
// that reads only: `help` is a read. The detail of `subjects` moved from its description, its
// action field's description and its fields' descriptions to its help, never lost (docs/mcp.md,
// §4, "The budget"): each text moved is read here in the answer of the help it moved to, word for
// word.

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

const INTRO =
  "What the user's money is spent for, beside its category: subjects they make (Van, House > Garden shed, Alps 2026), nested at any depth, archived or deleted.";

const COUNTS =
  "An expense has zero, one or several; it counts whole in each, and once in a parent, which counts its children's expenses with its own: subjects' totals never add up.";

const OPTIONS =
  "A subject may have a value (what it is worth, and the loans it is bought with), dates (a trip, a renovation), and be paid back by someone else (a work trip, a shared holiday, a claim).";

const CONFIRM =
  "A proposal or a candidate is the user's to confirm: never attach one without their yes.";

const USE = 'Use it for "what did the van cost this year?" or "what did the Alps trip cost?".';

const MERCHANTS =
  '`merchants`: a rule "merchant is" each attaches the subject to their expenses to come; `attach_past: true` attaches their past ones too.';

const PAYBACK =
  '`payback_from` (who pays it back) turns "paid back" on, null off; `payback_asked_on`, `payback_settled_on` (paid back by hand) are days.';

const NAMING =
  'Name subjects by path ("House > Garden shed") or by their own name when only one has it, merchants as `merchants` lists them, accounts as `accounts` does.';

const REFUSED =
  'Refused, saying what to do: an unknown or ambiguous name, a sibling\'s name or one holding ">", a subject under itself or one of its descendants, an archived parent, an expense attached to an archived subject, a value with more decimals than its currency, a loan that is no loan account, `loan` with `loans`, an end before the start or without one, an income (only expenses have subjects), over 500 expenses at once, 200 subjects; as payback, a line going out, held, split, linked, a transfer\'s side, of another currency or paying back another subject, a subject without the option, "paid back" turned off while lines pay it back.';

/** Each text moved, and the `about` whose help answers it. */
const MOVED = [
  // The description's sentences, each in the help of the action it is about.
  ["list", INTRO],
  ["list", COUNTS],
  ["list", OPTIONS],
  [
    "list",
    "`list`: the tree, each subject by its path, with its options and its figure: this year's cost and per month, or with dates its cost in all; paid back, where it stands (to ask, asked, partly paid back, paid back), spent, paid back and the difference, all time.",
  ],
  [
    "list",
    "`list` with `waiting: true`: only what the user still waits to be paid back for, with how much.",
  ],
  ["list", USE],
  ["show", COUNTS],
  [
    "show",
    '`show` one (`subject`) for `period` (a year, the current one by default, or "all"): total, month by month, by category, its loans and other accounts with their balances, its value, what is owed and owned, children, latest expenses, its receipts (no file; `after` reads on); with dates, the proposals: the expenses of its period not attached yet; paid back, its payback lines and the candidates: lines coming in that may pay it back.',
  ],
  ["show", CONFIRM],
  ["show", USE],
  ["show", NAMING],
  [
    "create",
    "Writes (write scope): `create` (`name`; `parent`, `value` with `currency`, `loans`, `starts_on`, `ends_on`, `accounts`, `merchants`)",
  ],
  ["create", MERCHANTS],
  ["create", PAYBACK],
  ["create", NAMING],
  ["create", REFUSED],
  [
    "create",
    'Examples: {"action":"create","name":"Van","merchants":["Fuelstop"],"attach_past":true} · {"action":"create","name":"Alps 2026","starts_on":"2026-07-01","ends_on":"2026-07-14"} · {"action":"attach_payback","subject":"Riverton trip","lines":["<a handle show gave>"]} · {"action":"show","subject":"House > Garden shed","period":"all"} · {"action":"attach","subject":"Alps 2026","expenses":["<an id show gave>"]} · {"action":"edit","subject":"Garden shed","parent":null}',
  ],
  [
    "edit",
    "`edit` one by `subject`: only what it is given changes, null clears, `loans`, `accounts` and `merchants` replace the whole list, `archived` archives or restores it.",
  ],
  ["edit", MERCHANTS],
  ["edit", PAYBACK],
  ["edit", NAMING],
  ["edit", REFUSED],
  [
    "attach",
    "`attach` `expenses` (the ids show writes) or `lines` (handles lines search gives) to `subject`; `remove: true` takes them off; `decline: true` declines proposals, remembered: never proposed for it again unless attached by hand.",
  ],
  ["attach", CONFIRM],
  ["attach", NAMING],
  ["attach", REFUSED],
  [
    "attach_payback",
    "`attach_payback` `lines` (handles of lines coming in, at most 100) to `subject`: what pays it back, no income then; `remove: true` detaches them, each an income again.",
  ],
  ["attach_payback", CONFIRM],
  ["attach_payback", NAMING],
  ["attach_payback", REFUSED],
  // The action field's sentences, in the help of the action they are about.
  [
    "delete",
    "delete (a write): deletes a subject for good, only on the user's word, and frees its name: its expenses lose it and keep their category, its declined proposals and account links go, the rules that attach only it are deleted, the others lose it and keep the rest; the answer names each rule. Refused while a subject is within it (delete or move it first) or lines pay it back (detach them first). show says first what keeps it, or what goes with it. To keep its expenses and rules, archive it instead (edit with archived: true).",
  ],
  ["delete", NAMING],
  // Each field's description as it was, in the help about that field.
  [
    "subject",
    'show, edit, attach, attach_payback, delete: the subject, by its path ("House > Garden shed") or its own name, any case.',
  ],
  [
    "waiting",
    "list: true gives only what the user still waits to be paid back for, with how much.",
  ],
  ["period", 'show: a year (2026; the current one if left out), or "all" for all time.'],
  [
    "after",
    "show: its receipts after this one, exactly as the result's next call gives it. Never made up.",
  ],
  ["name", "create: its name; edit: its new name. 1 to 100 characters, no >."],
  [
    "parent",
    "create, edit: the subject it goes under, by path or name; null (edit) moves it to the top.",
  ],
  [
    "value",
    'create, edit: what it is worth, a decimal from 0 in currency ("12000", "8500.50"); null clears it.',
  ],
  ["currency", "With value: its ISO 4217 code; the user's own currency if left out."],
  [
    "loans",
    "create, edit: the loan accounts it is bought with (a home loan and a zero-rate one), as accounts lists them; edit replaces them all, [] removes every one. A loan is never a linked account too.",
  ],
  [
    "loan",
    "create, edit: one loan, as loans with it alone (kept for a release); null is loans []. Never with loans.",
  ],
  [
    "starts_on",
    "create, edit: the first day of its dates, YYYY-MM-DD (a trip, a renovation); null clears its dates.",
  ],
  [
    "ends_on",
    "create, edit: its last day, YYYY-MM-DD, on or after starts_on; left out or null, it goes on.",
  ],
  [
    "accounts",
    'create, edit: the accounts linked to it, as accounts lists them ("Name (Institution)" when two share a name); edit replaces them all, [] unlinks every one.',
  ],
  [
    "merchants",
    "create, edit: its merchants, as merchants lists them: a rule each attaches it to their expenses to come; edit replaces them all.",
  ],
  [
    "attach_past",
    "create, edit, with merchants: true attaches the past expenses of each merchant given too, those it had included.",
  ],
  [
    "payback_from",
    'create, edit: who pays it back ("Example Corp", a friend, an insurer), 1 to 100 characters: the option "paid back"; null turns it off and clears its days.',
  ],
  [
    "payback_asked_on",
    "create, edit, with payback_from: the day the user asked to be paid back, YYYY-MM-DD; null clears it.",
  ],
  [
    "payback_settled_on",
    "create, edit, with payback_from: the day the user marked it paid back by hand, whatever came back, YYYY-MM-DD; null clears it.",
  ],
  [
    "archived",
    "edit: true archives it (it keeps its expenses and gets no new one), false restores it.",
  ],
  ["expenses", "attach: expenses, by the id show writes after expense:."],
  [
    "lines",
    "attach: lines, by the handle lines search gives: each line's expense (every share of a split line). attach_payback: lines coming in that pay the subject back, by handle.",
  ],
  ["remove", "attach, attach_payback: true takes them off the subject."],
  [
    "decline",
    "attach: true declines a dated subject's proposals: never proposed for it again, unless attached by hand.",
  ],
  // A field read in place, in the help of each action that takes it.
  [
    "create",
    "starts_on: create, edit: the first day of its dates, YYYY-MM-DD (a trip, a renovation); null clears its dates.",
  ],
  ["show", 'period: show: a year (2026; the current one if left out), or "all" for all time.'],
  [
    "attach",
    "decline: attach: true declines a dated subject's proposals: never proposed for it again, unless attached by hand.",
  ],
  ["attach_payback", "remove: attach, attach_payback: true takes them off the subject."],
  [
    "delete",
    'subject: show, edit, attach, attach_payback, delete: the subject, by its path ("House > Garden shed") or its own name, any case.',
  ],
] as const;

/** The text of `subjects`' help about one action or field, and whether it is an error. */
async function helpAbout(client: Client, about: string) {
  const result = await client.callTool({ name: "subjects", arguments: { action: "help", about } });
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

test("every moved sentence is found in an answer of subjects help", async ({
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

test("subjects lists under 4,000 characters, its description under 2,000", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const { tools } = await client.listTools();
  const subjects = tools.find((tool) => tool.name === "subjects");

  expect(JSON.stringify(subjects).length).toBeLessThan(4000);
  expect(subjects?.description?.length ?? 0).toBeGreaterThan(0);
  expect(subjects?.description?.length ?? 0).toBeLessThan(2000);
});

test("every action and field with help answers, and the index names them", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const listed = await client.callTool({ name: "subjects", arguments: { action: "help" } });
  const [first] = listed.content ?? [];
  const text = first?.type === "text" ? first.text : "";

  for (const [about] of MOVED) {
    expect(text, about).toContain(about);
  }
});
