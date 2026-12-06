import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #286 through the MCP door: a loan's amortization schedule splits the line that pays its
// instalment. Each test has a user of its own, a current account, and a loan created through
// `accounts` `create`; the instalment's line comes from a statement of March 2026 imported as the
// import job runs it, never written in the database by hand. `accounts` `schedule` gives the bank's
// table; the line paying an instalment is then split, its interest and insurance its expense, its
// capital the debt going down, set aside. The official MCP client over the real OAuth flow, against
// the built app and a real Postgres. Every amount, label and name is invented.
//
// The MCP door reads today from the server's clock: every instalment of the tables is past by then.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

const BANK = "Riverside Bank";
const LOAN = "Home loan";
const LOAN_NAMED = `${LOAN} (${BANK})`;
const CURRENT = "Everyday account";
const LABEL = "ECH PRET 0001234";

const HEADER = "date;instalment;interest;insurance;capital;capital left";
const FEBRUARY = "2026-02-10;640.00;208.00;25.00;407.00;119593.00";

/** The issue's table: what was borrowed is the first row's capital and capital left, 120,000.00. */
const SCHEDULE = [HEADER, FEBRUARY, "2026-03-10;640.00;207.00;25.00;408.00;119185.00"].join("\n");

/** The same table, its instalment of 2026-03-10 now 643.00: 210.00 of interest, the bank's new rate. */
const CHANGED = [HEADER, FEBRUARY, "2026-03-10;643.00;210.00;25.00;408.00;119185.00"].join("\n");

/** What `lines` `show` says of the line once it pays the instalment of 2026-03-10. */
const PAYS_MARCH = `Pays the instalment of ${LOAN_NAMED} due 2026-03-10: interest 207.00 EUR, insurance 25.00 EUR (its expense), capital 408.00 EUR (the debt going down, set aside).`;

/** The instalment's line, the bank's own: 640.00 out on 2026-03-10. */
const INSTALMENT = { bookedOn: "2026-03-10", amountMinor: -64_000, label: LABEL };

type Arguments = {
  readonly [key: string]:
    | string
    | boolean
    | ReadonlyArray<string>
    | ReadonlyArray<{ readonly category: string; readonly amount: string }>;
};

/** The text of a tool's answer, and whether it is an error. */
async function callTool(client: Client, name: string, args: Arguments) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

/**
 * A user of the test's own, with an empty current account, connected through the official MCP
 * client allowed to write.
 */
async function connected(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
  clientId: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const currentId = await imports.createAccount(owner, CURRENT);

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId,
  });

  return { client, owner, currentId };
}

/** A loan kept by its balance, opened on 2026-01-10 owing `borrowed`, made with `accounts` `create`. */
async function createLoan(client: Client, name: string, borrowed: string) {
  const created = await callTool(client, "accounts", {
    action: "create",
    name,
    kind: "loan",
    institution: BANK,
    mode: "balance",
    opening_balance: `-${borrowed}`,
    opened_on: "2026-01-10",
  });

  expect(created.isError, created.text).toBe(false);
}

/** Sets a loan's schedule through `accounts` `schedule`; its answer. */
async function setSchedule(client: Client, name: string, schedule: string) {
  const set = await callTool(client, "accounts", { action: "schedule", name, schedule });

  expect(set.isError, set.text).toBe(false);

  return set.text;
}

/** Imports March 2026's statement of the current account, with these lines, as the job runs it. */
async function importMarch(
  owner: string,
  currentId: string,
  lines: ReadonlyArray<Omit<StatementLine, "reference">>,
  batch = 0,
) {
  const statement: Statement = {
    ...exampleStatement,
    from: "2026-03-01",
    to: "2026-03-31",
    lines: lines.map((line, index) => ({ ...line, reference: `LOAN2026${batch}${index + 1}` })),
  };

  const done = await imports.importFile(
    owner,
    currentId,
    statementFile("ofx", statement, `march-2026-${batch}.ofx`),
  );

  expect(done.status).toBe("done");
}

