import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";

import type { TestUser } from "../src/auth";
import { fixDay } from "../src/clock";
import { importsOn, statementFile } from "../src/imports";
import { block, closeBlock, openBlock } from "../src/review";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #281 (the planned payments in the monthly review) and #283's `planned` `month`. The
// invented March of #277: the salary still to come (about 2,150.00, on the last business day,
// 2026-03-31), the car insurance paid 652.10 of 640.00 planned (+12.10), the phone late (expected
// 2026-03-01, no line). Each test has a user of its own and a current account; the lines come
// from a statement imported as the import job runs it, the planned payments are declared through
// `planned` `create`, with the official MCP client over the real OAuth flow, against the built app
// and a real Postgres. Every amount, label and name is invented.
//
// The browser reads the review on 2026-03-20 (`fixDay`). The MCP door reads today from the
// server's clock (a client sends no cookie): March 2026 is read as of the run, every window passed;
// what is still to come is read in the run's own month.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

const CURRENT = "Everyday account";
const PHONE = "Phone - Mobileco";
const INSURANCE = "Car insurance";
const SALARY = "Salary - Example Corp";

/** The car insurance, 652.10 out the day its yearly occurrence is due, moved off a Sunday. */
const INSURANCE_LINE = {
  bookedOn: "2026-03-16",
  amountMinor: -65_210,
  label: "PRLV CAR INSURANCE EXAMPLE 2026",
};

/** A line no planned payment expects. */
const BAKERY_LINE = { bookedOn: "2026-03-05", amountMinor: -420, label: "CB CORNER BAKERY" };

type Arguments = { readonly [key: string]: string };

/** The text of a tool's answer, and whether it is an error. */
async function callTool(client: Client, name: string, args: Arguments) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

/**
 * A user of the test's own, an empty current account, and their MCP client, allowed to write;
 * the browser's day fixed first when `day` is given.
 */
async function connected(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
  clientId: string,
  day?: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const currentId = await imports.createAccount(owner, CURRENT);

  await page.context().addCookies([...person.cookies]);

  if (day !== undefined) {
    await fixDay(page, day);
  }

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId,
  });

  return { client, owner, currentId };
}

/** Imports a statement of March 2026 of the current account, with these lines, as the job does. */
async function importMarch(
  owner: string,
  currentId: string,
  lines: ReadonlyArray<Omit<StatementLine, "reference">>,
) {
  const statement: Statement = {
    ...exampleStatement,
    from: "2026-03-01",
    to: "2026-03-20",
    lines: lines.map((line, index) => ({ ...line, reference: `REVIEW20260${index + 1}` })),
  };

  const done = await imports.importFile(
    owner,
    currentId,
    statementFile("ofx", statement, "march-2026.ofx"),
  );

  expect(done.status).toBe("done");
}

/** Creates a planned payment through MCP. */
async function declare(client: Client, args: Arguments) {
  const created = await callTool(client, "planned", {
    action: "create",
    account: CURRENT,
    ...args,
  });

  expect(created.isError, created.text).toBe(false);
}

/** The three invented payments of #277 that March reads. */
async function declareMarch(client: Client) {
  await declare(client, {
    name: SALARY,
    kind: "income",
    amount: "2150.00",
    approx: "5%",
    rhythm: "monthly",
    day_rule: "last_business_day",
    starts_on: "2026-01-30",
  });

  await declare(client, {
    name: PHONE,
    kind: "expense",
    amount: "9.99",
    rhythm: "monthly",
    starts_on: "2026-01-01",
    label: "MOBILECO",
  });

  await declare(client, {
    name: INSURANCE,
    kind: "expense",
    amount: "640.00",
    approx: "5%",
    rhythm: "yearly",
    starts_on: "2026-03-15",
    shift: "after",
    label: "CAR INSURANCE",
  });
}

