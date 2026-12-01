import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { Today, pairLines, transfersLayer } from "@gousset/core";
import type { Transfers } from "@gousset/core";
import { account, statementLine } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";
import { asc, eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { addUser } from "../src/auth";
import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #273 through the MCP door, with a real client and the real OAuth flow: money that comes
// back from one of the user's own accounts is a transfer, never a refund nor a works council
// refund. `lines` `show` of a meal card's top-up taken back proposes nothing to fund, though it may
// still fund one by hand; money beyond the top-ups is still offered expenses; a line coming back
// whose other side is on the card, or paired with it, is no "maybe a refund" in `lines` `show`,
// `review` `list` or `month` `summary`; a refund beside an opposite amount there by chance on another
// account keeps its proposal. Each test's user is its own. The bank's lines are imported
// as the import job runs them, the card's entered by hand. Every name, label and amount is invented.

const TODAY = "2026-11-30";

const WITHDRAWAL = "PERKSHUB WITHDRAWAL 0002";
const LOAN = "PRLV RIVERSIDE LOAN INSTALMENT";
const CARD_SHOP = "PERKSHUB VOUCHER SHOP";
const OUTFITTERS = "CARD HARBOR OUTFITTERS";

/** How a line that may be a refund, not answered yet, is flagged wherever it is listed. */
const FLAG = "maybe a refund, not counted as income until the user answers";

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** Runs the transfers' logic, with `TODAY` as today. */
const run = <A, E>(effect: Effect.Effect<A, E, Transfers>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(transfersLayer.pipe(Layer.provide(data.layer))),
      Effect.provideService(Today, { day: Effect.succeed(TODAY) }),
    ),
  );

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

/** The text of the tool's answer, and whether it is an error. */
async function callTool(client: Client, name: string, args: { readonly [key: string]: string }) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

/** The handles a search result gives, in order (newest first). */
const handlesOf = (text: string) =>
  [...text.matchAll(/; line: (\S+)$/gm)].map(([, id]) => id ?? "");

/** The line of a result that names `lineId`'s handle. */
const rowOf = (text: string, lineId: string) =>
  text.split("\n").find((each) => each.includes(`line: ${lineId}`)) ?? "";

/** A user of the test's own with a bank account and a meal card, and their MCP client. */
async function withCard(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  mcpClientId: string,
  local: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const perksHub = await data.institutionId(owner, "PerksHub");

  const [bank, card] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(account)
      .values([
        { userId: owner, name: "Everyday account", kind: "current", currency: "EUR" },
        {
          userId: owner,
          name: "Lunch vouchers",
          kind: "benefit",
          institutionId: perksHub,
          currency: "EUR",
        },
      ])
      .returning({ id: account.id }),
  );

  if (bank === undefined || card === undefined) {
    throw new Error("The accounts were not created.");
  }

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  return { owner, bank: bank.id, card: card.id, client };
}

/** Imports these lines into the account, each with a reference of its own. */
async function importInto(
  owner: string,
  accountId: string,
  name: string,
  lines: ReadonlyArray<Omit<StatementLine, "reference">>,
) {
  const statement: Statement = {
    ...exampleStatement,
    lines: lines.map((line, index) => ({ ...line, reference: `${name}-${index + 1}` })),
  };

  const done = await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", statement, `${name}.ofx`),
  );

  expect(done.status, name).toBe("done");
}

/** A line entered by hand on the account: its id. */
async function enterLine(
  owner: string,
  accountId: string,
  bookedOn: string,
  amountMinor: number,
  label: string,
): Promise<string> {
  const [made] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(statementLine)
      .values({ userId: owner, accountId, source: "manual", bookedOn, amountMinor, label })
      .returning({ id: statementLine.id }),
  );

  if (made === undefined) {
    throw new Error("The line was not entered.");
  }

  return made.id;
}

/** The account's line of this amount. */
async function lineOf(owner: string, accountId: string, amountMinor: number): Promise<string> {
  const lines = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: statementLine.id, amountMinor: statementLine.amountMinor })
      .from(statementLine)
      .where(eq(statementLine.accountId, accountId))
      .orderBy(asc(statementLine.bookedOn), asc(statementLine.id)),
  );

  const found = lines.find((line) => line.amountMinor === amountMinor);

  if (found === undefined) {
    throw new Error(`No line of ${String(amountMinor)} on the account.`);
  }

  return found.id;
}

/**
 * The card topped up from the bank with `topUpMinor` on 1 October, a loan instalment of 120.00 on
 * the 5th, and 100.00 taken back from the card to the bank on the 20th, each transfer paired by
 * hand: the withdrawal's side on the card, and the loan's line.
 */
async function topUpAndWithdrawal(owner: string, bank: string, card: string, topUpMinor: number) {
  await importInto(owner, bank, `own-money-mcp-${String(topUpMinor)}`, [
    { bookedOn: "2026-10-01", amountMinor: -topUpMinor, label: "VIR PERKSHUB RECHARGE" },
    { bookedOn: "2026-10-05", amountMinor: -12_000, label: LOAN },
    { bookedOn: "2026-10-20", amountMinor: 10_000, label: "VIR PERKSHUB RETRAIT" },
  ]);

  const topUp = await enterLine(owner, card, "2026-10-01", topUpMinor, "PERKSHUB TOP-UP 0001");
  const withdrawal = await enterLine(owner, card, "2026-10-20", -10_000, WITHDRAWAL);

  await run(pairLines(owner, topUp, await lineOf(owner, bank, -topUpMinor)));
  await run(pairLines(owner, withdrawal, await lineOf(owner, bank, 10_000)));

  return { withdrawal, loan: await lineOf(owner, bank, -12_000) };
}

