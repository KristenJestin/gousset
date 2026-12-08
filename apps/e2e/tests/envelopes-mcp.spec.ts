import type { Page } from "@playwright/test";
import { investmentOperation, security } from "@gousset/db/schema/investments";
import { account, statementLine } from "@gousset/db/schema/ledger";
import { eq } from "drizzle-orm";

import type { WorkerEnvironment } from "../src/app-server";
import type { TestUser } from "../src/auth";
import { linesPea } from "../src/lines-pea";
import { FIRST_TRANSFER_ON, pairedPea } from "../src/paired-pea";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #253, "How to verify", through the MCP door: tax envelopes set up and read with the
// `accounts` tool (the operations entered with `investments`), called by the official MCP client
// over the real OAuth flow, against the built app and a real Postgres. Each test has a user of its
// own, whose first name no other test gives. Every amount, name and ISIN is invented; the ISIN is
// in the country code XX, which no country has.

/** An invented ISIN whose check digit holds (`@gousset/fixture`'s country code XX). */
const FUND = "XX0000000010";

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = { readonly [key: string]: string };

type Answer = { readonly text: string; readonly isError: boolean };

/** A user of the test's own and their MCP client, allowed to write; a call of a tool. */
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
    tool: "accounts" | "investments" | "lines",
    args: Arguments,
  ): Promise<Answer> => {
    const result = await session.client.callTool({ name: tool, arguments: args });
    const [answer] = result.content ?? [];

    return { text: answer?.type === "text" ? answer.text : "", isError: result.isError === true };
  };

  /** The id of the user's account of that name. */
  const accountId = async (name: string) => {
    const [found] = await data.asUser(owner, (transaction) =>
      transaction.select({ id: account.id }).from(account).where(eq(account.name, name)),
    );

    if (found === undefined) {
      throw new Error(`No account named ${name}.`);
    }

    return found.id;
  };

  return { owner, call, accountId };
}

test("a PEA near its ceiling shows the room left", async ({ app, user, page, mcpClientId }) => {
  const { owner, call, accountId } = await saver({ app, user, page, mcpClientId }, "envelope-pea");

  const created = await call("accounts", {
    action: "create",
    name: "Ceiling PEA",
    kind: "pea",
    institution: "Northbank",
    opened_on: "2026-02-03",
  });

  expect(created.isError, created.text).toBe(false);
  // The law's values today, filled when the envelope is chosen.
  expect(created.text).toContain("Envelope: PEA; 150,000.00 EUR left under its cap of 150,000.00");
  expect(created.text).toContain("key date 2031-02-03, in ");

  const pea = await accountId("Ceiling PEA");

  // 142,000 paid in, then a dividend of 300: what the PEA earns is no deposit.
  await data.asUser(owner, async (transaction) => {
    await transaction.insert(statementLine).values({
      userId: owner,
      accountId: pea,
      source: "manual",
      bookedOn: "2026-03-02",
      amountMinor: 14_200_000,
      label: "SEPA TRF FROM CURRENT ACCOUNT",
    });

    const [fund] = await transaction
      .insert(security)
      .values({ userId: owner, isin: FUND, name: "Ceiling World Shares", currency: "EUR" })
      .returning({ id: security.id });

    const [dividend] = await transaction
      .insert(statementLine)
      .values({
        userId: owner,
        accountId: pea,
        source: "manual",
        bookedOn: "2026-06-15",
        amountMinor: 30_000,
        label: "DIVIDEND CEILING WORLD SHARES",
      })
      .returning({ id: statementLine.id });

    if (fund === undefined || dividend === undefined) {
      throw new Error("The dividend was not written.");
    }

    await transaction
      .insert(investmentOperation)
      .values({ userId: owner, lineId: dividend.id, kind: "dividend", securityId: fund.id });
  });

  const shown = await call("accounts", { action: "show", name: "Ceiling PEA" });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain(
    "Envelope: PEA; 8,000.00 EUR left under its cap of 150,000.00 EUR (paid in 142,000.00 EUR); key date 2031-02-03, in ",
  );

  const listed = await call("accounts", { action: "list" });

  expect(listed.text).toContain("8,000.00 EUR left under its cap of 150,000.00 EUR");

  // The investments tool gives it too: the cap, the room left, the key date, the age.
  const shownBy = await call("investments", { action: "show", account: "Ceiling PEA" });
  const listedBy = await call("investments", { action: "list" });

  for (const read of [shownBy, listedBy]) {
    expect(read.isError, read.text).toBe(false);
    expect(read.text).toContain(
      "Envelope: PEA; 8,000.00 EUR left under its cap of 150,000.00 EUR (paid in 142,000.00 EUR); key date 2031-02-03, in ",
    );
    expect(read.text).toMatch(/% of the way from its opening\)\./);
  }
});