/** The handle of the one line whose label holds `text`, as `lines` `search` gives it. */
async function handleOf(client: Client, text: string) {
  const found = await callTool(client, "lines", { action: "search", text });
  const handles = [...found.text.matchAll(/; line: (\S+)$/gm)].map(([, id]) => id ?? "");

  expect(handles, found.text).toHaveLength(1);

  return handles[0] ?? "";
}

/** The line's category, as `lines` `show` writes it. */
const categoryOf = (shown: string) => /^Category: (.+)$/m.exec(shown)?.[1];

/**
 * A user of the test's own whose home loan has the issue's table, set before March's statement is
 * imported: the instalment's line, found and split by the import. Its handle.
 */
async function matchedInstalment(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
  clientId: string,
) {
  const session = await connected(page, app, user, local, clientId);

  await createLoan(session.client, LOAN, "120000.00");
  await setSchedule(session.client, LOAN, SCHEDULE);
  await importMarch(session.owner, session.currentId, [INSTALMENT]);

  const lineId = await handleOf(session.client, LABEL);
  const line = await callTool(session.client, "lines", { action: "show", line: lineId });

  expect(line.text).toContain(PAYS_MARCH);

  return { ...session, lineId };
}

/** What `accounts` `schedule` names of a line it freed. */
const freedLine = (lineId: string) => `- 2026-03-10: -640.00 EUR, "${LABEL}"; line: ${lineId}`;

test("the issue's invented loan: its schedule, then March's statement imported, makes the instalment 232.00 EUR spent and 408.00 EUR set aside, 119,185.00 EUR left", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client, owner, currentId } = await connected(page, app, user, "leocadie", mcpClientId);

  await createLoan(client, LOAN, "120000.00");

  const set = await setSchedule(client, LOAN, SCHEDULE);

  expect(set).toContain(`The schedule of ${LOAN_NAMED} is set: 2 instalment(s) read and checked`);
  expect(set).toContain(
    `Schedule of ${LOAN_NAMED}: 2 instalment(s), due from 2026-02-10 to 2026-03-10; borrowed 120,000.00 EUR.`,
  );
  // No statement yet: no line pays an instalment.
  expect(set).toContain(
    "Lines found paying an instalment, each split (its interest and insurance an expense, its capital set aside): 0.",
  );

  await importMarch(owner, currentId, [INSTALMENT]);

  const lineId = await handleOf(client, LABEL);
  const line = await callTool(client, "lines", { action: "show", line: lineId });

  expect(line.isError, line.text).toBe(false);
  expect(line.text).toContain(PAYS_MARCH);

  const summary = await callTool(client, "month", { action: "summary", month: "2026-03" });

  expect(summary.isError, summary.text).toBe(false);
  expect(summary.text).toContain("Spent 232.00 EUR;");
  expect(summary.text).toContain("Set aside 408.00 EUR (net");
  expect(summary.text).toContain("of which capital repaid on loans: 408.00 EUR)");

  // Today, past the last instalment, the loan owes what the table leaves after 2026-03-10.
  const shown = await callTool(client, "accounts", { action: "show", name: LOAN });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toMatch(/Balance at the end of \d{4}-\d{2}-\d{2}: -119,185\.00 EUR;/);
  expect(shown.text).toMatch(/Capital left at the end of \d{4}-\d{2}-\d{2}: 119,185\.00 EUR\./);

  // `show` gives no balance of a past day: the instalments give the capital left after each, here
  // on 2026-03-10, with the line that paid it.
  const march = await callTool(client, "accounts", {
    action: "show",
    name: LOAN,
    instalments_from: "2026-03-10",
  });

  expect(march.isError, march.text).toBe(false);
  expect(march.text).toContain(
    `- 2026-03-10: 640.00 EUR, interest 207.00 EUR, insurance 25.00 EUR, capital 408.00 EUR, capital left 119,185.00 EUR; paid by the line of 2026-03-10 on ${CURRENT}, "${LABEL}"; line: ${lineId}`,
  );
  expect(march.text).toContain("That is the schedule's last instalment.");
  expect(march.text).toContain("1 earlier instalment(s), read from the first with:");

  const every = await callTool(client, "accounts", {
    action: "show",
    name: LOAN,
    instalments_from: "2026-01-01",
  });

  expect(every.text).toContain(
    "- 2026-02-10: 640.00 EUR, interest 208.00 EUR, insurance 25.00 EUR, capital 407.00 EUR, capital left 119,593.00 EUR; no line found",
  );
  expect(every.text).toContain("oldest first, 2 of 2");
});

