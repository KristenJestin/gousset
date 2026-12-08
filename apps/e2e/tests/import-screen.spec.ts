import type { Client } from "@modelcontextprotocol/client";
import type { Locator, Page } from "@playwright/test";

import { onPhone } from "../src/frame";
import { IMPORT_TODAY, WAITING_FILE, seedImports } from "../src/import-history";
import { importedFile, question } from "../src/import-screen";
import { animationsDone, connectMcp, expect, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #510, "How to verify": each numbered decision of the 1.0 import screen's panel
// (docs/prototypes/1.0/03-import.html) that a test can see, on the built app and a real Postgres,
// at 1440 px (chromium-desktop) and at 390 px (chromium-phone, in the full matrix). Each user is
// the test's own, with two years of invented imports (`seedImports`), read on Monday 2026-12-07.

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** One of the screen's blocks, by its title. */
const block = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });

/** Where a block is drawn. */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();

  if (box === null) {
    throw new Error("The block is not drawn.");
  }

  return box;
}

test("1. what waits for an answer comes first", async ({ page, app, user }) => {
  await seedImports(page, app, user, data, "import-one");

  const waiting = block(page, "Waiting for you");
  const imported = block(page, "Imported");

  // The file that names no account, its question and its answer beside it.
  await expect(waiting).toContainText(WAITING_FILE);
  await expect(waiting).toContainText("OFX");
  await expect(question(page, "account")).toBeVisible();
  await expect(waiting.getByRole("combobox", { name: `Account of ${WAITING_FILE}` })).toBeVisible();
  await expect(waiting.getByRole("button", { name: "Import into this account" })).toBeVisible();

  // Under the drop zone, above what was imported.
  const drop = await boxOf(page.locator('[data-slot="file-drop"]'));
  const first = await boxOf(waiting);

  expect(first.y).toBeGreaterThan(drop.y);
  expect((await boxOf(imported)).y).toBeGreaterThan(first.y);
  await animationsDone(page);
});

test("2. a finished file is one row", async ({ page, app, user, baseURL }) => {
  const { ids } = await seedImports(page, app, user, data, "import-two");

  const current = importedFile(page, "riverside-current-2026-12-07.ofx");

  await expect(current).toHaveCount(1);
  await expect(current).toContainText(
    "Current account · Dec 1 to Dec 7 · 3 new · 41 already known",
  );

  // "1 to review" a link, to that account's lines held, only where there is one.
  const review = current.getByRole("link", { name: "1 to review" });
  const href = new URL((await review.getAttribute("href")) ?? "", baseURL);

  expect(href.pathname).toBe("/operations");
  expect(href.searchParams.get("review")).toBe("true");
  expect(href.searchParams.get("account")).toBe(ids.get("Current account"));

  const card = importedFile(page, "riverside-card-2026-12-06.qif");

  await expect(card).toContainText("Deferred card · Dec 1 to Dec 6 · 5 new · 38 already known");
  await expect(card.getByRole("link")).toHaveCount(0);

  // The day it was imported, beside it on a wide screen.
  if (onPhone(page)) {
    await expect(current.getByText("today", { exact: true })).toBeHidden();
  } else {
    await expect(current.getByText("today", { exact: true })).toBeVisible();
    await expect(card.getByText("Dec 6", { exact: true })).toBeVisible();
  }

  // No summary opens under a file, no button continues to a review of nothing.
  await expect(page.getByRole("region", { name: /brought$/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Continue to the review" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continue to the review" })).toHaveCount(0);

  // Undoing it is in the row's menu.
  await current
    .getByRole("button", { name: "Actions of riverside-current-2026-12-07.ofx" })
    .click();
  await expect(page.getByRole("menuitem", { name: "Undo this import" })).toBeVisible();
  await page.keyboard.press("Escape");
  await animationsDone(page);
});