test("an assurance-vie with a euro fund entered by hand and one ISIN", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const { call } = await saver({ app, user, page, mcpClientId }, "envelope-life");

  const created = await call("accounts", {
    action: "create",
    name: "Euro fund contract",
    kind: "life_insurance",
    institution: "Harbour Life",
    opened_on: "2019-06-30",
  });

  expect(created.isError, created.text).toBe(false);
  expect(created.text).toContain("Envelope: life insurance; no cap");
  expect(created.text).toContain("key date 2027-06-30, in ");

  // 1,000 paid in, 400 of it into one fund by its ISIN; the 600 left is the euro fund.
  const deposit = await call("investments", {
    action: "add_operation",
    account: "Euro fund contract",
    kind: "deposit",
    day: "2026-10-05",
    amount: "1000.00",
  });

  expect(deposit.isError, deposit.text).toBe(false);

  const purchase = await call("investments", {
    action: "add_operation",
    account: "Euro fund contract",
    kind: "purchase",
    day: "2026-10-06",
    isin: FUND,
    security_name: "Harbour World Fund",
    quantity: "4",
    unit_price: "100",
    amount: "-400.00",
  });

  expect(purchase.isError, purchase.text).toBe(false);

  // The insurer says the euro fund is worth 612: 12 of interest.
  const valued = await call("accounts", {
    action: "note_balance",
    name: "Euro fund contract",
    day: "2026-11-15",
    balance: "612.00",
  });

  expect(valued.isError, valued.text).toBe(false);
  expect(valued.text).toContain(
    "Noted: the cash alone of Euro fund contract (Harbour Life), its euro fund, was worth 612.00 EUR at the end of 2026-11-15; its movement is the interest since the value before.",
  );
  expect(valued.text).toContain("Its movement, the line Gousset made of it: 12.00 EUR");
  // The account's value is unknown while its fund has no price; its cash is the euro fund's 612.
  expect(valued.text).toContain("Value at the end of");
  expect(valued.text).toContain(
    "value unknown (no price for Harbour World Fund), its cash 612.00 EUR;",
  );

  const held = await call("investments", { action: "show", account: "Euro fund contract" });

  expect(held.isError, held.text).toBe(false);
  expect(held.text).toContain(`Harbour World Fund (${FUND})`);
  expect(held.text).toContain(
    "Envelope: life insurance; no cap (paid in 1,000.00 EUR); key date 2027-06-30, in ",
  );
});

test("a Livret A", async ({ app, user, page, mcpClientId }) => {
  const { call } = await saver({ app, user, page, mcpClientId }, "envelope-livret");

  const created = await call("accounts", {
    action: "create",
    name: "Envelope Livret A",
    kind: "livret_a",
    institution: "Riverside Bank",
    opening_balance: "22000.00",
  });

  expect(created.isError, created.text).toBe(false);
  // Its value is its balance, which the cap holds, and nothing changes with its age.
  expect(created.text).toContain(
    "Envelope: Livret A; 950.00 EUR left under its cap of 22,950.00 EUR (balance 22,000.00 EUR); no key date.",
  );

  // A cap on an account under no envelope is refused, saying how to name one.
  const refused = await call("accounts", {
    action: "create",
    name: "Plain savings",
    kind: "savings",
    contribution_cap: "12000",
  });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("belong to an account under a tax envelope");

  const own = await call("accounts", {
    action: "create",
    name: "Own savings",
    kind: "savings",
    envelope: "LDDS",
    contribution_cap: "12000",
  });

  expect(own.isError, own.text).toBe(false);
  expect(own.text).toContain(
    'Envelope: "LDDS", the user\'s own; 12,000.00 EUR left under its cap of 12,000.00 EUR',
  );
});

