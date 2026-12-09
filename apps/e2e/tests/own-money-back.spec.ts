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
import { detailAtRest, lineDetail } from "../src/frame";
import { importsOn, statementFile } from "../src/imports";
import { block } from "../src/review";
import { expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #273, "To check", in the browser: money that comes back from one of the user's own
// accounts is a transfer, never a refund nor a works council refund. A meal card's top-up taken back
// is proposed nothing to fund, though the page still funds one by hand; money beyond the top-ups is
// still proposed expenses; a line coming back whose other side is on the card, or paired with it, is
// no "maybe a refund", in the operations, its detail and the lines to review. Each
// test has a user of its own. The bank's lines are imported as the import job runs them, the card's
// entered by hand, as an account without a file is kept. Every name, label and amount is invented.
// The MCP half is own-money-back-mcp.spec.ts.

const TODAY = "2026-11-30";

const TOP_UP = "PERKSHUB TOP-UP 0001";
const WITHDRAWAL = "PERKSHUB WITHDRAWAL 0002";
const LOAN = "PRLV RIVERSIDE LOAN INSTALMENT";
const CARD_SHOP = "PERKSHUB VOUCHER SHOP";

const FLAG = '[data-slot="maybe-refund"]';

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

/** A user of the test's own, signed in on the fixed day, with a bank account and a meal card. */
async function withCard(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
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
  await fixDay(page, TODAY);

  return { owner, bank: bank.id, card: card.id };
}

/** Imports these lines into the bank account, each with a reference of its own. */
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
 * the 5th, and 100.00 taken back from the card to the bank on the 20th: each transfer's card side
 * entered by hand, then paired by hand with the bank's.
 */
async function topUpAndWithdrawal(owner: string, bank: string, card: string, topUpMinor: number) {
  await importInto(owner, bank, `own-money-${String(topUpMinor)}`, [
    { bookedOn: "2026-10-01", amountMinor: -topUpMinor, label: "VIR PERKSHUB RECHARGE" },
    { bookedOn: "2026-10-05", amountMinor: -12_000, label: LOAN },
    { bookedOn: "2026-10-20", amountMinor: 10_000, label: "VIR PERKSHUB RETRAIT" },
  ]);

  const topUp = await enterLine(owner, card, "2026-10-01", topUpMinor, TOP_UP);
  const withdrawal = await enterLine(owner, card, "2026-10-20", -10_000, WITHDRAWAL);

  await run(pairLines(owner, topUp, await lineOf(owner, bank, -topUpMinor)));
  await run(pairLines(owner, withdrawal, await lineOf(owner, bank, 10_000)));
}

const rows = (page: Page) => page.getByRole("list", { name: "Operations" }).getByRole("listitem");

/** The operations of PerksHub, once the list places its rows itself (the browser runs the page). */
async function operations(page: Page) {
  await visit(page, "/operations?q=perkshub");
  await expect(page.locator('[data-slot="operation-row"][style*="top"]').first()).toBeAttached();
}

/** Opens the line of this label, whose row says `amount` too: its detail, once it stands still. */
async function openLine(page: Page, label: string, amount: string) {
  await rows(page)
    .filter({ hasText: label })
    .filter({ hasText: amount })
    .getByRole("button")
    .click();

  const detail = lineDetail(page, label);

  await expect(detail).toBeVisible();
  await detailAtRest(detail);

  return detail;
}

test("a test with a top-up and a withdrawal of the same card", async ({ page, app, user }) => {
  const { owner, bank, card } = await withCard(page, app, user, "noemie.own-money");

  await topUpAndWithdrawal(owner, bank, card, 10_000);
  await operations(page);

  // The 100.00 taken back is the top-up's own money: a transfer, nothing proposed to fund.
  const withdrawal = await openLine(page, WITHDRAWAL, "100.00");
  const block = withdrawal.getByRole("region", { name: "Funds an expense" });
  const funded = block.locator('[data-slot="funded-expense"]');

  await expect(block).toContainText("Your own money taken back from the card");
  await expect(block).toContainText("no expense is proposed");
  await expect(withdrawal).not.toContainText(LOAN);

  // Funded by hand all the same, from the page: the user knows it was a refund.
  await block.getByRole("button", { name: "Fund an expense" }).click();

  const dialog = page.getByRole("dialog", { name: "Fund an expense" });

  await expect(dialog.getByRole("radio")).toHaveCount(1);
  await expect(dialog.locator("label").first()).toContainText(LOAN);
  await dialog.getByRole("button", { name: "Fund", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(funded).toContainText(LOAN);

  // Unfunded, the block stays, to fund one again.
  await block.getByRole("button", { name: "Unfund" }).click();
  await expect(funded).toHaveCount(0);
  await expect(block).toContainText("no expense is proposed");
  await expect(block.getByRole("button", { name: "Fund an expense" })).toBeVisible();
});

test("a works council refund beyond the top-ups is still offered expenses to fund", async ({
  page,
  app,
  user,
}) => {
  const { owner, bank, card } = await withCard(page, app, user, "gaspard.own-money");

  // 50.00 put on the card, 100.00 taken from it: half of it came from outside.
  await topUpAndWithdrawal(owner, bank, card, 5000);
  await operations(page);

  const withdrawal = await openLine(page, WITHDRAWAL, "100.00");
  const block = withdrawal.getByRole("region", { name: "Funds an expense" });

  await expect(block).toContainText("which keeps its cost");
  await block.getByRole("button", { name: "Fund an expense" }).click();

  const dialog = page.getByRole("dialog", { name: "Fund an expense" });

  await expect(dialog.getByRole("radio")).toHaveCount(1);
  await expect(dialog.locator("label").first()).toContainText(LOAN);
});

test("a line paired as a transfer, or whose other side is one of the user's accounts, is never a refund candidate", async ({
  page,
  app,
  user,
}) => {
  const { owner, bank, card } = await withCard(page, app, user, "leandre.own-money");

  // The card bought with the bank card at PerksHub's shop, its side not on the card; then 100.00
  // back from the shop's name: on its own, a refund of that purchase may be proposed.
  await importInto(owner, bank, "own-money-shop", [
    { bookedOn: "2026-10-01", amountMinor: -12_000, label: CARD_SHOP },
    { bookedOn: "2026-10-20", amountMinor: 10_000, label: CARD_SHOP },
  ]);

  await operations(page);
  await expect(rows(page).filter({ has: page.locator(FLAG) })).toHaveCount(1);

  // The card's side of that money: taken from the card, so it is the user's own, no refund.
  const fromCard = await enterLine(owner, card, "2026-10-20", -10_000, WITHDRAWAL);

  await operations(page);
  await expect(rows(page).filter({ hasText: WITHDRAWAL })).toHaveCount(1);
  await expect(rows(page).filter({ has: page.locator(FLAG) })).toHaveCount(0);

  const detail = await openLine(page, CARD_SHOP, "100.00");

  await expect(detail.getByRole("region", { name: "Maybe a refund" })).toHaveCount(0);

  // Nor among the lines to review.
  await visit(page, "/?month=2026-10");

  // Open on a phone too since #508.
  const toReview = block(page, "To review");

  const reviewLines = toReview.locator('[data-slot="review-line"]');

  await expect(reviewLines.filter({ hasText: CARD_SHOP }).first()).toBeVisible();
  await expect(reviewLines.filter({ has: page.locator(FLAG) })).toHaveCount(0);

  // Paired with the card's side, it is a transfer's: no refund either.
  await run(pairLines(owner, fromCard, await lineOf(owner, bank, 10_000)));
  await operations(page);
  await expect(rows(page).filter({ hasText: WITHDRAWAL })).toHaveCount(1);
  await expect(rows(page).filter({ has: page.locator(FLAG) })).toHaveCount(0);

  const paired = await openLine(page, CARD_SHOP, "100.00");

  await expect(paired.getByRole("region", { name: "Maybe a refund" })).toHaveCount(0);
});
