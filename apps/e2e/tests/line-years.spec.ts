import { LANGUAGE_COOKIE } from "@gousset/core";
import { account, statementLine } from "@gousset/db/schema/ledger";
import type { Locator, Page } from "@playwright/test";

import type { TestUser } from "../src/auth";
import { addUser, expect, fixDay, personOfItsOwn, test, unfoldLines, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #288, "How to verify": a line's date shows its year when it is not the current one, so that
// lines of different years do not look alike on a list over several years. Isaure has one old
// savings account, its lines over 2024 and 2026, seen on 2026-11-27. Every name and amount is
// invented; no label holds a year, so that a year in a row is the date's.

const TODAY = "2026-11-27";

const ACCOUNT = "Old savings book";

/** Newest first, as the lists order them. */
const LINES = [
  { bookedOn: "2026-11-08", amountMinor: 5000, label: "SAVINGS DEPOSIT AUTUMN" },
  { bookedOn: "2026-01-23", amountMinor: 5000, label: "SAVINGS DEPOSIT WINTER" },
  { bookedOn: "2024-12-31", amountMinor: 1234, label: "SAVINGS INTEREST YEAR END" },
  { bookedOn: "2024-01-23", amountMinor: 5000, label: "SAVINGS DEPOSIT FIRST" },
] as const;

let data: ReturnType<typeof openUserData>;
let isaure: TestUser;
let accountId = "";

test.beforeAll(async ({ app, user }) => {
  data = openUserData(app.database);
  isaure = await addUser(app.baseURL, user, personOfItsOwn("isaure"));

  const owner = await data.ownerOf(isaure.email);
  const riverside = await data.institutionId(owner, "Riverside Bank");

  accountId = await data.asUser(owner, async (each) => {
    const [created] = await each
      .insert(account)
      .values({
        userId: owner,
        name: ACCOUNT,
        institutionId: riverside,
        kind: "savings",
        currency: "EUR",
      })
      .returning({ id: account.id });

    if (created === undefined) {
      throw new Error("The account was not created.");
    }

    await each.insert(statementLine).values(
      LINES.map((line) => ({
        userId: owner,
        accountId: created.id,
        source: "manual" as const,
        bookedOn: line.bookedOn,
        amountMinor: line.amountMinor,
        label: line.label,
      })),
    );

    return created.id;
  });
});

test.afterAll(async () => {
  await data.close();
});

/** The page, signed in as Isaure, on the fixed day, in `language`. */
async function signedIn(page: Page, baseURL: string, language: "en" | "fr"): Promise<void> {
  const chosen = { name: LANGUAGE_COOKIE, value: language, url: baseURL };

  await page.context().addCookies([...isaure.cookies, chosen]);
  await fixDay(page, TODAY);
}

/** A month's separator as the server writes it, over the first line of 2024 (#456). */
const SEPARATOR_MARKUP = /data-slot="month-separator"[^>]*>December 2024</g;

/** Every month of the lines, with its year in 2024 only. */
const SEPARATORS = ["November", "January", "December 2024", "January 2024"];

const operationRow = (page: Page, label: string) =>
  page.locator('[data-slot="operation-row"]').filter({ hasText: label });

const accountLine = (page: Page, label: string) =>
  page.locator('[data-slot="account-months"] li').filter({ hasText: label });

/** The date of a row: on one line, never cut, whatever the width. */
async function expectDay(day: Locator, text: string): Promise<void> {
  await expect(day).toHaveText(text);

  const fits = await day.evaluate((element) => {
    const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);

    return (
      element.scrollWidth <= element.clientWidth &&
      element.getBoundingClientRect().height <= lineHeight
    );
  });

  expect(fits, `"${text}" holds in its column, on one line`).toBe(true);
}

test("lines of 2026 and 2024 in one list on 2026-11-27: the 2024 ones show 2024, the 2026 ones do not", async ({
  page,
  app,
}) => {
  await signedIn(page, app.baseURL, "en");
  await visit(page, "/operations");

  const day = (label: string) => operationRow(page, label).locator('[data-slot="operation-day"]');

  await expectDay(day("SAVINGS DEPOSIT AUTUMN"), "Nov 8");
  await expectDay(day("SAVINGS DEPOSIT WINTER"), "Jan 23");
  await expectDay(day("SAVINGS INTEREST YEAR END"), "Dec 31, 2024");
  await expectDay(day("SAVINGS DEPOSIT FIRST"), "Jan 23, 2024");
  await expect(operationRow(page, "SAVINGS DEPOSIT WINTER")).not.toContainText("2026");
  await expect(operationRow(page, "SAVINGS DEPOSIT FIRST")).toContainText("2024");

  // An account's lines, the same (#509: a savings account's are folded by year, 2024's opened).
  await visit(page, `/accounts/${accountId}`);
  await unfoldLines(page);

  const lineDay = (label: string) =>
    accountLine(page, label).locator('[data-slot="account-month-day"]');

  await expectDay(lineDay("SAVINGS DEPOSIT AUTUMN"), "Nov 8");
  await expectDay(lineDay("SAVINGS DEPOSIT WINTER"), "Jan 23");
  await expectDay(lineDay("SAVINGS DEPOSIT FIRST"), "Jan 23, 2024");
  await expect(accountLine(page, "SAVINGS DEPOSIT WINTER")).not.toContainText("2026");
});

test("a separator drawn by the server says where a list enters 2024", async ({ page, app }) => {
  await signedIn(page, app.baseURL, "en");

  // In the server's markup, before any script: over the first line of 2024.
  const markup = await (await page.request.get("/operations")).text();

  expect(markup.match(SEPARATOR_MARKUP)?.length).toBe(1);

  await visit(page, "/operations");

  const separators = page.locator('[data-slot="month-separator"]');

  const firstOf2024 = operationRow(page, "SAVINGS INTEREST YEAR END");

  await expect(separators).toHaveText(SEPARATORS);
  await expect(firstOf2024.locator('[data-slot="month-separator"]')).toHaveText("December 2024");
  await expect(page.locator('[data-slot="operation-row"]')).toHaveCount(LINES.length);

  // An account's page (#509, decision 5): a savings account's lines fold by year, each saying it.
  await visit(page, `/accounts/${accountId}`);
  await expect(page.locator('[data-slot="account-month"] h3')).toHaveText([/^2026/u, /^2024/u]);
});

test("in French, a day of another year shows its year", async ({ page, app }) => {
  await signedIn(page, app.baseURL, "fr");
  await visit(page, "/operations");

  const day = (label: string) => operationRow(page, label).locator('[data-slot="operation-day"]');

  await expectDay(day("SAVINGS DEPOSIT WINTER"), "23 janv.");
  await expectDay(day("SAVINGS DEPOSIT FIRST"), "23 janv. 2024");
  await expectDay(day("SAVINGS INTEREST YEAR END"), "31 déc. 2024");
});
