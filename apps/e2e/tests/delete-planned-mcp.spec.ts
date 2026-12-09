import { statementLine } from "@gousset/db/schema/ledger";
import { plannedPayment } from "@gousset/db/schema/planned";
import { exampleStatement } from "@gousset/fixture";
import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #531's MCP scenarios: `planned delete` through the official MCP client and the real OAuth
// flow. A payment is deleted and names the lines it frees, which stay; an ended one too; a token
// that reads only is refused; a payment declared on the same lines takes them at the next import.
// Each test has a user of its own. Every name, label and amount is invented. The days are all in
// the past of the run's today, which the MCP door reads from the server's clock.

const CURRENT = "Everyday account";
const PHONE = "Phone - Mobileco";
const OTHER = "Phone - Netco";

/** Three monthly bills, each on the day its occurrence is due. */
const FIRST_LINES = [
  { bookedOn: "2026-01-01", amountMinor: -999, label: "PRLV MOBILECO" },
  { bookedOn: "2026-02-01", amountMinor: -999, label: "PRLV MOBILECO" },
  { bookedOn: "2026-03-01", amountMinor: -999, label: "PRLV MOBILECO" },
];

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

type Arguments = { readonly [key: string]: string };

/** The text of a tool's answer, and whether it is an error. */
async function call(client: Client, args: Arguments) {
  const result = await client.callTool({ name: "planned", arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

/** The text of an answer that is no error. */
async function answered(client: Client, args: Arguments) {
  const { text, isError } = await call(client, args);

  expect(isError, text).toBe(false);

  return text;
}

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

/** A user of the test's own with a current account, and their MCP client. */
async function signedIn(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
  clientId: string,
  consent: (page: Page) => Promise<void> = allowReadAndWrite,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, CURRENT);

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent,
    scope: "read write",
    clientId,
  });

  return { client, owner, accountId };
}

/** Declares the phone bill, monthly from 1 January, matched on its label. */
const declarePhone = (client: Client, name: string) =>
  answered(client, {
    action: "create",
    name,
    account: CURRENT,
    kind: "expense",
    amount: "9.99",
    rhythm: "monthly",
    starts_on: "2026-01-01",
    label: "MOBILECO",
  });

/** A statement of lines, as the import job runs it. */
async function importLines(
  owner: string,
  accountId: string,
  lines: ReadonlyArray<{ bookedOn: string; amountMinor: number; label: string }>,
  prefix: string,
) {
  const done = await imports.importFile(
    owner,
    accountId,
    statementFile(
      "ofx",
      {
        ...exampleStatement,
        from: lines[0]?.bookedOn ?? "2026-01-01",
        to: lines.at(-1)?.bookedOn ?? "2026-01-01",
        lines: lines.map((line, index) => ({ ...line, reference: `${prefix}${index + 1}` })),
      },
      `${prefix}.ofx`,
    ),
  );

  expect(done.status).toBe("done");
}

/** The lines of the account, by label. */
async function labelsOf(owner: string, accountId: string): Promise<ReadonlyArray<string>> {
  const rows = await data.asUser(owner, (transaction) =>
    transaction
      .select({ label: statementLine.label })
      .from(statementLine)
      .where(eq(statementLine.accountId, accountId)),
  );

  return rows.map((row) => row.label);
}

