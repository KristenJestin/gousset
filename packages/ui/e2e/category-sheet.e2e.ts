import type { Locator } from "@playwright/test";
import { expect, test } from "@playwright/test";

// One sheet to add or edit a category (#294): its name, colour and icon saved together, its head
// showing the category as the lists will.

const story = (name: string) => `/iframe.html?id=categories-categorysheet--${name}&viewMode=story`;

/** The longest of an element's transitions, in seconds. */
async function transitionSeconds(element: Locator) {
  const durations = await element.evaluate((node) => getComputedStyle(node).transitionDuration);

  return Math.max(...durations.split(",").map((value) => Number.parseFloat(value)));
}

test.describe("CategorySheet", () => {
  test("renames, recolours and changes the icon in one save, the preview following", async ({
    page,
  }) => {
    await page.goto(story("default"));

    const sheet = page.getByRole("dialog", { name: "Edit Groceries" });
    const name = sheet.getByRole("textbox", { name: "Name" });
    const preview = sheet.locator('[data-slot="category-preview"]');
    const tile = preview.locator('[data-slot="category-icon"]');

    // It opens on the name; a saved category is not asked its kind nor its place here.
    await expect(name).toBeFocused();
    await expect(sheet.getByRole("combobox")).toHaveCount(0);

    await name.fill("Food shopping");
    await expect(preview).toHaveText("Food shopping");
    await sheet.getByRole("radio", { name: "Pink", exact: true }).click();
    await expect(tile).toHaveAttribute("data-color", "pink");
    await sheet.getByRole("radio", { name: "Bakery", exact: true }).click();
    await expect(tile).toHaveAttribute("data-icon", "bakery");

    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId("saved")).toHaveText(
      'Saved: {"name":"Food shopping","kind":"expense","parentId":null,"icon":"bakery","color":"pink"}',
    );
  });

  test("a new category asks its kind and its place; under a parent it takes the parent's colour", async ({
    page,
  }) => {
    await page.goto(story("new"));

    const sheet = page.getByRole("dialog", { name: "Add a category" });
    const preview = sheet.locator('[data-slot="category-preview"]');
    const tile = preview.locator('[data-slot="category-icon"]');
    const rule = sheet.getByText("Without a colour of its own, it is shown in Housing's.");

    await expect(sheet.getByRole("textbox", { name: "Name" })).toBeFocused();
    await expect(preview).toHaveText("New category");
    // No icon yet: shown as the lists show it, with `other`'s.
    await expect(tile).toHaveAttribute("data-icon", "other");
    await expect(rule).toHaveCount(0);
    await expect(sheet.getByRole("radio", { name: "No colour", exact: true })).toBeChecked();

    await sheet.getByRole("combobox", { name: "Under" }).click();
    await page.getByRole("option", { name: "Housing", exact: true }).click();
    await expect(sheet.getByRole("radio", { name: "As Housing", exact: true })).toBeChecked();
    await expect(rule).toBeVisible();
    await expect(tile).toHaveAttribute("data-color", "blue");

    // An income category cannot go under an expense one: the place goes back to the top level.
    await sheet.getByRole("combobox", { name: "Kind" }).click();
    await page.getByRole("option", { name: "Income", exact: true }).click();
    await expect(sheet.getByRole("combobox", { name: "Under" })).toHaveText(/At the top level/);
    await expect(sheet.getByRole("radio", { name: "No colour", exact: true })).toBeChecked();
  });

  test("a subcategory without a colour of its own says so once", async ({ page }) => {
    await page.goto(story("inherited"));

    const sheet = page.getByRole("dialog", { name: "Edit Rent" });
    const rule = sheet.getByText("Without a colour of its own, it is shown in Housing's.");
    const tile = sheet.locator('[data-slot="category-preview"] [data-slot="category-icon"]');

    await expect(sheet.getByRole("radio", { name: "As Housing", exact: true })).toBeChecked();
    await expect(rule).toHaveCount(1);
    await expect(tile).toHaveAttribute("data-color", "blue");
  });

  test("a refused name is said under its field, the sheet left open", async ({ page }) => {
    await page.goto(story("refused"));

    const sheet = page.getByRole("dialog", { name: "Edit Groceries" });
    const name = sheet.getByRole("textbox", { name: "Name" });

    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(name).toHaveAccessibleDescription(
      /A category of this name is already at this level\./,
    );
    await expect(sheet).toBeVisible();
  });

  test("while it saves, Save is busy and nothing closes it", async ({ page }) => {
    await page.goto(story("saving"));

    const sheet = page.getByRole("dialog", { name: "Edit Groceries" });

    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet.getByRole("button", { name: "Close" })).toBeDisabled();
    await expect(sheet.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeVisible();
  });

  test("Cancel closes it without saving, focus back on what opened it", async ({ page }) => {
    await page.goto(story("default"));

    const sheet = page.getByRole("dialog", { name: "Edit Groceries" });

    await sheet.getByRole("textbox", { name: "Name" }).fill("Food shopping");
    await sheet.getByRole("button", { name: "Cancel" }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId("saved")).toHaveText("Not saved");

    // Opened again: afresh, from what the page holds.
    await page.getByRole("button", { name: "Open the category" }).click();
    await expect(sheet.getByRole("textbox", { name: "Name" })).toHaveValue("Groceries");
    await sheet.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: "Open the category" })).toBeFocused();
  });

  test("writes French", async ({ page }) => {
    await page.goto(story("french"));

    const sheet = page.getByRole("dialog", { name: "Modifier Loyer" });

    await expect(sheet.getByRole("radio", { name: "Comme Housing", exact: true })).toBeChecked();
    await expect(sheet.getByRole("button", { name: "Enregistrer" })).toBeVisible();
  });

  test("it slides in in 300 ms over a backdrop fading in 200 ms, its rings in 150 ms; none under reduced motion", async ({
    page,
  }) => {
    await page.goto(story("default"));

    const content = page.locator('[data-slot="dialog-content"]');
    const ring = page.getByRole("radio", { name: "Groceries", exact: true });

    await expect(content).toBeVisible();
    expect(await transitionSeconds(content)).toBe(0.3);
    expect(await transitionSeconds(page.locator('[data-slot="dialog-backdrop"]'))).toBe(0.2);
    expect(await transitionSeconds(ring)).toBe(0.15);

    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await transitionSeconds(content)).toBe(0);
    expect(await transitionSeconds(ring)).toBe(0);
  });
});
