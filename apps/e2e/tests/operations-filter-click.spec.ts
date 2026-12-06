import { onPhone } from "../src/frame";
import { importsOn } from "../src/imports";
import { fullMotion, expect, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";
import {
  FEE_LABEL,
  OTHER_LABEL,
  SHOP,
  SHOP_LABELS,
  bakeryShopper,
  signedInAs,
} from "../src/bakery-lines";
import type { Locator, Page } from "@playwright/test";
import { category } from "@gousset/db/schema/ledger";
import { and, eq, isNull } from "drizzle-orm";

// Issue #415, "How to verify", in the browser: clicking what a line shows (its merchant, category,
// account, subjects) adds that filter to the others; the filter shows in the bar and in the
// address; a parent category takes its children's lines; the merchant's page and a category's menu
// lead to the filtered operations. Motion: a link has none of its own (its underline comes at once),
// and the rows move as they do for any filter, cut under reduced motion, which these tests run
// under. Each test has a user of its own. Every shop, label and amount is invented.
//
// A narrow list has no Category nor Account column (#468): the tests that click one of those in a row
// skip a phone, whose row keeps the merchant's link; there, the line's detail links the others.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

const operations = (page: Page) => page.getByRole("list", { name: "Operations" });
const rows = (page: Page) => operations(page).getByRole("listitem");
const activeFilters = (page: Page) => page.getByRole("list", { name: "Active filters" });

/** A row's line, under the month's separator when the row starts one (#456), which opens nothing. */
const lineOf = (row: Locator) => row.locator(":scope > :last-child");

/** What the address holds of a filter: its value, or null when it is not there. */
const addressHolds = (page: Page, name: string) => new URL(page.url()).searchParams.get(name);

test("clicking a merchant lists the lines of both its labels, then its category narrows them, and the address holds both", async ({
  page,
  app,
  user,
}) => {
  test.skip(onPhone(page), "A phone's row is too narrow for the Category column");

  const { person } = await bakeryShopper(data, imports, app.baseURL, user, "bakery.click");

  await signedInAs(page, person);
  await visit(page, "/operations");
  await expect(rows(page)).toHaveCount(4);

  // A line that names no merchant has no merchant link: its row reads by its label.
  await expect(operations(page).getByRole("link", { name: FEE_LABEL })).toHaveCount(0);

  // Both labels of the shop, whichever line is clicked.
  await operations(page).getByRole("link", { name: SHOP }).first().click();
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).filter({ hasText: SHOP_LABELS[0] })).toHaveCount(1);
  await expect(rows(page).filter({ hasText: SHOP_LABELS[1] })).toHaveCount(1);
  await expect(rows(page).filter({ hasText: OTHER_LABEL })).toHaveCount(0);
  await expect(activeFilters(page).getByText(SHOP, { exact: true })).toBeVisible();

  // Its category narrows to that category, the merchant kept.
  await operations(page).getByRole("link", { name: "Groceries › Bakery" }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).filter({ hasText: SHOP_LABELS[0] })).toHaveCount(1);
  await expect(activeFilters(page).getByText("Groceries › Bakery", { exact: true })).toBeVisible();

  expect(addressHolds(page, "merchant")).not.toBeNull();
  expect(addressHolds(page, "category")).not.toBeNull();

  // Removing the category's chip keeps the merchant's lines; "Clear filters" clears the rest.
  await activeFilters(page).getByRole("button", { name: "Remove Groceries › Bakery" }).click();
  await expect(rows(page)).toHaveCount(2);
  expect(addressHolds(page, "category")).toBeNull();

  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(rows(page)).toHaveCount(4);
  await expect(activeFilters(page)).toHaveCount(0);
  expect(addressHolds(page, "merchant")).toBeNull();
});

test("on a phone, a row's merchant filters, and the row shows no category nor account link", async ({
  page,
  app,
  user,
}) => {
  test.skip(!onPhone(page), "A phone's width only: a wide row's links are clicked above");

  const { person } = await bakeryShopper(data, imports, app.baseURL, user, "bakery.phone");

  await signedInAs(page, person);
  await visit(page, "/operations");
  await expect(rows(page)).toHaveCount(4);
  await expect(operations(page).getByRole("link", { name: "Groceries › Bakery" })).toHaveCount(0);
  await expect(operations(page).getByRole("link", { name: "Everyday" })).toHaveCount(0);

  await operations(page).getByRole("link", { name: SHOP }).first().click();
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).filter({ hasText: SHOP_LABELS[0] })).toHaveCount(1);
  await expect(rows(page).filter({ hasText: SHOP_LABELS[1] })).toHaveCount(1);
  expect(addressHolds(page, "merchant")).not.toBeNull();

  await activeFilters(page)
    .getByRole("button", { name: `Remove ${SHOP}` })
    .click();
  await expect(rows(page)).toHaveCount(4);
});

test("a parent category lists its children's lines", async ({ page, app, user }) => {
  test.skip(onPhone(page), "A phone's row is too narrow for the Category column");

  const { person } = await bakeryShopper(data, imports, app.baseURL, user, "bakery.parent");

  await signedInAs(page, person);
  await visit(page, "/operations");

  // Bakery, Market and Supermarket lines are under Groceries; the fee is in none of them.
  await operations(page).getByRole("link", { name: "Groceries › Market" }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).filter({ hasText: SHOP_LABELS[1] })).toHaveCount(1);

  // The address of the parent: the user's Groceries category, which the lines' children belong to.
  const [parent] = await data.asUser(await data.ownerOf(person.email), (transaction) =>
    transaction
      .select({ id: category.id })
      .from(category)
      .where(and(eq(category.name, "Groceries"), isNull(category.parentId))),
  );

  expect(parent).toBeDefined();
  await visit(page, `/operations?category=${parent?.id ?? ""}`);
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).filter({ hasText: FEE_LABEL })).toHaveCount(0);
  await expect(activeFilters(page).getByText("Groceries", { exact: true })).toBeVisible();
});