test("`planned delete` deletes the payment and names the 3 lines it frees, which stay", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, accountId } = await signedIn(page, app, user, "tiphaine", mcpClientId);

  // A write that deletes: the tool says so to the client before any call.
  const { tools } = await client.listTools();
  const planned = tools.find((tool) => tool.name === "planned");

  expect(planned?.annotations?.destructiveHint).toBe(true);
  expect(planned?.description).not.toContain("Nothing is deleted");
  expect(JSON.stringify(planned?.inputSchema)).toContain("delete");

  await declarePhone(client, PHONE);
  await importLines(owner, accountId, FIRST_LINES, "DELPLANNED1");

  // The default window starts this month; the three bills are older.
  const before = await answered(client, {
    action: "show",
    name: PHONE,
    from: "2026-01-01",
    to: "2026-04-30",
  });

  expect(before.split("\n").filter((line) => line.includes(": paid, by "))).toHaveLength(3);

  const deleted = await answered(client, { action: "delete", name: PHONE });

  expect(deleted).toContain(`Deleted the planned payment ${PHONE}`);
  expect(deleted).toContain("3 line(s) it paid are freed");
  expect(deleted.split("\n").filter((line) => line.includes('"PRLV MOBILECO"'))).toHaveLength(3);

  // Gone from the list, and unknown by name.
  expect(await answered(client, { action: "list" })).toContain("has no planned payment yet");

  const gone = await call(client, { action: "show", name: PHONE });

  expect(gone.isError).toBe(true);

  // The lines are all there, none of them paying anything.
  expect(await labelsOf(owner, accountId)).toHaveLength(3);
});

test("an ended planned payment is deleted over MCP too", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, accountId } = await signedIn(page, app, user, "ulrich", mcpClientId);

  await declarePhone(client, PHONE);
  await importLines(owner, accountId, FIRST_LINES, "DELPLANNED2");
  await answered(client, { action: "end", name: PHONE, on: "2026-06-30" });

  const deleted = await answered(client, { action: "delete", name: PHONE });

  expect(deleted).toContain(`Deleted the planned payment ${PHONE}`);
  expect(deleted).toContain("3 line(s) it paid are freed");
  // The empty answer's example call names the payment, so the message is what says it is gone.
  expect(await answered(client, { action: "list" })).toContain("has no planned payment yet");
  expect(await labelsOf(owner, accountId)).toHaveLength(3);
});

test("a payment that paid no line says so when it is deleted", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client } = await signedIn(page, app, user, "valdemar", mcpClientId);

  await declarePhone(client, PHONE);

  const deleted = await answered(client, { action: "delete", name: PHONE });

  expect(deleted).toContain("no line was linked to it");
});

test("a token that reads only is refused a deletion, and told how to allow writes", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, accountId } = await signedIn(
    page,
    app,
    user,
    "wilhelmine",
    mcpClientId,
    allowReadOnly,
  );

  await data.asUser(owner, (transaction) =>
    transaction
      .insert(plannedPayment)
      .values({
        userId: owner,
        name: PHONE,
        accountId,
        kind: "expense",
        amountMinor: 999,
        rhythm: "monthly",
        startsOn: "2026-01-01",
      })
      .returning({ id: plannedPayment.id }),
  );

  const refused = await call(client, { action: "delete", name: PHONE });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("this connection was allowed to read only");
  expect(refused.text).toContain("choose Read and write on Gousset's consent page");

  const still = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: plannedPayment.id })
      .from(plannedPayment)
      .where(eq(plannedPayment.name, PHONE)),
  );

  expect(still).toHaveLength(1);
  expect(await answered(client, { action: "list" })).toContain(PHONE);
});

test("a second payment declared on the same lines, the first deleted: the next import links them to the second", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, accountId } = await signedIn(page, app, user, "xaviere", mcpClientId);

  // The wrong one pays the three lines; the right one, declared after, finds them taken.
  await declarePhone(client, PHONE);
  await importLines(owner, accountId, FIRST_LINES, "DELPLANNED5A");
  await declarePhone(client, OTHER);

  const paidBy = async (name: string) =>
    (await answered(client, { action: "show", name, from: "2026-01-01", to: "2026-04-30" }))
      .split("\n")
      .filter((line) => line.includes(": paid, by ") && line.includes('"PRLV MOBILECO"')).length;

  expect(await paidBy(PHONE)).toBe(3);
  expect(await paidBy(OTHER)).toBe(0);

  const deleted = await answered(client, { action: "delete", name: PHONE });

  expect(deleted).toContain("3 line(s) it paid are freed");

  // The next import, of April's bill: the second payment takes the freed lines with it.
  await importLines(
    owner,
    accountId,
    [{ bookedOn: "2026-04-01", amountMinor: -999, label: "PRLV MOBILECO" }],
    "DELPLANNED5B",
  );

  expect(await paidBy(OTHER)).toBe(4);
});
