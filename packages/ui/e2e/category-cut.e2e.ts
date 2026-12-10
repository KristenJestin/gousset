import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { openStory } from "./story";

// A category in the lines list stays on one line, cut at its start (#558): "…ing out › Takeaway",
// its end, the child category, whole. Its name is the cell's `title`. No motion: the cut is static.

const STORY = "operations-operationslist--long-category";

async function show(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1024, height: 900 });
  await openStory(page, STORY);
}

const nameOf = (page: Page, text: string): Locator =>
  page.locator('[data-slot="operation-category-name"]').filter({ hasText: text });

/** Where a word of an element's text sits, from the left edge of the element's box. */
const wordAt = (name: Locator, word: string) =>
  name.evaluate((node, searched) => {
    const text = node.querySelector("[dir]")?.firstChild;

    if (text === null || text === undefined || text.textContent === null) {
      throw new Error("No text in the name.");
    }

    const start = text.textContent.indexOf(searched);
    const range = document.createRange();

    range.setStart(text, start);
    range.setEnd(text, start + searched.length);

    const word = range.getBoundingClientRect();
    const box = node.getBoundingClientRect();

    return { left: word.left - box.left, right: word.right - box.left, width: box.width };
  }, word);

/** How many lines an element's box holds. */
const lineCount = (name: Locator) =>
  name.evaluate((node) =>
    Math.round(
      node.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(node).lineHeight),
    ),
  );

test.describe("OperationsList, a long category", () => {
  test('a line in "Eating out › Takeaway", a list 1,024 px wide: one line, reading left to right, "Takeaway" whole', async ({
    page,
  }) => {
    await show(page);

    const name = nameOf(page, "Eating out › Takeaway");

    await expect(name).toBeVisible();

    // One line, whether the name fits or not: how much room a name takes is the font's business, and
    // this one sits at the edge of the column (Firefox sets it a few pixels narrower than Chromium
    // does), so the cut itself is asserted on a name that is long in every browser, below.
    expect(await lineCount(name)).toBe(1);

    const eating = await wordAt(name, "Eating");
    const arrow = await wordAt(name, "›");
    const takeaway = await wordAt(name, "Takeaway");

    // The end is whole inside the box.
    expect(takeaway.left, '"Takeaway" starts inside the box').toBeGreaterThanOrEqual(0);
    expect(takeaway.right, '"Takeaway" ends inside the box').toBeLessThanOrEqual(
      takeaway.width + 1,
    );

    // It reads left to right: the child's name after the parent's, the arrow between.
    expect(eating.left).toBeLessThan(arrow.left);
    expect(arrow.left).toBeLessThan(takeaway.left);

    // The row is as tall as a row with a short category.
    const rows = page.getByRole("list", { name: "Operations" }).getByRole("listitem");

    const heights = await rows.evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().height),
    );

    expect(heights).toEqual([48, 48, 48]);

    // The column keeps its width.
    expect((await name.boundingBox())?.width).toBeLessThanOrEqual(192);
  });

  test('a name too long for its column ("Subscriptions › Phone and internet") is cut at its start, its end whole', async ({
    page,
  }) => {
    await show(page);

    const name = nameOf(page, "Subscriptions › Phone and internet");

    await expect(name).toBeVisible();

    // Ellipsis at the start: text-overflow on a box that reads right to left, its text isolated so
    // that it still reads left to right.
    await expect(name).toHaveCSS("text-overflow", "ellipsis");
    await expect(name).toHaveCSS("direction", "rtl");
    await expect(name).toHaveCSS("white-space", "nowrap");
    await expect(name.locator("[dir]")).toHaveCSS("direction", "ltr");

    expect(await lineCount(name)).toBe(1);

    const subscriptions = await wordAt(name, "Subscriptions");
    const arrow = await wordAt(name, "›");
    const phone = await wordAt(name, "Phone");
    const internet = await wordAt(name, "internet");

    // The start runs past the box on the left (the browser draws the ellipsis there), the end is
    // whole inside it. Measured on the words' own boxes: browsers differ on the `scrollWidth` of a
    // box that overflows on the left.
    expect(subscriptions.left, '"Subscriptions" runs past the box on the left').toBeLessThan(0);
    expect(phone.left, '"Phone" starts inside the box').toBeGreaterThanOrEqual(0);
    expect(internet.right, '"internet" ends inside the box').toBeLessThanOrEqual(
      internet.width + 1,
    );

    // It still reads left to right.
    expect(subscriptions.left).toBeLessThan(arrow.left);
    expect(arrow.left).toBeLessThan(phone.left);
    expect(phone.left).toBeLessThan(internet.left);
  });

  test('hovering the cut name shows "Eating out › Takeaway" whole', async ({ page }) => {
    await show(page);

    const name = nameOf(page, "Eating out › Takeaway");

    await name.hover();

    // The browser draws the title's tooltip itself, out of the page: the attribute is what it shows.
    await expect(name).toHaveAttribute("title", "Eating out › Takeaway");
  });

  test('a short category ("Groceries") shows whole, with no ellipsis', async ({ page }) => {
    await show(page);

    const name = nameOf(page, "Groceries");

    await expect(name).toBeVisible();

    expect(await name.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(
      0,
    );

    const groceries = await wordAt(name, "Groceries");

    expect(groceries.left).toBeGreaterThanOrEqual(0);
    expect(groceries.right).toBeLessThanOrEqual(groceries.width);
  });

  test("the cut moves nothing: no transition nor animation", async ({ page }) => {
    await show(page);

    const name = nameOf(page, "Eating out › Takeaway");

    await expect(name).toHaveCSS("transition-duration", "0s");
    await expect(name).toHaveCSS("animation-name", "none");
  });
});
