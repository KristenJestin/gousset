import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { createDemoUser, DEMO_EMAIL } from "@gousset/auth/demo-user";
import { Today, enterHandPrice, handPricesLayer } from "@gousset/core";
import { createDb } from "@gousset/db";
import { security } from "@gousset/db/schema/investments";
import { account, statementImport } from "@gousset/db/schema/ledger";
import { exampleStatement, madeUpMonth, madeUpUnitPrice } from "@gousset/fixture";
import type { Statement } from "@gousset/fixture";
import type { Locator, Page } from "@playwright/test";
import { eq, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { signIn } from "../src/auth";
import { databaseUrl } from "../src/database";
import { detailAtRest } from "../src/frame";
import { importsOn, statementFile } from "../src/imports";
import { SKELETON, animationsDone, expect, fixDay, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// The README's screenshots (#581): the demonstration user of `packages/auth/src/demo.ts`, filled
// with the invented data of `packages/fixture`, on the built app, in dark mode at 1440 × 900.
// Every day is fixed, so that a second run draws the same pictures: the demonstration user is made
// on Tuesday 24 November 2026, and the screens are read on Friday the 27th, once the current
// account's statement to that day is imported (two new lines, the rest already known). Every name
// and amount on screen is invented.

/** The day the demonstration user is made: their statements stop there. */
const MADE_ON = "2026-11-24";

/** The day the screens are read, on both clocks. */
const TODAY = "2026-11-27";

/** The demonstration user's password, for this run's throwaway database only. */
const PASSWORD = "readme-captures-only";

/** Where the pictures go: `docs/images/`, or the folder `run.sh` names. */
const OUT =
  process.env.README_CAPTURES_OUT ??
  fileURLToPath(new URL("../../../docs/images/", import.meta.url));

/** Where the social preview's rendering goes: `brand/png/`, or the folder `run.sh` names. */
const PREVIEW_OUT =
  process.env.README_PREVIEW_OUT ?? fileURLToPath(new URL("../../../brand/png/", import.meta.url));

/** The social preview in each language: the drawing and the picture it is rendered to. */
const PREVIEWS = ["social-preview", "social-preview-fr"];

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** Makes the demonstration user as `gousset demo` does, on `MADE_ON`: their id. */
async function makeDemoUser(database: string): Promise<string> {
  const db = createDb({ DATABASE_URL: databaseUrl(database) });

  try {
    const made = await Effect.runPromise(createDemoUser(db, MADE_ON, PASSWORD));

    expect(made.status).toBe("created");
  } finally {
    await db.$client.end();
  }

  return data.ownerOf(DEMO_EMAIL);
}

/**
 * The current account's statement of November up to `TODAY`, as Riverside Bank writes it, the
 * lines' references the seed's: what was imported on `MADE_ON` is already known.
 */
function currentAccountStatement(): Statement {
  const months = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10"];

  const earlier = months
    .flatMap((month) => madeUpMonth(month).lines)
    .filter((line) => line.accountId === "current");

  const november = madeUpMonth(TODAY.slice(0, 7)).lines.filter(
    (line) => line.accountId === "current" && line.bookedOn <= TODAY,
  );

  return {
    bank: { ...exampleStatement.bank, name: "Riverside Bank" },
    account: { ...exampleStatement.account, number: "current", currency: "EUR" },
    from: "2026-11-01",
    to: TODAY,
    // The seed's opening balance of the current account, and every month since.
    openingBalanceMinor: earlier.reduce((sum, line) => sum + line.amountMinor, 184_250),
    lines: november.map((line) => ({
      bookedOn: line.bookedOn,
      amountMinor: line.amountMinor,
      label: line.label,
      reference: line.id,
    })),
  };
}

/** Imports the statement into the current account, as the import's job does. */
async function importToToday(owner: string): Promise<void> {
  const [current] = await data.asUser(owner, (transaction) =>
    transaction.select({ id: account.id }).from(account).where(eq(account.name, "Current account")),
  );

  const done = await importsOn(data).importFile(
    owner,
    current?.id ?? null,
    statementFile("ofx", currentAccountStatement(), "riverside-current-2026-11-27.ofx"),
  );

  expect(done.status).toBe("done");
}

/**
 * Each import was made the morning of its last day, at 09:00 in Paris, rather than when this run
 * wrote it: the import screen shows when.
 */
async function importedInTheMorning(owner: string): Promise<void> {
  await data.asUser(owner, (transaction) =>
    transaction.update(statementImport).set({
      createdAt: sql`(${statementImport.periodTo} + time '09:00') at time zone 'Europe/Paris'`,
      finishedAt: sql`(${statementImport.periodTo} + time '09:00') at time zone 'Europe/Paris'`,
    }),
  );
}

/** Each ETF of the PEA priced by hand on `TODAY`, at the fixture's price of the month. */
async function pricedByHand(owner: string): Promise<void> {
  const securities = await data.asUser(owner, (transaction) =>
    transaction.select({ id: security.id, isin: security.isin }).from(security),
  );

  // The fixture's securities all have their ISIN.
  const priced = securities.flatMap((each) =>
    each.isin === null ? [] : [{ ...each, isin: each.isin }],
  );

  const month = TODAY.slice(0, 7);

  for (const each of priced) {
    await Effect.runPromise(
      enterHandPrice(owner, each.id, { day: TODAY, price: madeUpUnitPrice(each.isin, month) }).pipe(
        Effect.provide(handPricesLayer.pipe(Layer.provide(data.layer))),
        Effect.provideService(Today, { day: Effect.succeed(TODAY) }),
      ),
    );
  }
}

/** Once the screen has loaded, its fonts drawn and nothing moving, the viewport as `<name>.png`. */
async function capture(page: Page, name: string): Promise<void> {
  await expect(page.locator(SKELETON)).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await animationsDone(page);
  await page.screenshot({
    path: join(OUT, `${name}.png`),
    animations: "disabled",
    caret: "hide",
  });
}

const operationRows = (page: Page) =>
  page.getByRole("list", { name: "Operations" }).getByRole("listitem");

/** The operations list, once the browser places its rows itself. */
async function operations(page: Page, path: string): Promise<void> {
  await visit(page, path);
  await expect(page.locator('[data-slot="operation-row"][style*="top"]').first()).toBeAttached();
}

/** Opens a row of the list: its detail, once it stands still. */
async function openRow(page: Page, row: Locator): Promise<Locator> {
  await row.getByRole("button").first().click();

  const detail = page.getByRole("dialog").first();

  await expect(detail).toBeVisible();
  await detailAtRest(detail);

  return detail;
}

test("the README's screenshots", async ({ page, app, user }) => {
  test.setTimeout(240_000);
  // The administrator, signed up first as on any installation, is not the one on screen.
  expect(user.email).not.toBe(DEMO_EMAIL);

  mkdirSync(OUT, { recursive: true });

  const owner = await makeDemoUser(app.database);

  await importToToday(owner);
  await importedInTheMorning(owner);
  await pricedByHand(owner);

  const demo = await signIn(app.baseURL, {
    name: "Demo",
    email: DEMO_EMAIL,
    password: PASSWORD,
    cookies: [],
  });

  await page.context().addCookies([...demo.cookies]);
  await fixDay(page, TODAY);

  // 1. The month: its four totals and its categories against their benchmarks, which take a
  // taller window than the other screens.
  await page.setViewportSize({ width: 1440, height: 1400 });
  await visit(page, "/");
  await expect(page.locator('[data-slot="month-figure"][data-role="spent"]')).toBeVisible();
  await capture(page, "month");
  await page.setViewportSize({ width: 1440, height: 900 });

  // 2. The review: the lines to review, the refund that came in open with its proposal.
  await operations(page, "/operations?review=true");
  await openRow(page, operationRows(page).filter({ hasText: "SEPA TRF PERKSHUB REFUND" }).first());
  await expect(page.locator('[data-slot="review-proposal"]').first()).toBeVisible();
  await capture(page, "review");

  // 3. Groceries paid with the meal card and the bank card: one expense, counted once.
  await operations(page, "/operations?q=greenmarket");

  const paidInTwo = await openRow(
    page,
    operationRows(page).filter({ hasText: "CB GREENMARKET RIVERTON" }).filter({ hasText: "43.40" }),
  );

  await expect(
    paidInTwo
      .getByRole("region", { name: "One expense, counted once" })
      .locator('[data-slot="expense-part"]'),
  ).toHaveCount(2);
  await capture(page, "expense");

  // 4. The import of the current account's statement: two new lines, the rest already known.
  await visit(page, "/import");
  await expect(
    page
      .locator('[data-slot="import-done"]')
      .filter({ hasText: "riverside-current-2026-11-27.ofx" }),
  ).toContainText("2 new");
  await capture(page, "import");

  // 5. The PEA: its value at the prices entered by hand, what was put in, the gain, its positions,
  // both in sight.
  await page.setViewportSize({ width: 1440, height: 1040 });
  await visit(page, "/investments");
  await expect(page.getByRole("table", { name: "Positions of Northbank PEA" })).toBeVisible();
  await capture(page, "investments");
});

for (const name of PREVIEWS) {
  test(`the ${name}`, async ({ page }) => {
    // The drawing alone, at GitHub's size: its text is set in the Geist it embeds.
    await page.setViewportSize({ width: 1280, height: 640 });
    await page.setContent(
      `<html><body style="margin:0">${readFileSync(
        fileURLToPath(new URL(`../../../brand/${name}.svg`, import.meta.url)),
        "utf8",
      )}</body></html>`,
    );
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    mkdirSync(PREVIEW_OUT, { recursive: true });

    const drawing = page.locator("svg");

    expect(await drawing.boundingBox()).toEqual({ x: 0, y: 0, width: 1280, height: 640 });
    await drawing.screenshot({ path: join(PREVIEW_OUT, `${name}.png`) });
  });
}