test("F1: the instalment's line split by the user into 300.00 and 340.00 pays the instalment no more, and the month sets nothing aside for it", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client, lineId } = await matchedInstalment(page, app, user, "eulalie", mcpClientId);

  const split = await callTool(client, "lines", {
    action: "split",
    line: lineId,
    shares: [
      { category: "Housing", amount: "300.00" },
      { category: "Groceries", amount: "340.00" },
    ],
  });

  expect(split.isError, split.text).toBe(false);
  expect(split.text).toContain("across 2 categories, together the whole line");

  const line = await callTool(client, "lines", { action: "show", line: lineId });

  expect(line.text).not.toContain("Pays the instalment");

  const summary = await callTool(client, "month", { action: "summary", month: "2026-03" });

  expect(summary.text).toContain("Spent 640.00 EUR;");
  expect(summary.text).not.toContain("capital repaid on loans");

  const march = await callTool(client, "accounts", {
    action: "show",
    name: LOAN,
    instalments_from: "2026-03-10",
  });

  expect(march.text).toContain("capital left 119,185.00 EUR; no line found");
});

test("F2: the matched line put in Housing by hand keeps its instalment and Housing when the same table is set again, and a new amount that day frees it, named", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client, lineId } = await matchedInstalment(page, app, user, "hippolyte", mcpClientId);

  const classified = await callTool(client, "lines", {
    action: "classify",
    line: lineId,
    kind: "expense",
    category: "Housing",
  });

  expect(classified.isError, classified.text).toBe(false);

  const again = await setSchedule(client, LOAN, SCHEDULE);

  expect(again).not.toContain("Freed");

  const kept = await callTool(client, "lines", { action: "show", line: lineId });

  expect(kept.text).toContain(PAYS_MARCH);
  expect(categoryOf(kept.text)).toBe("Housing (expense)");

  const changed = await setSchedule(client, LOAN, CHANGED);

  expect(changed).toContain(
    "Freed, each a whole expense again (no instalment of this schedule has its day and amount):",
  );
  expect(changed).toContain(freedLine(lineId));

  const freed = await callTool(client, "lines", { action: "show", line: lineId });

  expect(freed.text).not.toContain("Pays the instalment");
  expect(categoryOf(freed.text)).toBe("Housing (expense)");
});

test("F3: the matched line's category does not move when the accounts' settings are edited", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client, lineId } = await matchedInstalment(page, app, user, "sidonie", mcpClientId);
  const before = await callTool(client, "lines", { action: "show", line: lineId });
  const category = categoryOf(before.text);

  expect(category, before.text).toBeDefined();

  // An edit of any account runs the defaults again over every expense still classified by default.
  const renamed = await callTool(client, "accounts", {
    action: "edit",
    name: CURRENT,
    new_name: "Daily account",
  });

  expect(renamed.isError, renamed.text).toBe(false);

  const afterRename = await callTool(client, "lines", { action: "show", line: lineId });

  expect(categoryOf(afterRename.text)).toBe(category);
  expect(afterRename.text).toContain(PAYS_MARCH);

  // A benefit card kept by its balance, whose issuer the line's label names, sends such a line to
  // its category once it has one: never a line paying an instalment.
  const card = await callTool(client, "accounts", {
    action: "create",
    name: "Lunch card",
    kind: "benefit",
    institution: "Pret",
    mode: "balance",
  });

  expect(card.isError, card.text).toBe(false);

  const sent = await callTool(client, "accounts", {
    action: "edit",
    name: "Lunch card",
    category: "Groceries",
  });

  expect(sent.isError, sent.text).toBe(false);

  const afterCard = await callTool(client, "lines", { action: "show", line: lineId });

  expect(categoryOf(afterCard.text)).toBe(category);
  expect(afterCard.text).toContain(PAYS_MARCH);
});

