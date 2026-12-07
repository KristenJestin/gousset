import { expect, test } from "@playwright/test";

import { openStory } from "./story";

// The ISINs given for securities' names (#472): the list of the investments settings and the dialog
// that changes one. Every fund is the stories' own, invented.

const WORLD = "EXAMPLE WORLD INDEX UCITS ETF - ACC EUR ACC";
const STORY = "settings-securitynames--default";

test("each row's buttons are named with their security, and Change opens its ISIN", async ({
  page,
}) => {
  await openStory(page, STORY);

  await page.getByRole("button", { name: `Change the ISIN of ${WORLD}` }).click();

  const dialog = page.getByRole("dialog", { name: "Change the ISIN" });
  const field = dialog.getByRole("textbox", { name: "ISIN" });

  await expect(field).toHaveValue("XX0000000002");
  await field.fill("XX0000000010");
  await dialog.getByRole("button", { name: "Save the ISIN" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("listitem").filter({ hasText: WORLD })).toContainText("XX0000000010");
});

test("a change that leaves operations behind says so, with Done in place of the field", async ({
  page,
}) => {
  await openStory(page, "settings-securitynames--saved");

  const dialog = page.getByRole("dialog", { name: "ISIN changed" });

  await expect(dialog).toContainText("2 operations saved under XX0000000010 would be added again");
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Done" })).toBeVisible();
});

test("a row leaves at once, with nothing moving", async ({ page }) => {
  await openStory(page, STORY);

  const list = page.locator('[data-slot="security-names"]');

  await page.getByRole("button", { name: `Forget the ISIN of ${WORLD}` }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  expect(await list.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
});

test("a long name wraps whole on a phone, its buttons under it", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openStory(page, STORY);

  const row = page.getByRole("listitem").filter({ hasText: WORLD });
  const name = await row.getByText(WORLD).boundingBox();

  const change = await row
    .getByRole("button", { name: `Change the ISIN of ${WORLD}` })
    .boundingBox();

  expect(change?.y).toBeGreaterThan((name?.y ?? 0) + (name?.height ?? 0));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
