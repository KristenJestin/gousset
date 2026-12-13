import type { Locator, Page } from "@playwright/test";
import {
  account,
  category,
  entry,
  entryPart,
  merchant,
  statementLine,
} from "@gousset/db/schema/ledger";
import { and, eq, isNull } from "drizzle-orm";
import type { Schema } from "effect";
import { strToU8 } from "fflate";

import type { TestUser } from "../src/auth";
import { openBlock } from "../src/review";
import {
  addUser,
  animationsDone,
  connectMcp,
  expect,
  fixDay,
  personOfItsOwn,
  test,
  visit,
} from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #576, "How to verify", in the browser: a purchase paid in instalments is one purchase, with
// its count unknown until the user gives it, each of its lines saying which instalment it is, its
// note and receipts shared by all of them, and the month figures unchanged. Against the built app
// and a real Postgres; each test has a user of its own, their expenses written as the app writes
// them, read on a fixed day. The issue's invented series: a shop debits a card on the 15th of March,
// April and May 2026, 41.30 each. Every name, label and amount is invented.
//
// The MCP door reads today from the server's clock, not the page's cookie: what it is asked of here
// are the figures of months long past, which read the same whatever today is.

/** Past the day June's instalment was due and its tolerance: before it comes, a stopped series. */
const TODAY = "2026-06-25";
const JUNE = "/planned?month=2026-06";
const BLOCK = "Subscriptions and instalments";
const NORDTECH = "NordTech";

/** The card's label of the month's debit, as the bank writes it. */
const labelOf = (month: string) => `CARTE 14/${month} NORDTECH.COM`;

const PAYMENTS = ["03", "04", "05"];

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** What the seed made: the account, the merchant and the category the debits go to. */
type Seeded = {
  readonly owner: string;
  readonly accountId: string;
  readonly merchantId: string;
  readonly categoryId: string;
};

/** A debit of 41.30 to NordTech on the 15th of `month` (`MM`, 2026), with its one expense. */
function debit(seeded: Seeded, month: string) {
  const day = `2026-${month}-15`;

  return data.asUser(seeded.owner, async (transaction) => {
    const [line] = await transaction
      .insert(statementLine)
      .values({
        userId: seeded.owner,
        accountId: seeded.accountId,
        source: "manual",
        bookedOn: day,
        amountMinor: -4130,
        label: labelOf(month),
      })
      .returning({ id: statementLine.id });

    const [expense] = await transaction
      .insert(entry)
      .values({
        userId: seeded.owner,
        kind: "expense",
        happenedOn: day,
        categoryId: seeded.categoryId,
        merchantId: seeded.merchantId,
        classifiedBy: "user",
      })
      .returning({ id: entry.id });

    if (line === undefined || expense === undefined) {
      throw new Error("The line or its expense was not made.");
    }

    await transaction.insert(entryPart).values({
      userId: seeded.owner,
      entryId: expense.id,
      lineId: line.id,
      role: "payment",
      amountMinor: 4130,
    });

    return line.id;
  });
}

/** A user of the test's own with the three debits, signed in on `page` on `TODAY`. */
async function signedIn(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  const seeded = await data.asUser(owner, async (transaction): Promise<Seeded> => {
    const [everyday] = await transaction
      .insert(account)
      .values({ userId: owner, name: "Everyday account", kind: "current", currency: "EUR" })
      .returning({ id: account.id });

    const [shop] = await transaction
      .insert(merchant)
      .values({ userId: owner, name: NORDTECH })
      .returning({ id: merchant.id });

    const [leisure] = await transaction
      .select({ id: category.id })
      .from(category)
      .where(
        and(eq(category.kind, "expense"), eq(category.name, "Leisure"), isNull(category.parentId)),
      );

    if (everyday === undefined || shop === undefined || leisure === undefined) {
      throw new Error("The account, the merchant or the category is missing.");
    }

    return { owner, accountId: everyday.id, merchantId: shop.id, categoryId: leisure.id };
  });

  for (const month of PAYMENTS) {
    await debit(seeded, month);
  }

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);

  return seeded;
}

/** A merchant's row in one of the block's groups. */
function rowIn(within: Locator, group: "Subscriptions" | "Paid in instalments") {
  return within
    .getByRole("list", { name: group, exact: true })
    .getByRole("listitem")
    .filter({ hasText: NORDTECH });
}

/** Opens NordTech's row's menu in the block and presses `item`. */
async function answer(within: Locator, item: string) {
  await within.getByRole("button", { name: `Actions for ${NORDTECH}`, exact: true }).click();
  await within.page().getByRole("menuitem", { name: item, exact: true }).click();
}

/** A toast's words, in the notifications. */
const toast = (page: Page, text: string) =>
  page.getByRole("region", { name: "Notifications" }).getByText(text, { exact: true });

/**
 * Sees the toast saying `text`, then dismisses it: bottom right, it covers the block's menu buttons
 * a next answer presses.
 */