test("F10: the matched line's expense attached to a subject keeps it once a new amount that day frees the line", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client, lineId } = await matchedInstalment(page, app, user, "theophile", mcpClientId);

  const subject = await callTool(client, "subjects", { action: "create", name: "Studio flat" });

  expect(subject.isError, subject.text).toBe(false);

  const attached = await callTool(client, "subjects", {
    action: "attach",
    subject: "Studio flat",
    lines: [lineId],
  });

  expect(attached.isError, attached.text).toBe(false);

  const matched = await callTool(client, "lines", { action: "show", line: lineId });

  expect(matched.text).toContain(PAYS_MARCH);
  expect(matched.text).toContain("Subjects: Studio flat.");

  const changed = await setSchedule(client, LOAN, CHANGED);

  expect(changed).toContain(freedLine(lineId));

  const freed = await callTool(client, "lines", { action: "show", line: lineId });

  expect(freed.text).not.toContain("Pays the instalment");
  expect(freed.text).toContain("Subjects: Studio flat.");
});

test("a malformed table is refused, naming its row, and nothing is kept", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client, owner, currentId } = await connected(page, app, user, "anatole", mcpClientId);

  await createLoan(client, LOAN, "120000.00");
  await importMarch(owner, currentId, [INSTALMENT]);

  const lineId = await handleOf(client, LABEL);

  // The second row's capital left should be 119,185.00: the first row's less its 408.00.
  const malformed = SCHEDULE.replace("408.00;119185.00", "408.00;119000.00");

  const refused = await callTool(client, "accounts", {
    action: "schedule",
    name: LOAN,
    schedule: malformed,
  });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain(
    "Row 2 (row 1 is the first line after the header): its capital left is not the row before's less this row's capital.",
  );
  expect(refused.text).toContain('A valid call: accounts {"action":"schedule","name":"Home loan"');
  expect(refused.text.length).toBeLessThan(2000);

  // Nothing was kept: the loan has no schedule, and the line is still its whole expense.
  const shown = await callTool(client, "accounts", { action: "show", name: LOAN });

  expect(shown.text).toContain("No amortization schedule.");

  const line = await callTool(client, "lines", { action: "show", line: lineId });

  expect(line.text).not.toContain("Pays the instalment");
});

const ROUNDED_LOAN = "Rounded loan";

/** A zero-rate loan, 91.20 on the 5th: the last row writes off 0.39 that rounding left (#398). */
const ROUNDED_HEADER = "date;capital;interest;insurance;instalment;capital left";
const ROUNDED_FIRST = "05/02/2026;91,05;0,00;0,15;91,20;91,47";
const ROUNDED_LAST = "05/03/2026;91,08;0,00;0,12;91,20;0,00";

test("a bank's table whose last row writes off a 0.39 EUR rounding gap is kept, and the answer names the gap, the day, and nothing left owed", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client } = await connected(page, app, user, "arsene", mcpClientId);

  await createLoan(client, ROUNDED_LOAN, "182.52");

  const set = await setSchedule(
    client,
    ROUNDED_LOAN,
    [ROUNDED_HEADER, ROUNDED_FIRST, ROUNDED_LAST].join("\n"),
  );

  expect(set).toContain("The bank wrote off 0.39 EUR on 2026-03-05");
  expect(set).toContain("borrowed 182.52 EUR");

  const shown = await callTool(client, "accounts", { action: "show", name: ROUNDED_LOAN });

  expect(shown.text).toContain("The bank wrote off 0.39 EUR on 2026-03-05");
  expect(shown.text).toMatch(/Capital left at the end of \d{4}-\d{2}-\d{2}: 0\.00 EUR\./);
  expect(shown.text).toContain("No instalment is left: the loan is repaid.");
});

