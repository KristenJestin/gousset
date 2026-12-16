import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { createDemoUser, DEMO_EMAIL, demoEmailOf } from "@gousset/auth/demo-user";
import { LANGUAGE_COOKIE, Today, enterHandPrice, handPricesLayer } from "@gousset/core";
import { createDb } from "@gousset/db";
import { security } from "@gousset/db/schema/investments";
import { account, statementImport } from "@gousset/db/schema/ledger";
import { exampleStatement, madeUpMonth, madeUpUnitPrice } from "@gousset/fixture";
import type { Statement } from "@gousset/fixture";
import type { Browser, Locator, Page } from "@playwright/test";
import { eq, sql } from "drizzle-orm";
import { Effect, Layer, Schema } from "effect";

import { signIn } from "../src/auth";
import type { TestUser } from "../src/auth";
import { DAY_COOKIE } from "../src/clock";
import { databaseUrl } from "../src/database";
import { detailAtRest } from "../src/frame";
import { importsOn, statementFile } from "../src/imports";
import { SKELETON, animationsDone, connectMcp, expect, fixDay, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";
import { transcriptHtml } from "./transcript";
import type { Step } from "./transcript";

// The README's screenshots (#581): the demonstration user of `packages/auth/src/demo.ts`, filled
// with the invented data of `packages/fixture`, on the built app, in dark mode at 1440 × 900.
// Every day is fixed, so that a second run draws the same pictures: the demonstration user is made
// on Tuesday 24 November 2026, and the screens are read on Friday the 27th, once the current
// account's statement to that day is imported (two new lines, the rest already known). Every name
// and amount on screen is invented.
//
// Each screen is drawn twice (#585): in English into `docs/images/`, and in French into
// `docs/images/fr/`, by a second demonstration user made in French (its default categories in
// French, `demoEmailOf("fr")`) whose browser chose French as the settings page does (the language
// cookie) and speaks it (`Accept-Language`). Then a real MCP client, signed in as each, does what
// an agent does for the month's review, and the calls with the server's own answers are drawn as
// `agent.png` (`./transcript.ts`). The MCP tools answer in English: the French transcript's labels
// are French, its answers the server's English, with the user's French category names.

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

const PREVIEW_SVG = fileURLToPath(new URL("../../../brand/social-preview.svg", import.meta.url));

/** The languages the pictures are drawn in: the user's interface and categories. */
type Language = "en" | "fr";

/** What the scene waits for or types, in each language, as the app and the user's set write it. */
const WORDS = {
  en: {
    operations: "Operations",
    oneExpense: "One expense, counted once",
    positions: "Positions of Northbank PEA",
    added: "2 new",
    groceries: "Groceries",
    restaurants: "Eating out > Restaurants",
    steps: ["Month", "Review", "Classify", "Rule"],
  },
  fr: {
    operations: "Opérations",
    oneExpense: "Une seule dépense, comptée une fois",
    positions: "Positions de Northbank PEA",
    added: "2 nouvelles",
    groceries: "Courses",
    restaurants: "Sorties au restaurant > Restaurants",
    steps: ["Mois", "Revue", "Classement", "Règle"],
  },
} as const;

/** Where a language's pictures go: English in `OUT`, any other in its own folder there. */
const outOf = (language: Language) => (language === "en" ? OUT : join(OUT, language));

/** The line the agent classifies, then makes a rule of. */
const AGENT_LINE = "MEALCARD LITTLE BISTRO";

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** Makes the demonstration user as `gousset demo` does, on `MADE_ON`, in `language`: their id. */
async function makeDemoUser(database: string, language: Language): Promise<string> {
  const db = createDb({ DATABASE_URL: databaseUrl(database) });

  try {
    const made = await Effect.runPromise(createDemoUser(db, MADE_ON, PASSWORD, language));

    expect(made.status).toBe("created");
  } finally {
    await db.$client.end();
  }

  return data.ownerOf(demoEmailOf(language));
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

/**
 * Once the screen has loaded, its fonts drawn and nothing moving, the viewport (or the whole page)
 * as `<name>.png` in `folder`.
 */
async function capture(page: Page, folder: string, name: string, fullPage = false): Promise<void> {
  await expect(page.locator(SKELETON)).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await animationsDone(page);
  await page.screenshot({
    path: join(folder, `${name}.png`),
    animations: "disabled",
    caret: "hide",
    fullPage,
  });
}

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

/** The demonstration user of `language`, made, filled to `TODAY` and signed in on `page`. */
async function demoUserOn(page: Page, database: string, baseURL: string, language: Language) {
  const owner = await makeDemoUser(database, language);

  await importToToday(owner);
  await importedInTheMorning(owner);
  await pricedByHand(owner);

  const demo = await signIn(baseURL, {
    name: "Demo",
    email: demoEmailOf(language),
    password: PASSWORD,
    cookies: [],
  });

  await page.context().addCookies([
    ...demo.cookies,
    // The language the user chose, as the settings page keeps it.
    { name: LANGUAGE_COOKIE, value: language, url: baseURL },
  ]);
  await fixDay(page, TODAY);

  return demo;
}

/** The five screens, in the language of the user signed in on `page`. */
async function screens(page: Page, language: Language): Promise<void> {
  const words = WORDS[language];
  const folder = outOf(language);
  const rows = () => page.getByRole("list", { name: words.operations }).getByRole("listitem");

  mkdirSync(folder, { recursive: true });

  // 1. The month: its four totals and its categories against their benchmarks, which take a
  // taller window than the other screens.
  await page.setViewportSize({ width: 1440, height: 1400 });
  await visit(page, "/");
  await expect(page.locator('[data-slot="month-figure"][data-role="spent"]')).toBeVisible();
  await capture(page, folder, "month");
  await page.setViewportSize({ width: 1440, height: 900 });

  // 2. The review: the lines to review, a grocer's payment open, whose merchant's default category
  // Gousset proposes to keep (`madeUpMerchantDefaults`).
  await operations(page, "/operations?review=true");
  await openRow(page, rows().filter({ hasText: "CB CORNER GROCER RIVERTON" }).first());
  await expect(page.locator('[data-slot="review-proposal"]').first()).toContainText(
    words.groceries,
  );
  await capture(page, folder, "review");

  // 3. Groceries paid with the meal card and the bank card: one expense, counted once.
  await operations(page, "/operations?q=greenmarket");

  const paidInTwo = await openRow(
    page,
    rows()
      .filter({ hasText: "CB GREENMARKET RIVERTON" })
      .filter({ hasText: /43[.,]40/ }),
  );

  await expect(
    paidInTwo.getByRole("region", { name: words.oneExpense }).locator('[data-slot="expense-part"]'),
  ).toHaveCount(2);
  await capture(page, folder, "expense");

  // 4. The import of the current account's statement: two new lines, the rest already known.
  await visit(page, "/import");
  await expect(
    page
      .locator('[data-slot="import-done"]')
      .filter({ hasText: "riverside-current-2026-11-27.ofx" }),
  ).toContainText(words.added);
  await capture(page, folder, "import");

  // 5. The PEA: its value at the prices entered by hand, what was put in, the gain, its positions,
  // both in sight.
  await page.setViewportSize({ width: 1440, height: 1040 });
  await visit(page, "/investments");
  await expect(page.getByRole("table", { name: words.positions })).toBeVisible();
  await capture(page, folder, "investments");
  await page.setViewportSize({ width: 1440, height: 900 });
}

/** A call the server wrote in its answer after `lead`, as JSON, on the rest of that line. */
const Written = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));