async function dismiss(page: Page, text: string) {
  const notice = page
    .getByRole("region", { name: "Notifications" })
    .locator("li")
    .filter({ hasText: text });

  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect(notice).toBeHidden();
}

/** Marks the series paid in instalments with its count unknown, from June's block; the block. */
async function markUnknown(page: Page) {
  await visit(page, JUNE);

  const block = await openBlock(page, BLOCK);

  await answer(block, "Paid in instalments, count unknown");
  await dismiss(page, "NordTech: paid in instalments, count unknown.");

  return block;
}

/** Gives the plan's count from its menu, through the count's dialog. */
async function giveCount(page: Page, block: Locator, count: number) {
  await answer(block, "Change the count…");

  const dialog = page.getByRole("dialog", { name: "Paid in instalments" });

  await dialog.getByRole("spinbutton", { name: "Instalments" }).fill(String(count));
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** The operations list's row of the month's debit. */
function lineRow(page: Page, month: string) {
  return page.locator('[data-slot="operation-row"]').filter({ hasText: labelOf(month) });
}

/** Opens the month's debit's detail from the operations page; its detail. */
async function openLine(page: Page, month: string) {
  // Once hydrated, the list places its rows itself, from script: a press on a row then opens it.
  await expect(page.locator('[data-slot="operation-row"][style*="top"]').first()).toBeAttached();
  await lineRow(page, month).getByRole("button").first().click();

  const detail = page.getByRole("dialog").filter({ hasText: labelOf(month) });

  await expect(detail).toBeVisible();
  await animationsDone(page);

  return detail;
}

const receipts = (detail: Locator) => detail.getByRole("region", { name: "Receipts" });

/** An invented PDF: its signature, then bytes of nothing in particular. */
function invoice(name: string) {
  const buffer = Buffer.alloc(2000);

  buffer.set(strToU8("%PDF-1.7\n"));

  return { name, mimeType: "application/pdf", buffer };
}

/** Attaches an invented PDF named `name` from the open line's detail. */
async function attach(page: Page, detail: Locator, name: string) {
  await receipts(detail).getByRole("button", { name: "Attach a receipt" }).click();

  const dialog = page.getByRole("dialog", { name: "Attach a receipt" });

  await dialog.locator('[data-slot="file-button-input"]').setInputFiles(invoice(name));
  await expect(dialog).toBeHidden();
  await expect(receipts(detail).getByRole("link", { name })).toBeVisible();
}

/** Closes the open line's detail. */
async function closeDetail(page: Page, detail: Locator) {
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
}

test("marked as paid in instalments with no count, its lines read Instalment n · NordTech, it is not stopped, and the purchase reads 3 paid · count unknown, total 123.90", async ({
  page,
  app,
  user,
}) => {
  test.setTimeout(90_000);
  await signedIn(page, app, user, "purchase-unknown");
  await visit(page, JUNE);

  const before = await openBlock(page, BLOCK);

  // Unmarked, the series is a subscription that did not come in June.
  await expect(rowIn(before, "Subscriptions")).toContainText("did not come");

  const block = await markUnknown(page);
  const purchase = rowIn(block, "Paid in instalments");

  await expect(purchase).toContainText("3 paid · count unknown");
  await expect(purchase).toContainText("€123.90");
  await expect(rowIn(block, "Subscriptions")).toHaveCount(0);
  await expect(block).not.toContainText("Stopped");

  await visit(page, "/operations");

  for (const [index, month] of PAYMENTS.entries()) {
    await expect(lineRow(page, month).locator('[data-slot="operation-purchase"]')).toHaveText(
      `Instalment ${index + 1} · NordTech`,
    );
  }

  const april = await openLine(page, "04");
  const block2 = april.getByRole("region", { name: "Purchase in instalments" });

  await expect(block2).toContainText("Instalment 2 · NordTech");
  await expect(block2).toContainText("€123.90");
  await expect(block2.getByRole("link", { name: "Instalment 2 · NordTech" })).toHaveAttribute(
    "href",
    /\/planned\?month=2026-04/,
  );
});

test("a fourth debit of 41.30 on 2026-06-15 joins the purchase by itself: 4 paid, total 165.20", async ({
  page,
  app,
  user,
}) => {
  const seeded = await signedIn(page, app, user, "purchase-fourth");

  await markUnknown(page);
  await debit(seeded, "06");
  await visit(page, JUNE);

  const block = await openBlock(page, BLOCK);
  const purchase = rowIn(block, "Paid in instalments");

  await expect(purchase).toContainText("4 paid · count unknown");
  await expect(purchase).toContainText("€165.20");

  await visit(page, "/operations");
  await expect(lineRow(page, "06").locator('[data-slot="operation-purchase"]')).toHaveText(
    "Instalment 4 · NordTech",
  );
});

test("given 4 instalments, the lines read Instalment n of 4, and after the fourth it ends", async ({
  page,
  app,
  user,
}) => {
  const seeded = await signedIn(page, app, user, "purchase-count");
  const block = await markUnknown(page);

  await giveCount(page, block, 4);
  await expect(toast(page, "NordTech: paid in 4 instalments.")).toBeVisible();
  await expect(rowIn(block, "Paid in instalments")).toContainText("3 of 4 paid");

  await visit(page, "/operations");
  await expect(lineRow(page, "05").locator('[data-slot="operation-purchase"]')).toHaveText(
    "Instalment 3 of 4 · NordTech",
  );

  // The fourth comes: the purchase is paid, and ends.
  await debit(seeded, "06");
  await visit(page, JUNE);

  const after = await openBlock(page, BLOCK);
  const purchase = rowIn(after, "Paid in instalments");

  await expect(purchase).toContainText("4 of 4 paid");
  await expect(purchase).toContainText("€165.20");
  await expect(purchase).not.toContainText("next");
  await expect(rowIn(after, "Subscriptions")).toHaveCount(0);

  await visit(page, "/operations");
  await expect(lineRow(page, "06").locator('[data-slot="operation-purchase"]')).toHaveText(
    "Instalment 4 of 4 · NordTech",
  );
});

test("a note and an invoice given on the April line show on the March and May lines and on the purchase", async ({
  page,
  app,
  user,
}) => {
  test.setTimeout(90_000);
  await signedIn(page, app, user, "purchase-note");
  await markUnknown(page);
  await visit(page, "/operations");

  const april = await openLine(page, "04");

  await april.getByRole("button", { name: "Add a note" }).click();

  const form = page.getByRole("dialog", { name: "Note" });

  await form.getByRole("textbox", { name: "Note" }).fill("27-inch monitor");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toBeHidden();
  await attach(page, april, "nordtech-invoice.pdf");
  await closeDetail(page, april);

  for (const month of ["03", "05"]) {
    await expect(lineRow(page, month).locator('[data-slot="operation-note"]')).toHaveText(
      "27-inch monitor",
    );

    const detail = await openLine(page, month);

    await expect(detail.locator('[data-slot="line-note"]')).toContainText("27-inch monitor");
    await expect(
      receipts(detail).getByRole("link", { name: "nordtech-invoice.pdf" }),
    ).toBeVisible();
    await closeDetail(page, detail);
  }
});

test("a receipt attached to the May line before the mark moves to the purchase, and back to the May line when the mark is taken back", async ({
  page,
  app,
  user,
}) => {
  test.setTimeout(90_000);
  await signedIn(page, app, user, "purchase-receipt");
  await visit(page, "/operations");

  const may = await openLine(page, "05");

  await attach(page, may, "may-ticket.pdf");
  await closeDetail(page, may);

  const block = await markUnknown(page);

  await visit(page, "/operations");

  const march = await openLine(page, "03");

  await expect(receipts(march).getByRole("link", { name: "may-ticket.pdf" })).toBeVisible();
  await expect(receipts(march).locator('[data-slot="line-receipt"]')).toHaveCount(1);
  await closeDetail(page, march);

  await visit(page, JUNE);
  await answer(await openBlock(page, BLOCK), "Take my answer back");
  await expect(toast(page, "NordTech: your answer is taken back.")).toBeVisible();
  await expect(rowIn(block, "Paid in instalments")).toHaveCount(0);

  // Each line is its own expense again: none says a purchase, and the receipt is May's alone.
  await visit(page, "/operations");
  await expect(page.locator('[data-slot="operation-purchase"]')).toHaveCount(0);

  const marchAgain = await openLine(page, "03");

  await expect(receipts(marchAgain).locator('[data-slot="line-receipt"]')).toHaveCount(0);
  await closeDetail(page, marchAgain);

  const mayAgain = await openLine(page, "05");

  await expect(receipts(mayAgain).locator('[data-slot="line-receipt"]')).toHaveCount(1);
  await expect(receipts(mayAgain).getByRole("link", { name: "may-ticket.pdf" })).toBeVisible();
});

test("March, April, May and June each still count 41.30 spent", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(120_000);

  const seeded = await signedIn(page, app, user, "purchase-figures");

  await markUnknown(page);
  await debit(seeded, "06");

  const session = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: (consent) => consent.getByRole("button", { name: "Allow read only" }).click(),
    scope: "read",
    clientId: mcpClientId,
  });

  const call = async (name: string, args: { readonly [key: string]: Schema.Json }) => {
    const result = await session.client.callTool({ name, arguments: args });
    const [text] = result.content ?? [];

    return text?.type === "text" ? text.text : "";
  };

  for (const month of ["2026-03", "2026-04", "2026-05", "2026-06"]) {
    const summary = await call("month", { action: "summary", month });

    expect(summary, month).toContain("Spent 41.30 EUR");
  }
});