test("E2E: on 2026-03-20 the review of March says the salary is still to come and the current account's end of month adds it; the calendar on Planned says the phone late and the insurance changed", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, currentId } = await connected(
    page,
    app,
    user,
    "planned-review-march",
    mcpClientId,
    "2026-03-20",
  );

  await declareMarch(client);
  await importMarch(owner, currentId, [INSURANCE_LINE, BAKERY_LINE]);
  await page.goto("/?month=2026-03");

  // Still to come (#508): the salary, about 2,150.00, received; the current account, at -656.30
  // today (the insurance and the bakery), expects 1,493.70 at the month's end.
  const toCome = block(page, "Still to come");

  await expect(
    toCome.locator('[data-slot="to-come-row"]').filter({ hasText: SALARY }),
  ).toContainText("+€2,150.00");
  await expect(toCome).toContainText("received · planned");
  await expect(toCome.locator('[data-slot="to-come-sum"][data-role="income"]')).toContainText(
    "€2,150.00",
  );
  await expect(toCome).toContainText(`${CURRENT} on Mar 31: ≈ €1,493.70`);
  // What was paid folds under it: the insurance.
  await expect(toCome.getByRole("button", { name: /^Paid this month/ })).toContainText(INSURANCE);

  // The phone late is a row of its own, in no sum; the insurance, paid, says its other amount
  // (#515).
  await expect(
    toCome.locator('[data-slot="to-come-row"]').filter({ hasText: PHONE }),
  ).toContainText("Late, not counted");
  await expect(toCome.getByRole("listitem").filter({ hasText: INSURANCE })).toContainText(
    "+€12.10 on €640.00 planned",
  );

  // The calendar places them beside the subscriptions, on the planned payments' page, each with
  // its state.
  await page.goto("/planned");

  const calendar = await openBlock(page, "Recurring payments");

  await expect(
    calendar
      .locator('[data-slot="recurring-item"][data-kind="planned"]')
      .filter({ hasText: SALARY }),
  ).toContainText("+€2,150.00");

  await expect(
    calendar.locator('[data-slot="recurring-item"][data-kind="late"]').filter({ hasText: PHONE }),
  ).toBeVisible();

  await expect(
    calendar
      .locator('[data-slot="recurring-item"][data-kind="changed"]')
      .filter({ hasText: INSURANCE }),
  ).toContainText("Planned €640.00");
  await closeBlock(page);
});

test("E2E: through MCP, the four payments of #277 created, March's occurrences read with their states", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, currentId } = await connected(
    page,
    app,
    user,
    "planned-review-mcp",
    mcpClientId,
  );

  await declareMarch(client);

  await declare(client, {
    name: "Home loan",
    kind: "expense",
    amount: "612.40",
    rhythm: "monthly",
    starts_on: "2026-01-10",
    ends_on: "2045-06-10",
  });

  await importMarch(owner, currentId, [INSURANCE_LINE, BAKERY_LINE]);

  const march = await callTool(client, "planned", { action: "month", month: "2026-03" });

  expect(march.isError, march.text).toBe(false);
  expect(march.text).toContain("Planned payments of 2026-03");

  expect(march.text).toContain(
    `- 2026-03-01: ${PHONE}, expense from ${CURRENT}, 9.99 EUR: late (its window passed with no line)`,
  );

  expect(march.text).toContain(
    `- 2026-03-16 (its own day 2026-03-15): ${INSURANCE}, expense from ${CURRENT}, 640.00 EUR: paid, amount changed by +12.10 EUR, by 652.10 EUR on 2026-03-16, "${INSURANCE_LINE.label}"`,
  );

  expect(march.text).toContain(
    `- 2026-03-10: Home loan, expense from ${CURRENT}, 612.40 EUR: late`,
  );

  // Read after March, the salary's window has passed with no line: late too.
  expect(march.text).toContain(
    `- 2026-03-31: ${SALARY}, income into ${CURRENT}, 2,150.00 EUR: late`,
  );

  // The summary flags the phone and the insurance.
  const summary = await callTool(client, "month", { action: "summary", month: "2026-03" });

  expect(summary.text).toContain(
    `- ${PHONE} is late: 9.99 EUR due 2026-03-01 on ${CURRENT}, no line paid it.`,
  );

  expect(summary.text).toContain(
    `- ${INSURANCE} was paid 652.10 EUR on 2026-03-16, planned 640.00 EUR (+12.10 EUR).`,
  );
});

test("E2E: through MCP, the summary of the current month says the salary is still to come and the current account's end of month", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client } = await connected(page, app, user, "planned-review-now", mcpClientId);
  // The server's month, in the run's time zone as the server reads it.
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

  // On the month's last day, its window never passed in the month read: still to come.
  await declare(client, {
    name: SALARY,
    kind: "income",
    amount: "2150.00",
    rhythm: "monthly",
    day_rule: "last_day",
    starts_on: `${month}-01`,
  });

  const summary = await callTool(client, "month", { action: "summary" });

  // The month's last day, as the summary names it (#508).
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();

  expect(summary.isError, summary.text).toBe(false);
  expect(summary.text).toContain(`Still to come until ${month}-${String(last)}`);
  expect(summary.text).toContain(
    "to spend 0.00 EUR, to set aside 0.00 EUR, to receive 2,150.00 EUR.",
  );
  // The Overview's fifth figure, in its words (#508): nothing left yet, the salary to come.
  expect(summary.text).toContain(
    "After what is planned: about 2,150.00 EUR left, once 2,150.00 EUR received.",
  );
  expect(summary.text).toContain(
    `- ${CURRENT}: 0.00 EUR today, 2,150.00 EUR expected at the month's end`,
  );

  const planned = await callTool(client, "planned", { action: "month" });

  expect(planned.text).toContain(`${SALARY}, income into ${CURRENT}, 2,150.00 EUR: to come`);
});