function callAfter(text: string, lead: string) {
  const at = text.indexOf(lead);

  expect(at, text).toBeGreaterThan(-1);

  return Schema.decodeUnknownSync(Written)(text.slice(at + lead.length).split("\n")[0] ?? "");
}

/**
 * What an agent does for the month's review, through a real MCP client signed in as `demo` (the
 * consent given in a browser context of its own, in English): reads the month, lists the lines to
 * review, classifies one, and makes the rule the server proposes for lines like it. Each call and
 * the server's answer, as the client read it, is drawn on `page` as `agent.png`.
 */
async function agent(
  page: Page,
  browser: Browser,
  baseURL: string,
  clientId: string,
  demo: TestUser,
  language: Language,
): Promise<void> {
  const words = WORDS[language];
  const [monthStep, reviewStep, classifyStep, ruleStep] = words.steps;
  // In English whatever the picture's language: the consent page's buttons are found by name.
  const context = await browser.newContext({ baseURL, locale: "en-US" });
  const consentPage = await context.newPage();
  const steps: Array<Step> = [];

  await context.addCookies([...demo.cookies]);

  try {
    const { client } = await connectMcp({
      baseURL,
      page: consentPage,
      consent: (consent) => consent.getByRole("button", { name: "Allow read and write" }).click(),
      scope: "read write",
      clientId,
      // The server reads the scene's day, as the pages do.
      headers: { Cookie: `${DAY_COOKIE}=${TODAY}` },
    });

    /** Calls a tool; its answer is drawn down to the first line `shownTo` finds, or `lines`. */
    const call = async (
      label: string,
      step: Omit<Step, "label" | "answer">,
      shownTo?: (row: string) => boolean,
    ) => {
      const result = await client.callTool({ name: step.tool, arguments: step.args });
      const [first] = result.content ?? [];
      const answer = first?.type === "text" ? first.text : "";

      expect(result.isError === true, answer).toBe(false);

      const at = shownTo === undefined ? -1 : answer.split("\n").findIndex(shownTo);

      steps.push({ ...step, label, answer, lines: at === -1 ? step.lines : at + 1 });

      return answer;
    };

    await call(monthStep, { tool: "month", args: { action: "summary" }, lines: 14 });

    // The list is drawn down to the line the agent classifies.
    const isAgentLine = (row: string) => row.includes(`"${AGENT_LINE}": `);

    const listed = await call(
      reviewStep,
      { tool: "review", args: { action: "list" }, lines: 8 },
      isAgentLine,
    );

    const line = /; line: (\S+);/.exec(listed.split("\n").find(isAgentLine) ?? "")?.[1];

    expect(line, listed).toBeDefined();

    const corrected = await call(classifyStep, {
      tool: "review",
      args: { action: "correct", line: line ?? "", category: words.restaurants },
      lines: 4,
    });

    const rule = callAfter(corrected, "propose this rule to the user: rules ");

    await call(ruleStep, { tool: "rules", args: rule, lines: 6 });
    await client.close();
  } finally {
    await context.close();
  }

  const stylesheets = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'), (link) => {
      return link.href;
    }),
  );

  // Served at an address of the app's own, with no Content-Security-Policy: the app's would refuse
  // the page's own style, and its fonts load from the same origin.
  const address = new URL("/readme-agent-transcript", baseURL).toString();
  const html = transcriptHtml({ language, stylesheets, steps });

  await page.route(address, (route) => route.fulfill({ contentType: "text/html", body: html }));
  await page.goto(address);
  await page.unroute(address);
  await page.evaluate(async () => {
    await document.fonts.load('13px "Geist Variable"');
    await document.fonts.ready;
  });
  await capture(page, outOf(language), "agent", true);
  // The harness checks the screen a test ends on: the app's, not the drawing.
  await visit(page, "/");
}

