import type { Page } from "@playwright/test";
import { account } from "@gousset/db/schema/ledger";
import { exampleStatement, writeStatement } from "@gousset/fixture";
import type { StatementLine } from "@gousset/fixture";
import type { Schema } from "effect";

import { addUser, connectMcp, expect, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #269 through the MCP door: a purchase paid in monthly instalments to a shop that also
// bills a monthly membership, both under one cleaned label. `merchants` `edit` with `paid_on` and
// `instalments` marks that one series a plan; `month` `subscriptions` then lists it apart, ended
// and never stopped, and keeps the membership a subscription; `clear_instalments` takes it back.
// The official MCP client over the real OAuth flow, against the built app, its import job and a
// real Postgres. Every merchant, amount and label is invented.
//
// The MCP door reads today from the server's clock (a client sends no cookie): the statement is
// written in the months before the current one, so that it reads the same whenever it runs.

const ACCOUNT_NAME = "Everyday account";

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = { readonly [key: string]: Schema.Json };

/** The month `offset` months from the current one, `YYYY-MM`, as the server's clock reads it. */
function monthFromNow(offset: number): string {
  const now = new Date();

  return new Date(Date.UTC(now.getFullYear(), now.getMonth() + offset, 1))
    .toISOString()
    .slice(0, 7);
}

const line = (month: string, day: string, amountMinor: number, label: string) => ({
  bookedOn: `${month}-${day}`,
  amountMinor,
  label,
  reference: `${label.replaceAll(" ", "").slice(-8)}${month.replace("-", "")}${day}`,
});

const LAST_MONTH = monthFromNow(-1);

/** The four instalments, paid on the 5th from five months ago; their last two months ago. */
const FIRST_INSTALMENT = monthFromNow(-5);
const SECOND_INSTALMENT = monthFromNow(-4);
const LAST_INSTALMENT = monthFromNow(-2);

/**
 * One label for both series, as a bank writes a shop's direct debits: a purchase in four
 * instalments of 49.72, and a membership of 6.99 on the 12th of every month.
 */
const LINES: ReadonlyArray<StatementLine> = [
  ...[-5, -4, -3, -2].map((offset) => line(monthFromNow(offset), "05", -4972, "PRLV SEPA BIGSHOP")),
  ...[-5, -4, -3, -2, -1].map((offset) =>
    line(monthFromNow(offset), "12", -699, "PRLV SEPA BIGSHOP"),
  ),
];

const MEMBERSHIP = `- Bigshop: monthly, usually 6.99 EUR; last paid ${LAST_MONTH}-12, 6.99 EUR; next expected ${monthFromNow(0)}-12.`;

test("marking the instalment series leaves the membership in subscriptions", async ({
  app,
  user,
  page,
  mcpClientId,
}, testInfo) => {
  test.setTimeout(120_000);

  const person = await addUser(app.baseURL, user, {
    name: "Iris Example",
    email: `iris.instalments.worker${app.slot}.${testInfo.repeatEachIndex}@example.com`,
    password: `e2e-iris-password-${app.slot}`,
  });

  const data = openUserData(app.database);

  try {
    const owner = await data.ownerOf(person.email);

    await data.asUser(owner, (transaction) =>
      transaction.insert(account).values({
        userId: owner,
        name: ACCOUNT_NAME,
        kind: "current",
        currency: "EUR",
        iban: exampleStatement.account.iban,
      }),
    );
  } finally {
    await data.close();
  }

  await page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const call = async (name: string, args: Arguments) => {
    const result = await session.client.callTool({ name, arguments: args });
    const [answer] = result.content ?? [];

    return { text: answer?.type === "text" ? answer.text : "", isError: result.isError === true };
  };

  const file = writeStatement("camt053", {
    ...exampleStatement,
    from: `${monthFromNow(-5)}-01`,
    to: `${LAST_MONTH}-28`,
    lines: LINES,
  });

  const uploaded = await call("imports", {
    action: "upload",
    file_name: file.fileName,
    content: file.contents,
  });

  expect(uploaded.isError, uploaded.text).toBe(false);
  expect(uploaded.text).toContain(`${LINES.length} lines read: ${LINES.length} added`);

  const subscriptions = () => call("month", { action: "subscriptions", month: LAST_MONTH });

  // Unmarked, the purchase is a second subscription of the shop's, which stopped last month.
  const before = await subscriptions();

  expect(before.isError, before.text).toBe(false);
  expect(before.text).toContain(MEMBERSHIP);
  expect(before.text).toContain(
    `- Bigshop: monthly, expected ${LAST_MONTH}-05, did not come; last paid ${LAST_INSTALMENT}-05, 49.72 EUR.`,
  );

  const marked = await call("merchants", {
    action: "edit",
    merchant: "Bigshop",
    paid_on: `${SECOND_INSTALMENT}-05`,
    instalments: 4,
  });

  expect(marked.isError, marked.text).toBe(false);
  expect(marked.text).toContain(
    `Bigshop's series first paid on ${FIRST_INSTALMENT}-05 is a purchase paid in 4 monthly instalments`,
  );

  // Marked, it ended with its last instalment and is never stopped. The membership stays.
  const after = await subscriptions();

  expect(after.isError, after.text).toBe(false);
  expect(after.text).toContain(MEMBERSHIP);
  expect(after.text).not.toContain("did not come");

  // The month of its last instalment lists it apart, ended.
  const ended = await call("month", { action: "subscriptions", month: LAST_INSTALMENT });

  expect(ended.isError, ended.text).toBe(false);
  expect(ended.text).toContain(
    `- Bigshop: 49.72 EUR a month, 4 of 4 paid, 198.88 EUR so far; first paid ${FIRST_INSTALMENT}-05, last paid ${LAST_INSTALMENT}-05; ended with its last instalment.`,
  );
  expect(ended.text).not.toContain("usually 49.72 EUR");

  // A day the shop was paid on by no series is refused, with the newest payment of each.
  const elsewhere = await call("merchants", {
    action: "edit",
    merchant: "Bigshop",
    paid_on: `${LAST_MONTH}-20`,
    clear_instalments: true,
  });

  expect(elsewhere.isError).toBe(true);
  expect(elsewhere.text).toContain(`the newest of each: ${LAST_INSTALMENT}-05.`);

  const cleared = await call("merchants", {
    action: "edit",
    merchant: "Bigshop",
    paid_on: `${LAST_INSTALMENT}-05`,
    clear_instalments: true,
  });

  expect(cleared.isError, cleared.text).toBe(false);
  expect((await subscriptions()).text).toContain("did not come");

  // Said to be no plan, it stays the subscription it is read as.
  const none = await call("merchants", {
    action: "edit",
    merchant: "Bigshop",
    paid_on: `${LAST_INSTALMENT}-05`,
    instalments: false,
  });

  expect(none.isError, none.text).toBe(false);
  expect(none.text).toContain(
    `Bigshop's series first paid on ${FIRST_INSTALMENT}-05 is no instalment plan`,
  );
  expect((await subscriptions()).text).toContain("did not come");
});