test("a gap on a row other than the last, or above 100 minor units on the last, is refused with its row", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client } = await connected(page, app, user, "bertille", mcpClientId);

  await createLoan(client, ROUNDED_LOAN, "182.52");

  // The same gap written on the first of three rows: it chains no more.
  const middle = await callTool(client, "accounts", {
    action: "schedule",
    name: ROUNDED_LOAN,
    schedule: [
      ROUNDED_HEADER,
      ROUNDED_FIRST,
      "05/03/2026;91,08;0,00;0,12;91,20;0,00",
      "05/04/2026;0,00;0,00;0,00;0,00;0,00",
    ].join("\n"),
  });

  expect(middle.isError).toBe(true);
  expect(middle.text).toContain(
    "Row 2 (row 1 is the first line after the header): its capital left",
  );

  // A last row that leaves 1.41 EUR written off, past the bound of 1.00 EUR.
  const above = await callTool(client, "accounts", {
    action: "schedule",
    name: ROUNDED_LOAN,
    schedule: [ROUNDED_HEADER, ROUNDED_FIRST, "05/03/2026;90,06;0,00;0,12;90,18;0,00"].join("\n"),
  });

  expect(above.isError).toBe(true);
  expect(above.text).toContain(
    "Row 2 (row 1 is the first line after the header): its capital left",
  );
  expect(above.text).toContain("1.00 EUR at most");

  const shown = await callTool(client, "accounts", { action: "show", name: ROUNDED_LOAN });

  expect(shown.text).toContain("No amortization schedule.");
});

const ZERO_LOAN = "Zero-rate loan";
const ZERO_LABEL = "ECH PRET 0009876";

/** A zero-rate loan of 24,000.00: each instalment is 200.00 of capital, no interest nor insurance. */
const ZERO_SCHEDULE = [
  HEADER,
  "2026-02-05;200.00;0.00;0.00;200.00;23800.00",
  "2026-03-05;200.00;0.00;0.00;200.00;23600.00",
].join("\n");

test("a zero-rate loan's instalment, all capital, is matched: nothing spent, 200.00 EUR set aside, its subject kept, and no line at 0.00 anywhere", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client, owner, currentId } = await connected(page, app, user, "clotilde", mcpClientId);

  await createLoan(client, ZERO_LOAN, "24000.00");
  await importMarch(owner, currentId, [
    { bookedOn: "2026-03-05", amountMinor: -20_000, label: ZERO_LABEL },
  ]);

  const lineId = await handleOf(client, ZERO_LABEL);

  // The line's expense has a subject before the table is set.
  const subject = await callTool(client, "subjects", { action: "create", name: "Studio flat" });

  expect(subject.isError, subject.text).toBe(false);

  const attached = await callTool(client, "subjects", {
    action: "attach",
    subject: "Studio flat",
    lines: [lineId],
  });

  expect(attached.isError, attached.text).toBe(false);

  const set = await setSchedule(client, ZERO_LOAN, ZERO_SCHEDULE);

  expect(set).toContain(
    "Lines found paying an instalment, each split (its interest and insurance an expense, its capital set aside): 1.",
  );

  const line = await callTool(client, "lines", { action: "show", line: lineId });

  expect(line.text).toContain(
    `Pays the instalment of ${ZERO_LOAN} (${BANK}) due 2026-03-05: interest 0.00 EUR, insurance 0.00 EUR (its expense), capital 200.00 EUR (the debt going down, set aside).`,
  );
  expect(line.text).toContain("Subjects: Studio flat.");

  const summary = await callTool(client, "month", { action: "summary", month: "2026-03" });

  expect(summary.isError, summary.text).toBe(false);
  expect(summary.text).toContain("Spent 0.00 EUR;");
  expect(summary.text).toContain("of which capital repaid on loans: 200.00 EUR)");
  expect(summary.text).toContain("No line of the month waits to be reviewed.");

  const byCategory = await callTool(client, "month", { action: "spending", month: "2026-03" });

  const byMerchant = await callTool(client, "month", {
    action: "spending",
    month: "2026-03",
    by: "merchant",
  });

  expect(byCategory.isError, byCategory.text).toBe(false);
  expect(byCategory.text).not.toContain(": spent 0.00 EUR");
  expect(byMerchant.isError, byMerchant.text).toBe(false);
  expect(byMerchant.text).not.toContain(": spent 0.00 EUR");

  const subscriptions = await callTool(client, "month", {
    action: "subscriptions",
    month: "2026-03",
  });

  expect(subscriptions.isError, subscriptions.text).toBe(false);
  expect(subscriptions.text).not.toContain(ZERO_LABEL);
  expect(subscriptions.text).not.toContain(ZERO_LOAN);

  const review = await callTool(client, "review", { action: "list" });

  expect(review.text).not.toContain(`line: ${lineId};`);

  const shown = await callTool(client, "subjects", {
    action: "show",
    subject: "Studio flat",
    period: "all",
  });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).not.toMatch(/ECH PRET 0009876[^\n]*0\.00 EUR/);
});