test("a balance noted while kept by its balance is not read as its cash's value", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const { call } = await saver({ app, user, page, mcpClientId }, "envelope-switch");

  await call("accounts", {
    action: "create",
    name: "Switched contract",
    kind: "life_insurance",
    mode: "balance",
  });

  // The whole contract's value, noted while it was kept by its balance.
  const noted = await call("accounts", {
    action: "note_balance",
    name: "Switched contract",
    day: "2026-10-31",
    balance: "5000.00",
  });

  expect(noted.isError, noted.text).toBe(false);
  expect(noted.text).toContain(": 5,000.00 EUR;");

  // Kept by its lines from now on: that value was never its cash's alone, and makes no line.
  const switched = await call("accounts", {
    action: "edit",
    name: "Switched contract",
    mode: "lines",
  });

  expect(switched.isError, switched.text).toBe(false);
  expect(switched.text).toContain("its cash of 0.00 EUR;");

  // Its cash's value, the same day as that balance, and another one: each of its own sort.
  for (const [day, balance] of [
    ["2026-10-31", "600.00"],
    ["2026-11-15", "610.00"],
  ] as const) {
    const valued = await call("accounts", {
      action: "note_balance",
      name: "Switched contract",
      day,
      balance,
    });

    expect(valued.isError, valued.text).toBe(false);
  }

  // Kept by its balance again: its balances count, its cash's values do not.
  const back = await call("accounts", {
    action: "edit",
    name: "Switched contract",
    mode: "balance",
  });

  expect(back.isError, back.text).toBe(false);
  expect(back.text).toContain(": 5,000.00 EUR;");

  // A day that has a value of the cash takes a balance all the same.
  const later = await call("accounts", {
    action: "note_balance",
    name: "Switched contract",
    day: "2026-11-15",
    balance: "5100.00",
  });

  expect(later.isError, later.text).toBe(false);
  expect(later.text).toContain(": 5,100.00 EUR;");
});

test("a euro fund's interest follows an operation entered after its value", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const { call } = await saver({ app, user, page, mcpClientId }, "envelope-later");

  await call("accounts", { action: "create", name: "Later contract", kind: "life_insurance" });

  const valued = await call("accounts", {
    action: "note_balance",
    name: "Later contract",
    day: "2026-11-15",
    balance: "10150.00",
  });

  expect(valued.isError, valued.text).toBe(false);
  expect(valued.text).toContain("Its movement, the line Gousset made of it: 10,150.00 EUR");

  // The deposit that came before, entered afterwards: the value's line is 150 of interest.
  const deposit = await call("investments", {
    action: "add_operation",
    account: "Later contract",
    kind: "deposit",
    day: "2026-10-15",
    amount: "10000.00",
  });

  expect(deposit.isError, deposit.text).toBe(false);

  const found = await call("lines", {
    action: "search",
    account: "Later contract",
    from: "2026-11-15",
    to: "2026-11-15",
  });

  expect(found.text).toContain("150.00 EUR");
  expect(found.text).not.toContain("10,150.00 EUR");

  const shown = await call("accounts", { action: "show", name: "Later contract" });

  expect(shown.text).toContain("its cash of 10,150.00 EUR;");
});

test("a PEA made before envelopes had values reads its rule's", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const { owner, call } = await saver({ app, user, page, mcpClientId }, "envelope-before");

  // As v0.5 left it: an envelope, and neither cap nor key date.
  await data.asUser(owner, (transaction) =>
    transaction.insert(account).values({
      userId: owner,
      name: "Older PEA",
      kind: "investment",
      envelope: "pea",
      currency: "EUR",
      openedOn: "2024-01-15",
    }),
  );

  const shown = await call("accounts", { action: "show", name: "Older PEA" });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain("left under its cap of 150,000.00 EUR");
  expect(shown.text).toContain("key date 2029-01-15");
});