test("3. past files fold by month", async ({ page, app, user }) => {
  await seedImports(page, app, user, data, "import-three");

  const imported = block(page, "Imported");

  await expect(imported).toContainText("39 files since Jan 2025");
  // December's files are rows; each earlier month one line.
  await expect(imported.locator('[data-slot="month-separator"]')).toHaveText("December 2026");
  await expect(imported.locator('[data-slot="import-done"]')).toHaveCount(3);

  const folds = imported.locator('[data-slot="import-fold"] > button');

  await expect(folds).toHaveText([
    "November 20266 files · 58 new lines",
    "October 20265 files · 60 new lines",
    "September 20265 files · 55 new lines",
    "Earlier20 files, Jan 2025 to Aug 2026",
  ]);

  // A month opens in place, under its line, and closes again.
  const november = imported.getByRole("button", { name: /^November 2026/ });

  await expect(november).toHaveAttribute("aria-expanded", "false");
  await november.click();
  await expect(november).toHaveAttribute("aria-expanded", "true");
  await expect(imported.locator('[data-slot="import-done"]')).toHaveCount(9);
  await expect(importedFile(page, "livret-a-2026-11.ofx")).toContainText(
    "Livret A · Nov 1 to Nov 30 · 8 new · 0 already known",
  );
  await november.click();
  await expect(imported.locator('[data-slot="import-done"]')).toHaveCount(3);

  // The earlier months fold under one line, each its own.
  await imported.getByRole("button", { name: /^Earlier/ }).click();
  await expect(imported.getByRole("button", { name: /^August 2026/ })).toBeVisible();
  await expect(imported.getByRole("button", { name: /^January 2025/ })).toBeVisible();
  await imported.getByRole("button", { name: /^March 2025/ }).click();
  await expect(importedFile(page, "riverside-current-2025-03.ofx")).toContainText("10 new");
  await animationsDone(page);
});

test("4. each account says up to which day it is imported", async ({ page, app, user }) => {
  await seedImports(page, app, user, data, "import-four");

  const accounts = block(page, "Your accounts");
  const rows = accounts.locator('[data-slot="import-reach-row"]');

  await expect(accounts).toContainText("imported to");
  // Behind first, on the warning's fill; then the one up to date; then those that ask nothing.
  await expect(rows).toHaveText([
    "Livret ANov 30",
    "Deferred cardDec 6",
    "Current accountDec 7",
    "MealCardby hand",
    "Mortgageits schedule",
  ]);
  await expect(rows.nth(0).locator('[data-slot="warn-mark"]')).toHaveText("Nov 30");
  await expect(rows.nth(1).locator('[data-slot="warn-mark"]')).toHaveText("Dec 6");
  await expect(rows.nth(2).locator('[data-slot="warn-mark"]')).toHaveCount(0);
  // The account closed this month, imported to its last day, asks for nothing.
  await expect(accounts).toContainText("Old savings, closed Dec 5, asks for nothing.");

  // Beside the files on a wide screen, under them on a phone.
  const files = await boxOf(block(page, "Imported"));
  const column = await boxOf(accounts);

  if (onPhone(page)) {
    expect(column.y).toBeGreaterThan(files.y);
  } else {
    expect(column.x).toBeGreaterThan(files.x + files.width - 1);
  }

  await animationsDone(page);
});

test("the first import: the zone larger, what to know before it", async ({ page, app, user }) => {
  await seedImports(page, app, user, data, "import-first", { history: false });

  await expect(page.getByRole("heading", { name: "Drop your first statement here" })).toBeVisible();

  const steps = page.locator('[data-slot="file-drop-steps"] li');

  await expect(steps).toHaveCount(3);
  await expect(steps.nth(0)).toContainText("The formats");
  await expect(steps.nth(1)).toContainText("Its account");
  await expect(steps.nth(2)).toContainText("It stays here");
  await expect(page.getByRole("button", { name: "Choose files" })).toBeVisible();
  // Nothing else: no block of files, no column of accounts.
  await expect(block(page, "Imported")).toHaveCount(0);
  await expect(block(page, "Your accounts")).toHaveCount(0);
  await animationsDone(page);
});

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

async function listText(client: Client) {
  const result = await client.callTool({ name: "imports", arguments: { action: "list" } });
  const [first] = result.content ?? [];

  return first?.type === "text" ? first.text : "";
}

test("MCP imports list says what the import screen shows first", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  await seedImports(page, app, user, data, "import-mcp");

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const text = await listText(client);

  // The months by the day imported, as the screen folds them.
  expect(text).toContain(
    "Imported by month: 2026-12: 3 files, 9 new lines; 2026-11: 6 files, 58 new lines; 2026-10: 5 files, 60 new lines; 2026-09: 5 files, 55 new lines;",
  );
  expect(text).toContain(`Waiting for the user: 1 file: ${WAITING_FILE}.`);
  // The door reads today from the server's clock, after the screen's Monday: Livret A, imported
  // to Nov 30, is behind whatever the run's day.
  expect(IMPORT_TODAY < new Date().toISOString().slice(0, 10)).toBe(true);
  expect(text).toContain("- Livret A: imported to 2026-11-30, behind.");
  expect(text).toContain("- Mortgage: kept by its schedule, asks for no statement.");
  expect(text).toContain("- MealCard: kept by hand, asks for no statement.");
});