test("a share of 0.00 is refused to a split, and a line of no amount has no expense to link", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client, owner, currentId } = await connected(page, app, user, "eudoxie", mcpClientId);

  await importMarch(owner, currentId, [
    { bookedOn: "2026-03-12", amountMinor: -4500, label: "CB CORNER BISTRO 1203" },
    { bookedOn: "2026-03-14", amountMinor: 0, label: "FRAIS DOSSIER OFFERTS" },
  ]);

  const bistro = await handleOf(client, "CORNER BISTRO");
  const offered = await handleOf(client, "FRAIS DOSSIER");

  // Only a schedule's match writes a part of nothing: a split share of 0.00 is refused.
  const split = await callTool(client, "lines", {
    action: "split",
    line: bistro,
    shares: [
      { category: "Groceries", amount: "0.00" },
      { category: "Eating out", amount: "45.00" },
    ],
  });

  expect(split.isError, split.text).toBe(true);
  expect(split.text.length).toBeLessThan(2000);

  const whole = await callTool(client, "lines", { action: "show", line: bistro });

  expect(whole.text).not.toContain("Groceries");

  // A line of no amount, as the import kept it, has no expense: nothing to classify, nor to link.
  const nothing = await callTool(client, "lines", { action: "show", line: offered });

  expect(nothing.isError, nothing.text).toBe(false);
  expect(nothing.text).not.toContain("Category:");

  const linked = await callTool(client, "lines", { action: "link", line: offered, into: bistro });

  expect(linked.isError, linked.text).toBe(true);
  expect(linked.text).toContain("moves no money: it pays and refunds nothing.");
});

test("the matched line leaves the lines to review, and comes back to them once a new amount that day frees it", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client, lineId } = await matchedInstalment(page, app, user, "barnabe", mcpClientId);

  const matched = await callTool(client, "review", { action: "list" });

  expect(matched.isError, matched.text).toBe(false);
  expect(matched.text).not.toContain(`line: ${lineId};`);

  const changed = await setSchedule(client, LOAN, CHANGED);

  expect(changed).toContain(freedLine(lineId));

  const freed = await callTool(client, "review", { action: "list" });

  expect(freed.text).toContain(`line: ${lineId};`);
});

const MID_LOAN = "Mortgage taken in 2023";

/**
 * The invented table of #396: a home loan of 150,000.00 EUR taken in 2023, whose bank hands out in
 * 2026 the instalments still to come, from the 38th, on 2026-09-05: capital 301.44, 132,418.70 left.
 */
const MID_LOAN_ROWS = [
  "2026-09-05;720.00;376.56;42.00;301.44;132418.70",
  "2026-10-05;720.00;375.71;42.00;302.29;132116.41",
];