test("a line's detail links its merchant, category and account, and a link closes the detail", async ({
  page,
  app,
  user,
}) => {
  const { person } = await bakeryShopper(data, imports, app.baseURL, user, "bakery.detail");

  await signedInAs(page, person);
  await visit(page, "/operations");

  // A press on the row, anywhere but a link, opens its line.
  await lineOf(rows(page).filter({ hasText: SHOP_LABELS[0] })).click({ position: { x: 4, y: 4 } });

  const detail = page.getByRole("dialog", { name: SHOP });

  await expect(detail).toBeVisible();
  await expect(detail.getByRole("link", { name: "Everyday" })).toBeVisible();
  await expect(detail.getByRole("link", { name: SHOP })).toBeVisible();

  await detail.getByRole("link", { name: "All lines of Groceries › Bakery" }).click();
  await expect(detail).toBeHidden();
  await expect(rows(page)).toHaveCount(1);
  expect(addressHolds(page, "category")).not.toBeNull();
  expect(addressHolds(page, "line")).toBeNull();

  // The merchant, from another line's detail, keeps the category.
  await lineOf(rows(page).first()).click({ position: { x: 4, y: 4 } });
  await page.getByRole("dialog", { name: SHOP }).getByRole("link", { name: SHOP }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(addressHolds(page, "merchant")).not.toBeNull();
  expect(addressHolds(page, "category")).not.toBeNull();
});

test("a press on a link never opens the line, a press on the day's button or its key does", async ({
  page,
  app,
  user,
}) => {
  const { person } = await bakeryShopper(data, imports, app.baseURL, user, "bakery.keys");

  await signedInAs(page, person);
  await visit(page, "/operations");

  // The merchant's link, the one a row shows at every width, filters; no line opens.
  await operations(page).getByRole("link", { name: SHOP }).first().click();
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(addressHolds(page, "merchant")).not.toBeNull();
  expect(addressHolds(page, "line")).toBeNull();

  // The keyboard: the row's button is named by the whole row, and Enter opens the line.
  const row = operations(page).getByRole("button", { name: new RegExp(SHOP_LABELS[0] ?? "") });

  await row.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: SHOP })).toBeVisible();
  expect(addressHolds(page, "line")).not.toBeNull();
});

test("the merchant's page and a category's menu lead to the filtered operations", async ({
  page,
  app,
  user,
}) => {
  const { person } = await bakeryShopper(data, imports, app.baseURL, user, "bakery.pages");

  await signedInAs(page, person);
  await visit(page, "/settings/merchants");
  await page
    .getByRole("list", { name: "Merchants" })
    .getByRole("link", { name: new RegExp(`^${SHOP}`) })
    .click();
  await page.getByRole("link", { name: "Show its lines" }).click();
  await expect(rows(page)).toHaveCount(2);
  expect(addressHolds(page, "merchant")).not.toBeNull();

  await visit(page, "/settings/categories");
  await page.getByRole("button", { name: "Actions on Bakery", exact: true }).click();
  await page.getByRole("menuitem", { name: "Show its lines" }).click();
  await expect(rows(page)).toHaveCount(1);
  expect(addressHolds(page, "category")).not.toBeNull();
});

test("a link has no motion of its own", async ({ page, app, user }) => {
  const { person } = await bakeryShopper(data, imports, app.baseURL, user, "bakery.motion");

  await signedInAs(page, person);
  await fullMotion(page);
  await visit(page, "/operations");

  const link = operations(page).getByRole("link", { name: SHOP }).first();

  await expect(link).toBeVisible();
  expect(await link.evaluate((element) => getComputedStyle(element).transitionDuration)).toBe("0s");
});

test("removing a chip applies at once, and a link clicked right after keeps its filter", async ({
  page,
  app,
  user,
}) => {
  test.skip(onPhone(page), "A phone's row is too narrow for the Account column");

  const { person } = await bakeryShopper(data, imports, app.baseURL, user, "bakery.race");

  await signedInAs(page, person);
  await visit(page, "/operations");
  await operations(page).getByRole("link", { name: SHOP }).first().click();
  await expect(rows(page)).toHaveCount(2);

  // The removal applies at once (no typing wait), so the next click builds on it, not under it.
  await activeFilters(page)
    .getByRole("button", { name: `Remove ${SHOP}` })
    .click();
  await operations(page).getByRole("link", { name: "Everyday" }).first().click();

  // Past the typing wait: a stale removal must not drop the account the link added.
  await page.waitForTimeout(600);
  expect(addressHolds(page, "merchant")).toBeNull();
  expect(addressHolds(page, "account")).not.toBeNull();
});

test("a link clicked while words are being typed keeps its filter once the typing wait is over", async ({
  page,
  app,
  user,
}) => {
  const { person } = await bakeryShopper(data, imports, app.baseURL, user, "bakery.typing");

  await signedInAs(page, person);
  await visit(page, "/operations");
  await page.getByRole("searchbox", { name: "Search" }).fill("a");
  await operations(page).getByRole("link", { name: SHOP }).first().click();

  await page.waitForTimeout(600);
  expect(addressHolds(page, "merchant")).not.toBeNull();
});