test("a test with a top-up and a withdrawal of the same card", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { owner, bank, card, client } = await withCard(
    page,
    app,
    user,
    mcpClientId,
    "noemie.own-money-mcp",
  );

  const { withdrawal, loan } = await topUpAndWithdrawal(owner, bank, card, 10_000);

  // The 100.00 taken back is the top-up's own money: a transfer, nothing proposed to fund.
  const shown = await callTool(client, "lines", { action: "show", line: withdrawal });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain("never counted as spending");
  expect(shown.text).toContain("The user's own money taken back from a benefit account");
  expect(shown.text).toContain("no expense is proposed");
  expect(shown.text).not.toContain("A works council refund");
  expect(shown.text).not.toContain(LOAN);

  // The user knows best: funding an expense with it by hand is still allowed.
  const funded = await callTool(client, "lines", { action: "link", line: withdrawal, into: loan });

  expect(funded.isError, funded.text).toBe(false);
  expect(funded.text).toContain("which keeps its cost of 120.00 EUR");
});

test("a works council refund beyond the top-ups is still offered expenses to fund", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { owner, bank, card, client } = await withCard(
    page,
    app,
    user,
    mcpClientId,
    "gaspard.own-money-mcp",
  );

  // 50.00 put on the card, 100.00 taken from it: half of it came from outside.
  const { withdrawal, loan } = await topUpAndWithdrawal(owner, bank, card, 5000);
  const shown = await callTool(client, "lines", { action: "show", line: withdrawal });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain(
    "A works council refund (a transfer from a benefit account): it may fund one of these expenses",
  );
  expect(shown.text).toContain(`"${LOAN}"; line: ${loan}`);
});

test("the same in the review and through MCP", async ({ page, app, user, mcpClientId }) => {
  test.setTimeout(90_000);

  const { owner, bank, card, client } = await withCard(
    page,
    app,
    user,
    mcpClientId,
    "leandre.own-money-mcp",
  );

  // The card bought with the bank card at PerksHub's shop, its side not on the card; then 100.00
  // back from the shop's name: on its own, a refund of that purchase may be proposed.
  await importInto(owner, bank, "own-money-mcp-shop", [
    { bookedOn: "2026-10-01", amountMinor: -12_000, label: CARD_SHOP },
    { bookedOn: "2026-10-20", amountMinor: 10_000, label: CARD_SHOP },
  ]);

  const back = await lineOf(owner, bank, 10_000);
  const before = await callTool(client, "lines", { action: "show", line: back });

  expect(before.text).toContain("Maybe a refund");

  // The card's side of that money: taken from the card, so it is the user's own, no refund.
  const fromCard = await enterLine(owner, card, "2026-10-20", -10_000, WITHDRAWAL);
  const shown = await callTool(client, "lines", { action: "show", line: back });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).not.toContain("Maybe a refund");
  expect(shown.text).toContain("Maybe a transfer");

  const found = await callTool(client, "lines", { action: "search", text: "voucher shop" });

  expect(handlesOf(found.text)).toContain(back);
  expect(rowOf(found.text, back)).not.toContain(FLAG);

  const review = await callTool(client, "review", { action: "list" });

  expect(review.isError, review.text).toBe(false);
  expect(rowOf(review.text, back)).not.toBe("");
  expect(review.text).not.toContain("proposal: refund:");

  const summary = await callTool(client, "month", { action: "summary", month: "2026-10" });

  expect(summary.isError, summary.text).toBe(false);
  expect(summary.text).not.toContain("Not in received");

  // Paired with it, it is a transfer's side: no refund either.
  await run(pairLines(owner, fromCard, back));

  const paired = await callTool(client, "lines", { action: "show", line: back });

  expect(paired.text).toContain("never counted as spending");
  expect(paired.text).not.toContain("Maybe a refund");
});

test("a refund keeps its proposal beside an unrelated opposite amount on another account", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { owner, bank, client } = await withCard(
    page,
    app,
    user,
    mcpClientId,
    "ophelie.own-money-mcp",
  );

  // A purchase at Harbor Outfitters, 50.00 of it back two days later; the day before, 50.00 at a
  // grocer from the joint account, left unpaired: an opposite amount there by chance.
  await importInto(owner, bank, "own-money-mcp-outfitters", [
    { bookedOn: "2026-10-01", amountMinor: -8000, label: OUTFITTERS },
    { bookedOn: "2026-10-03", amountMinor: 5000, label: OUTFITTERS },
  ]);

  const [joint] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(account)
      .values({ userId: owner, name: "Joint account", kind: "current", currency: "EUR" })
      .returning({ id: account.id }),
  );

  if (joint === undefined) {
    throw new Error("The joint account was not created.");
  }

  await enterLine(owner, joint.id, "2026-10-02", -5000, "CB GREEN GROCER");

  const back = await lineOf(owner, bank, 5000);
  const shown = await callTool(client, "lines", { action: "show", line: back });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain("Maybe a transfer");
  expect(shown.text).toContain("Maybe a refund");
  expect(shown.text).toContain(`"${OUTFITTERS}"; line: ${await lineOf(owner, bank, -8000)}`);
});
