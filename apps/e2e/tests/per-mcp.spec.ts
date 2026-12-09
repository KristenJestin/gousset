import type { Page } from "@playwright/test";
import { account, statementLine } from "@gousset/db/schema/ledger";
import { eq } from "drizzle-orm";

import type { WorkerEnvironment } from "../src/app-server";
import type { TestUser } from "../src/auth";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #530, "How to verify", through the MCP door: a retirement savings plan (PER), locked until
// the retirement day, and the deposits its employer pays, counted apart from the user's own. Called
// by the official MCP client over the real OAuth flow, against the built app and a real Postgres.
// The MCP door reads today from the server's clock, so every day here is the run's today. Each test
// has a user of its own, whose first name no other test gives. Every name and amount is invented
// (the issue's Example Corp and Northbank Retirement).

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** Today on this machine, which the app shares: the day the door reads its figures on. */
function today(): string {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, "0");

  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, "0")}`;
}

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = { readonly [key: string]: string };

type Answer = { readonly text: string; readonly isError: boolean };

/** A user of the test's own with a PER at Northbank Retirement, and their MCP client. */
async function saver(
  setup: {
    readonly app: WorkerEnvironment;
    readonly user: TestUser;
    readonly page: Page;
    readonly mcpClientId: string;
  },
  local: string,
) {
  const person = await addUser(setup.app.baseURL, setup.user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  await setup.page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: setup.app.baseURL,
    page: setup.page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: setup.mcpClientId,
  });

  const call = async (
    tool: "accounts" | "investments" | "month",
    args: Arguments,
  ): Promise<Answer> => {
    const result = await session.client.callTool({ name: tool, arguments: args });
    const [answer] = result.content ?? [];

    return { text: answer?.type === "text" ? answer.text : "", isError: result.isError === true };
  };

  const created = await call("accounts", {
    action: "create",
    name: "Company PER",
    kind: "per",
    institution: "Northbank Retirement",
    envelope_key_date: "2050-03-01",
  });

  expect(created.isError, created.text).toBe(false);

  return { owner, call };
}

/** Example Corp's quarterly contribution, with no transfer: no line leaves the user's accounts. */
const employerDeposit = {
  action: "add_operation",
  account: "Company PER",
  kind: "deposit",
  amount: "126.00",
  paid_by: "employer",
};

test("1. Create a PER account with a retirement day: the accounts page and investments list show it locked until that day, with no cap", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const { call } = await saver({ app, user, page, mcpClientId }, "per-locked");

  const accounts = await call("accounts", { action: "list" });
  const investments = await call("investments", { action: "list" });

  for (const read of [accounts, investments]) {
    expect(read.isError, read.text).toBe(false);
    expect(read.text).toContain("Envelope: PER; no cap");
    expect(read.text).toContain("locked until its retirement day, 2050-03-01, in ");
  }
});

test("2. An employer deposit of 126.00 with no transfer: the month counts 126.00 received, the account 0.00 of the user's own and 126.00 from the employer", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const { call } = await saver({ app, user, page, mcpClientId }, "per-employer");

  const added = await call("investments", { ...employerDeposit, day: today() });

  expect(added.isError, added.text).toBe(false);
  expect(added.text).toContain("deposit paid by the employer: 126.00 EUR");
  expect(added.text).not.toContain("paired as a transfer");

  // An income of the month: the employer's money came in.
  const month = await call("month", { action: "summary" });

  expect(month.isError, month.text).toBe(false);
  expect(month.text).toContain("Received 126.00 EUR");

  const shown = await call("investments", { action: "show", account: "Company PER" });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain(
    "Net contributions 0.00 EUR of the user's own; employer's contributions 126.00 EUR (the gain is over both); gain 0.00 EUR",
  );
});

test("3. A deposit of 100.00 paired with a transfer from the current account: the user's own 100.00, the employer's 126.00, the gain and the return measured against both", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const { owner, call } = await saver({ app, user, page, mcpClientId }, "per-both");
  const day = today();

  const current = await call("accounts", {
    action: "create",
    name: "Everyday account",
    kind: "current",
    institution: "Riverside Bank",
  });

  expect(current.isError, current.text).toBe(false);

  // The current account's line out, as its statement would bring it.
  await data.asUser(owner, async (transaction) => {
    const [found] = await transaction
      .select({ id: account.id })
      .from(account)
      .where(eq(account.name, "Everyday account"));

    if (found === undefined) {
      throw new Error("No current account.");
    }

    await transaction.insert(statementLine).values({
      userId: owner,
      accountId: found.id,
      source: "manual",
      bookedOn: day,
      amountMinor: -10_000,
      label: "SEPA TRF TO COMPANY PER",
    });
  });

  const employer = await call("investments", { ...employerDeposit, day });

  expect(employer.isError, employer.text).toBe(false);

  const own = await call("investments", {
    action: "add_operation",
    account: "Company PER",
    kind: "deposit",
    day,
    amount: "100.00",
  });

  expect(own.isError, own.text).toBe(false);
  expect(own.text).toContain("paired as a transfer");

  const shown = await call("investments", { action: "show", account: "Company PER" });

  // Worth its cash, 226.00: no gain over the 226.00 paid in by both, each listed apart.
  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain(
    `Net contributions 100.00 EUR (${day.slice(0, 4)}: 100.00 EUR) of the user's own; employer's contributions 126.00 EUR (the gain is over both); gain 0.00 EUR (0.00%)`,
  );

  const listed = await call("investments", { action: "list" });

  // One investment account only: the list says no "over all" line (it needs two), the account's own
  // line carries the split.
  expect(listed.text).toContain(
    `Net contributions 100.00 EUR (${day.slice(0, 4)}: 100.00 EUR) of the user's own; employer's contributions 126.00 EUR (the gain is over both); gain 0.00 EUR (0.00%)`,
  );
  expect(listed.text).not.toContain("Over all investment accounts");
});
