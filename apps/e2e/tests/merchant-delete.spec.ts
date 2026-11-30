import type { Locator, Page } from "@playwright/test";
import { rule } from "@gousset/db/schema/ledger";
import { paypalSubscription } from "@gousset/fixture";

import type { TestUser } from "../src/auth";
import { exampleDeposits } from "../src/example-deposit";
import { onPhone, sheetAtRest } from "../src/frame";
import { importsOn } from "../src/imports";
import { animationsDone, expect, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #333, "How to verify", in the browser: "Example Deposit", a merchant an import made before
// #290 of PayPal's deposit type, is deleted from its page (`../src/example-deposit`). Its lines
// keep their category and have no merchant; a new import of the same row type makes no merchant
// of it again. A merchant a rule names is refused, with the rules that name it. The MCP scenarios
// are merchant-delete-mcp.spec.ts. Each test has a user of its own, of a first name of its own.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;
let deposits: ReturnType<typeof exampleDeposits>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
  deposits = exampleDeposits(data, imports);
});

test.afterAll(async () => {
  await data.close();
});

/** The merchant's page, signed in as `person`. */
async function openMerchant(page: Page, person: TestUser, merchantId: string) {
  await page.context().addCookies([...person.cookies]);
  await visit(page, `/settings/merchants/${merchantId}`);
  await expect(
    page.getByRole("heading", { level: 2, name: "Example Deposit", exact: true }),
  ).toBeVisible();
}

const asked = (page: Page) => page.getByRole("alertdialog", { name: "Delete Example Deposit?" });

const deleteButton = (within: Page | Locator) =>
  within.getByRole("button", { name: "Delete", exact: true });

/** The merchant and its cleaned label, as long as it is not deleted. */
const ITS_OWN = "Example Deposit: DEPOT SUR CARTE STANDARD";

test('a merchant "Example Deposit" made from a PayPal type with 3 lines is deleted from its page: its lines show no merchant, keep their category, and a new import of the same row type leaves the new line without a merchant', async ({
  page,
  app,
  user,
}) => {
  const philippa = await deposits.depositor(app.baseURL, user, "philippa");
  const { owner, categoryId } = philippa;

  await openMerchant(page, philippa.person, philippa.merchantId);
  await deleteButton(page).click();
  await sheetAtRest(asked(page));

  // It says how many lines it holds, and that they will have no merchant.
  await expect(asked(page)).toContainText(
    "Its 3 lines will have no merchant and keep their category.",
  );
  await expect(asked(page)).toContainText(
    "a new line of one of them that names a shop will make one again.",
  );

  // Cancelled, it stays.
  await asked(page).getByRole("button", { name: "Cancel" }).click();
  await expect(asked(page)).toBeHidden();
  expect(await deposits.merchantsOf(owner)).toEqual([ITS_OWN]);

  // Confirmed, it goes: the merchants' list takes its page's place.
  await deleteButton(page).click();
  await sheetAtRest(asked(page));
  await deleteButton(asked(page)).click();
  await expect(asked(page)).toBeHidden();
  await expect(page.getByText("Example Deposit is deleted.", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/merchants(\?|$)/);
  await expect(page.getByText("No merchant yet")).toBeVisible();

  // Its labels went with it; its lines have no merchant and keep their category.
  expect(await deposits.merchantsOf(owner)).toEqual([]);
  expect(await deposits.depositsOf(owner)).toEqual([
    { merchant: undefined, categoryId },
    { merchant: undefined, categoryId },
    { merchant: undefined, categoryId },
  ]);

  // The merchants' job, at the next boot, does not make it again.
  await deposits.reboot(owner);
  expect(await deposits.merchantsOf(owner)).toEqual([]);

  // A new import of the same row type makes no merchant of it, nor of the lines before.
  const imported = await imports.importFile(owner, philippa.paypal, paypalSubscription);

  expect(imported.status).toBe("done");
  expect(await deposits.merchantsOf(owner)).toEqual(["Streamio: STREAMIO"]);

  const after = await deposits.depositsOf(owner);

  expect(after).toHaveLength(4);
  expect(after.filter((each) => each.merchant !== undefined)).toEqual([]);
  await animationsDone(page);
});

test("a merchant named in a rule: the deletion is refused, with the rules that name it", async ({
  page,
  app,
  user,
}) => {
  const cosima = await deposits.depositor(app.baseURL, user, "cosima");
  const { owner, merchantId } = cosima;

  // A rule whose condition names the merchant: "merchant is Example Deposit".
  await data.asUser(owner, (transaction) =>
    transaction.insert(rule).values({
      userId: owner,
      position: 1,
      conditions: {
        kind: "group",
        combinator: "and",
        children: [{ kind: "rule", field: "merchant", operator: "eq", value: merchantId }],
      },
      setCategoryId: cosima.categoryId,
      createdFrom: "user",
    }),
  );

  await openMerchant(page, cosima.person, merchantId);
  await deleteButton(page).click();
  await sheetAtRest(asked(page));
  await deleteButton(asked(page)).click();

  // Refused, saying which rule and what to do; nothing is deleted.
  await expect(
    page.getByText("Rule 1 names this merchant: change or delete it in Settings › Rules first.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Example Deposit", exact: true }),
  ).toBeVisible();
  expect(await deposits.merchantsOf(owner)).toEqual([ITS_OWN]);
  await animationsDone(page);
});

test("motion: the confirmation dialog's (200 ms, cut under reduced motion)", async ({
  page,
  app,
  user,
}) => {
  const leopold = await deposits.depositor(app.baseURL, user, "leopold");

  await openMerchant(page, leopold.person, leopold.merchantId);
  await deleteButton(page).click();
  await expect(asked(page)).toHaveCSS("transition-duration", onPhone(page) ? "0.3s" : "0.2s");
  await page.keyboard.press("Escape");
  await expect(asked(page)).toBeHidden();

  // Under reduced motion it is there from the first frame, nothing under way.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await deleteButton(page).click();
  await expect(asked(page)).toBeVisible();
  await expect(asked(page)).toHaveCSS("transition-duration", "0s");
  expect(await asked(page).evaluate((node) => node.getAnimations().length)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(asked(page)).toBeHidden();
  await animationsDone(page);
});