const NUMBERED = [
  `N°;${HEADER}`,
  ...MID_LOAN_ROWS.map((row, index) => `${38 + index};${row}`),
].join("\n");

/** What the schedule says of where it starts, as `schedule` and `show` write it. */
const CAPITAL_BEFORE = "capital left on 2026-08-05: 132,720.14 EUR";

/** A borrowed amount written as a figure: none is counted from a table that starts mid-loan. */
const BORROWED_FIGURE = /borrowed [\d,.]+ EUR/;

test('mcp test: the invented table above gives "capital left on 2026-08-05: 132,720.14 EUR" and no "borrowed" figure; with the borrowed amount entered, it shows 150,000.00 EUR', async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client } = await connected(page, app, user, "honorine", mcpClientId);

  await createLoan(client, MID_LOAN, "132720.14");

  const set = await setSchedule(client, MID_LOAN, NUMBERED);

  expect(set).toContain(CAPITAL_BEFORE);
  expect(set).not.toMatch(BORROWED_FIGURE);
  expect(set).toContain(
    "the lines paying instalments due before 2026-09-05 are not split, the table not covering them.",
  );

  const shown = await callTool(client, "accounts", { action: "show", name: MID_LOAN });

  expect(shown.text).toContain(CAPITAL_BEFORE);
  expect(shown.text).not.toMatch(BORROWED_FIGURE);

  const entered = await callTool(client, "accounts", {
    action: "edit",
    name: MID_LOAN,
    borrowed: "150000.00",
  });

  expect(entered.isError, entered.text).toBe(false);

  const known = await callTool(client, "accounts", { action: "show", name: MID_LOAN });

  expect(known.text).toContain(`${CAPITAL_BEFORE}; borrowed 150,000.00 EUR.`);

  // Checked positive: nothing borrowed is no loan's figure.
  const nothing = await callTool(client, "accounts", {
    action: "edit",
    name: MID_LOAN,
    borrowed: "0",
  });

  expect(nothing.isError, nothing.text).toBe(true);
  expect(nothing.text).toContain("What was borrowed is more than nothing.");
});

test("a table with no number column starts mid-loan on the user's word (mid_loan), and is the whole loan without it", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client } = await connected(page, app, user, "eudoxie", mcpClientId);
  const unnumbered = [HEADER, ...MID_LOAN_ROWS].join("\n");

  await createLoan(client, MID_LOAN, "132720.14");

  const whole = await setSchedule(client, MID_LOAN, unnumbered);

  expect(whole).toContain("borrowed 132,720.14 EUR.");
  expect(whole).not.toContain("capital left on 2026-08-05");

  const said = await callTool(client, "accounts", {
    action: "schedule",
    name: MID_LOAN,
    schedule: unnumbered,
    mid_loan: true,
  });

  expect(said.isError, said.text).toBe(false);
  expect(said.text).toContain(CAPITAL_BEFORE);
  expect(said.text).not.toMatch(BORROWED_FIGURE);
});

// Issue #460: a refund linked to a debit's expense is a part of the entry, but it does not change
// which line paid the instalment. The insurer pays back 12.40 of March's debit.
const DEBIT_LABEL = "PRLV NORTHBANK PRET";
const DEBIT = { bookedOn: "2026-03-10", amountMinor: -61_240, label: DEBIT_LABEL };
const REFUND = { bookedOn: "2026-03-20", amountMinor: 1240, label: "VIR EXAMPLE ASSURANCE" };

/** 612.40 on 2026-03-10: 202.40 of interest and insurance, 410.00 of capital. */
const REFUNDED_SCHEDULE = [HEADER, "2026-03-10;612.40;180.00;22.40;410.00;99590.00"].join("\n");

/** The same day and amount, its interest and insurance 10.00: less than the 12.40 paid back. */
const LOW_COST_SCHEDULE = [HEADER, "2026-03-10;612.40;10.00;0.00;602.40;99397.60"].join("\n");