test("a changed ceiling is kept", async ({ app, user, page, mcpClientId }) => {
  const { call } = await saver({ app, user, page, mcpClientId }, "envelope-ceiling");

  await call("accounts", {
    action: "create",
    name: "Changed PEA",
    kind: "pea",
    opened_on: "2025-04-10",
  });

  // The law raised the cap: the account keeps its own value.
  const raised = await call("accounts", {
    action: "edit",
    name: "Changed PEA",
    contribution_cap: "160000",
  });

  expect(raised.isError, raised.text).toBe(false);
  expect(raised.text).toContain("left under its cap of 160,000.00 EUR");

  // Another change leaves the cap and the key date as they are.
  const renamed = await call("accounts", {
    action: "edit",
    name: "Changed PEA",
    new_name: "Raised PEA",
  });

  expect(renamed.isError, renamed.text).toBe(false);
  expect(renamed.text).toContain("left under its cap of 160,000.00 EUR");
  expect(renamed.text).toContain("key date 2030-04-10");

  const shown = await call("accounts", { action: "show", name: "Raised PEA" });

  expect(shown.text).toContain("left under its cap of 160,000.00 EUR");
});

// Issue #397, "How to verify": a PEA kept by its balance counts its room from the transfers paired
// to it (`../src/paired-pea`: 525.00 EUR in three transfers), in `accounts list` and in
// `investments list`, which gives its net contributions from the same transfers.

test("the invented PEA gives room left 149,475.00 EUR in MCP", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const { owner, call } = await saver({ app, user, page, mcpClientId }, "envelope-paired");

  // Opened the day of its first transfer: every deposit is known.
  await pairedPea(data, owner, FIRST_TRANSFER_ON);

  const envelope =
    "Envelope: PEA; 149,475.00 EUR left under its cap of 150,000.00 EUR (paid in 525.00 EUR); key date 2030-10-03, in ";

  const accounts = await call("accounts", { action: "list" });

  expect(accounts.isError, accounts.text).toBe(false);
  expect(accounts.text).toContain(envelope);

  const investments = await call("investments", { action: "list" });

  expect(investments.isError, investments.text).toBe(false);
  expect(investments.text).toContain(envelope);
  expect(investments.text).toContain(
    "Net contributions 525.00 EUR (2025: 300.00 EUR; 2026: 225.00 EUR)",
  );
});

test("the same PEA opened before its first paired transfer gives at most 149,475.00 EUR with its reason in MCP", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const { owner, call } = await saver({ app, user, page, mcpClientId }, "envelope-at-most");

  // Opened years before its first transfer: deposits before it may not have been imported.
  await pairedPea(data, owner, "2019-06-14");

  const envelope =
    "Envelope: PEA; at most 149,475.00 EUR left under its cap of 150,000.00 EUR (paid in 525.00 EUR since 2025-10-03, its first transfer paired; opened on 2019-06-14, its deposits before that transfer may not be imported); key date 2024-06-14, reached.";

  for (const tool of ["accounts", "investments"] as const) {
    const listed = await call(tool, { action: "list" });

    expect(listed.isError, listed.text).toBe(false);
    expect(listed.text).toContain(envelope);
  }
});

// Issue #404, "How to verify": a PEA kept by its lines (`../src/lines-pea`: 500.00 EUR paired as a
// transfer, 200.00 EUR from its own statement paired to nothing) counts the same 700.00 EUR paid in
// for its room and for its net contributions, in `accounts list` and in `investments list`.

test("the invented PEA kept by its lines gives the same paid-in figure to its room and to its net contributions in MCP", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const { owner, call } = await saver({ app, user, page, mcpClientId }, "envelope-lines");

  await linesPea(data, owner);

  const envelope =
    "Envelope: PEA; 149,300.00 EUR left under its cap of 150,000.00 EUR (paid in 700.00 EUR); key date 2031-03-02, in ";

  const accounts = await call("accounts", { action: "list" });

  expect(accounts.isError, accounts.text).toBe(false);
  expect(accounts.text).toContain(envelope);

  const investments = await call("investments", { action: "list" });

  expect(investments.isError, investments.text).toBe(false);
  expect(investments.text).toContain(envelope);
  // Its 700.00 EUR of cash is what was paid in: no gain.
  expect(investments.text).toContain(
    "Net contributions 700.00 EUR (2026: 700.00 EUR); gain 0.00 EUR",
  );
});