test("the README's screenshots", async ({ page, app, user, browser, mcpClientId }) => {
  test.setTimeout(300_000);
  // The administrator, signed up first as on any installation, is not the one on screen.
  expect(user.email).not.toBe(DEMO_EMAIL);

  const demo = await demoUserOn(page, app.database, app.baseURL, "en");

  await screens(page, "en");
  await agent(page, browser, app.baseURL, mcpClientId, demo, "en");
});

test.describe("in French", () => {
  // A French browser: its `Accept-Language`, its formats.
  test.use({ locale: "fr-FR" });

  test("the README's screenshots in French", async ({ page, app, user, browser, mcpClientId }) => {
    test.setTimeout(300_000);
    expect(user.email).not.toBe(demoEmailOf("fr"));

    const demo = await demoUserOn(page, app.database, app.baseURL, "fr");

    await screens(page, "fr");
    await agent(page, browser, app.baseURL, mcpClientId, demo, "fr");
  });
});

test("the social preview", async ({ page }) => {
  // The drawing alone, at GitHub's size: its text is set in the Geist it embeds.
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.setContent(
    `<html><body style="margin:0">${readFileSync(PREVIEW_SVG, "utf8")}</body></html>`,
  );
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  mkdirSync(PREVIEW_OUT, { recursive: true });

  const drawing = page.locator("svg");

  expect(await drawing.boundingBox()).toEqual({ x: 0, y: 0, width: 1280, height: 640 });
  await drawing.screenshot({ path: join(PREVIEW_OUT, "social-preview.png") });
});
