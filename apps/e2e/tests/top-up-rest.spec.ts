import type { Page } from "@playwright/test";
import {
  DatabaseLineStore,
  Today,
  lineMerchant,
  merchantsLayer,
  searchLines,
  showLine,
  showMerchant,
} from "@gousset/core";
import type { LineStore, Merchants } from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";
import { account, merchant, statementLine } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import type { StatementLine } from "@gousset/fixture";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { addUser, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #417, "How to verify": a meal card's top-up on the bank card, matched into the purchase's
// expense (#28), reads as paid to the shop. On 6 May the user pays 57.30 EUR at Riverside Market:
// 19.00 EUR from the meal card, the rest charged by its issuer, MealPass, to the bank card two days
// later. Statements are imported as the import job runs them, recognising their merchants and
// matching the top-up at their end. Each test has a user of its own. Every shop, issuer, amount
// and label is invented.

const TODAY = "2026-11-30";

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

type Services = Merchants | LineStore | UserData;

const run = <A, E>(effect: Effect.Effect<A, E, Services>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(merchantsLayer, DatabaseLineStore, data.layer).pipe(
          Layer.provide(data.layer),
        ),
      ),
      Effect.provideService(Today, { day: Effect.succeed(TODAY) }),
    ),
  );

/** Imports these lines into the account, as the import job runs them. */
async function importInto(
  owner: string,
  accountId: string,
  name: string,
  lines: ReadonlyArray<StatementLine>,
) {
  const done = await imports.importFile(
    owner,
    accountId,
    statementFile(
      "ofx",
      { ...exampleStatement, from: "2026-05-01", to: "2026-05-31", lines: [...lines] },
      `${name}.ofx`,
    ),
  );

  expect(done.status, name).toBe("done");
}

/** The line of the account with this label. */
async function lineOf(owner: string, label: string): Promise<string> {
  const [found] = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: statementLine.id })
      .from(statementLine)
      .where(eq(statementLine.label, label)),
  );

  if (found === undefined) {
    throw new Error(`The line ${label} was not imported.`);
  }

  return found.id;
}

const PURCHASE = "RIVERSIDE MARKET";
const REST = "CARTE 07/05 MEALPASS PARIS";

/**
 * A user of the test's own with a MealPass meal card and a current account: the card's credit and
 * the purchase at Riverside Market, then the issuer's charge of the rest on the current account.
 */
async function withTopUp(app: { baseURL: string }, admin: TestUser, local: string) {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const institutionId = await data.institutionId(owner, "MealPass");

  const [card] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(account)
      .values({
        userId: owner,
        name: "Meal card",
        kind: "benefit",
        currency: "EUR",
        institutionId,
      })
      .returning({ id: account.id }),
  );

  if (card === undefined) {
    throw new Error("The meal card was not created.");
  }

  await importInto(owner, card.id, `${local}-card`, [
    { bookedOn: "2026-05-04", amountMinor: 1900, label: "MEALPASS CREDIT", reference: "MC1" },
    { bookedOn: "2026-05-06", amountMinor: -1900, label: PURCHASE, reference: "MC2" },
  ]);

  const current = await imports.createAccount(owner, "Everyday");

  await importInto(owner, current, `${local}-current`, [
    { bookedOn: "2026-05-08", amountMinor: -3830, label: REST, reference: "CA1" },
  ]);

  return { person, owner };
}

test("the invented top-up line reads with merchant Riverside Market; Riverside Market's lines include it, and its total is 57.30 EUR", async ({
  app,
  user,
}) => {
  const { owner } = await withTopUp(app, user, "top-up-rest-core");
  const purchase = await lineOf(owner, PURCHASE);
  const rest = await lineOf(owner, REST);

  // The bank line names the issuer, but its merchant is the shop's, with the purchase it ends.
  expect((await run(lineMerchant(owner, rest))).merchant?.name).toBe("Riverside Market");

  const shown = await run(showLine(owner, rest));

  expect(shown.merchant?.name).toBe("Riverside Market");
  expect(shown.restOf).toMatchObject({
    lineId: purchase,
    bookedOn: "2026-05-06",
    merchant: { name: "Riverside Market" },
  });

  const listed = await run(searchLines(owner));

  expect(listed.lines.find((line) => line.id === rest)?.merchant?.name).toBe("Riverside Market");
  // The purchase itself is no top-up.
  expect(listed.lines.find((line) => line.id === purchase)?.restOf).toBeNull();

  // Riverside Market's page counts both payments of the expense: 19.00 + 38.30.
  const [shop] = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: merchant.id })
      .from(merchant)
      .where(eq(merchant.name, "Riverside Market")),
  );

  const detail = await run(showMerchant(owner, shop?.id ?? ""));

  expect(detail.lines.map((line) => line.id).toSorted()).toEqual([purchase, rest].toSorted());
  expect(detail.lineCount).toBe(2);
  expect(detail.lines.reduce((total, line) => total + line.amount.minor, 0)).toBe(-5730);
});

const operations = (page: Page) => page.getByRole("list", { name: "Operations" });

test("the list shows the top-up line as the rest of the Riverside Market purchase of 6 May", async ({
  page,
  app,
  user,
}) => {
  const { person } = await withTopUp(app, user, "top-up-rest-list");

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
  await visit(page, "/operations");

  const row = operations(page).getByRole("listitem").filter({ hasText: REST });

  await expect(row).toContainText("Rest of Riverside Market, May 6");

  // Its detail says it too, and names the shop as who was paid.
  await row.getByRole("button").click();

  const detail = page.locator('[data-slot="line-detail"]');

  await expect(detail.locator('[data-slot="line-rest-of"]')).toHaveText(
    "Rest of Riverside Market, May 6",
  );
  await expect(detail.locator('[data-slot="line-merchant"]')).toContainText("Riverside Market");
});