/** Links the insurer's money into the debit as its refund, as the user does; the debit's handle. */
async function linkRefund(client: Client) {
  const refund = await handleOf(client, "EXAMPLE ASSURANCE");
  const debit = await handleOf(client, DEBIT_LABEL);
  const linked = await callTool(client, "lines", { action: "link", line: refund, into: debit });

  expect(linked.isError, linked.text).toBe(false);
  expect(linked.text).toContain("Linked as a refund.");

  return debit;
}

/** March's instalment, as the loan's schedule reads it. */
async function marchInstalment(client: Client) {
  const shown = await callTool(client, "accounts", {
    action: "show",
    name: LOAN,
    instalments_from: "2026-03-10",
  });

  expect(shown.isError, shown.text).toBe(false);

  return shown.text.split("\n").find((line) => line.startsWith("- 2026-03-10:"));
}

const paidByDebit = (lineId: string) =>
  `- 2026-03-10: 612.40 EUR, interest 180.00 EUR, insurance 22.40 EUR, capital 410.00 EUR, capital left 99,590.00 EUR; paid by the line of 2026-03-10 on ${CURRENT}, "${DEBIT_LABEL}"; line: ${lineId}`;

test("the invented debit with its refund linked, then the loan's schedule read: the March instalment is paid by it", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, currentId } = await connected(
    page,
    app,
    user,
    "loan-refunded-linked",
    mcpClientId,
  );

  await createLoan(client, LOAN, "100000.00");
  await importMarch(owner, currentId, [DEBIT, REFUND]);

  const debit = await linkRefund(client);

  await setSchedule(client, LOAN, REFUNDED_SCHEDULE);

  expect(await marchInstalment(client)).toBe(paidByDebit(debit));

  // 202.40 of interest and insurance, less the 12.40 paid back.
  const summary = await callTool(client, "month", { action: "summary", month: "2026-03" });

  expect(summary.text).toContain("Spent 190.00 EUR;");
  expect(summary.text).toContain("of which capital repaid on loans: 410.00 EUR)");
});

test("the refund linked after the debit's import: the next match pays the instalment", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, currentId } = await connected(
    page,
    app,
    user,
    "loan-refunded-next-match",
    mcpClientId,
  );

  await createLoan(client, LOAN, "100000.00");
  await setSchedule(client, LOAN, REFUNDED_SCHEDULE);
  await importMarch(owner, currentId, [DEBIT, REFUND]);

  const debit = await linkRefund(client);

  // The user's link frees the line first; the next import matches it again.
  expect(await marchInstalment(client)).toContain("; no line found");

  await importMarch(
    owner,
    currentId,
    [{ bookedOn: "2026-03-05", amountMinor: -420, label: "CB CORNER BAKERY" }],
    1,
  );

  expect(await marchInstalment(client)).toBe(paidByDebit(debit));
});

test("a refund above the instalment's interest and insurance leaves the debit whole: it pays nothing, and the expense never costs less than nothing", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, currentId } = await connected(
    page,
    app,
    user,
    "loan-refunded-above-cost",
    mcpClientId,
  );

  await createLoan(client, LOAN, "100000.00");
  await importMarch(owner, currentId, [DEBIT, REFUND]);

  const debit = await linkRefund(client);

  await setSchedule(client, LOAN, LOW_COST_SCHEDULE);

  expect(await marchInstalment(client)).toContain("; no line found");

  const summary = await callTool(client, "month", { action: "summary", month: "2026-03" });

  expect(summary.text).toContain("Spent 600.00 EUR;");

  // A line already paying is freed by a table of the same day and amount that costs less.
  await setSchedule(client, LOAN, REFUNDED_SCHEDULE);

  expect(await marchInstalment(client)).toBe(paidByDebit(debit));

  const set = await setSchedule(client, LOAN, LOW_COST_SCHEDULE);

  expect(set).toContain(`- 2026-03-10: -612.40 EUR, "${DEBIT_LABEL}"; line: ${debit}`);
  expect(await marchInstalment(client)).toContain("; no line found");
});
