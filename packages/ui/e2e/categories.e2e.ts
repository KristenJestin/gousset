import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

const story = (component: string, name: string) =>
  `/iframe.html?id=categories-${component}--${name}&viewMode=story`;

async function heightOf(page: Page, url: string, selector: string) {
  await page.goto(url);

  const box = await page.locator(selector).first().boundingBox();

  expect(box).not.toBeNull();

  return box?.height ?? 0;
}

test.describe("CategoryTree", () => {
  test("lists two levels, children indented, with each row's figures and menu", async ({
    page,
  }) => {
    await page.goto(story("categorytree", "default"));

    const rows = page.locator('[data-slot="category-row"]');

    await expect(rows).toHaveCount(9);
    await expect(page.locator('[data-slot="category-row"][data-child]')).toHaveCount(4);
    await expect(rows.filter({ hasText: "Rent" })).toHaveAttribute("data-child", "");
    await expect(rows.filter({ hasText: "Housing" })).toContainText("automatic · €690");
    await expect(rows.filter({ hasText: "Housing" })).toContainText("24");
    // Two currencies, never converted.
    await expect(rows.filter({ hasText: "Leisure" })).toContainText("€160");
    await expect(rows.filter({ hasText: "Leisure" })).toContainText("$40");
    // No line in six months: a dash, not a zero in some currency.
    await expect(rows.filter({ hasText: "Other" })).toContainText("—");

    await page.getByRole("button", { name: "Actions on Groceries" }).click();
    await expect(page.getByRole("menuitem", { name: "Merge with…" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Archive" })).toBeVisible();
  });

  test("tags the category that takes an operation's lines, fading in in 150 ms", async ({
    page,
  }) => {
    await page.goto(story("categorytree", "default"));

    const marks = page.locator('[data-slot="category-mark"]');

    await expect(marks).toHaveCount(1);
    await expect(page.locator('[data-slot="category-row"]', { has: marks })).toContainText(
      "Bank fees",
    );
    await expect(marks).toHaveText("Fees");
    await expect(marks).toHaveCSS("animation-duration", "0.15s");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(marks).toHaveCSS("animation-duration", "0s");
  });

  test("says the page's words when there is no row", async ({ page }) => {
    await page.goto(story("categorytree", "empty"));
    await expect(page.getByText("No archived category.")).toBeVisible();
    await expect(page.locator('[data-slot="category-row"]')).toHaveCount(0);
  });

  test("writes French", async ({ page }) => {
    await page.goto(story("categorytree", "french"));
    await expect(page.getByText("Moyenne mensuelle")).toBeVisible();
    await expect(page.getByRole("button", { name: "Actions sur Groceries" })).toBeVisible();
  });

  test("its skeleton has the loaded tree's height", async ({ page }) => {
    const loaded = await heightOf(
      page,
      story("categorytree", "default"),
      '[data-slot="category-tree"]',
    );

    const loading = await heightOf(
      page,
      story("categorytree", "loading"),
      '[data-slot="skeleton-frame"]',
    );

    expect(loading).toBe(loaded);
  });

  test("its rows fade in on first paint in 200 ms, and not under reduced motion", async ({
    page,
  }) => {
    await page.goto(story("categorytree", "default"));

    const row = page.locator('[data-slot="category-row"]').first();

    await expect(row).toHaveCSS("animation-duration", "0.2s");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(row).toHaveCSS("animation-duration", "0s");
  });

  test("a category added slides in from the side in 200 ms, and not under reduced motion", async ({
    page,
  }) => {
    await page.goto(story("categorytree", "added"));
    await page.getByRole("button", { name: "Add Pets" }).click();

    const added = page.locator('[data-slot="category-row"]', { hasText: "Pets" });

    await expect(added).toHaveCSS("animation-duration", "0.2s");
    // Not staggered with the first paint's rows: it comes at once.
    await expect(added).toHaveCSS("animation-delay", "0s");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(added).toHaveCSS("animation-duration", "0s");
  });
});

test.describe("CategoryPicker", () => {
  test("finds a child by its parent's name, and chooses it", async ({ page }) => {
    await page.goto(story("categorypicker", "default"));

    const input = page.getByRole("combobox", { name: "Category" });

    await input.pressSequentially("groc");
    await expect(page.getByRole("option")).toHaveText([
      "Groceries",
      "Groceries › Supermarket",
      "Groceries › Bakery",
    ]);
    await page.getByRole("option", { name: "Groceries › Bakery" }).click();
    await expect(input).toHaveValue("Groceries › Bakery");
    await expect(page.getByTestId("chosen")).toHaveText("Chosen: bakery");
  });

  test("shows the chosen child with its parent", async ({ page }) => {
    await page.goto(story("categorypicker", "chosen"));
    await expect(page.getByRole("combobox", { name: "Category" })).toHaveValue(
      "Groceries › Bakery",
    );
  });

  test("its list fades in in 150 ms, and not under reduced motion", async ({ page }) => {
    await page.goto(story("categorypicker", "default"));
    await page.getByRole("combobox", { name: "Category" }).pressSequentially("h");

    const popup = page.locator('[data-slot="combobox-content"]');

    await expect(popup).toHaveCSS("transition-duration", "0.15s");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(popup).toHaveCSS("transition-duration", "0s");
  });
});

/** `CategoryOperations`' block, by its title. */
const block = (page: Page) => page.getByRole("region", { name: "Where the bank's operations go" });

test.describe("CategoryOperations (#197)", () => {
  test("shows each operation's category, or none", async ({ page }) => {
    await page.goto(story("categoryoperations", "default"));

    await expect(block(page).getByRole("combobox", { name: "Loan instalments" })).toHaveValue(
      "Fees and taxes › Loans",
    );
    await expect(block(page).getByRole("combobox", { name: "Bank fees" })).toHaveValue(
      "Fees and taxes › Bank fees",
    );
    await expect(block(page).getByRole("combobox", { name: "Interest" })).toHaveValue("None");
  });

  test("chooses a category for an operation, and none", async ({ page }) => {
    await page.goto(story("categoryoperations", "default"));

    const loans = block(page).getByRole("combobox", { name: "Loan instalments" });

    await loans.fill("mort");
    await page
      .getByRole("listbox", { name: "Loan instalments" })
      .getByRole("option", { name: "Housing › Mortgage" })
      .click();
    await expect(loans).toHaveValue("Housing › Mortgage");
    await expect(page.getByTestId("marks")).toHaveText(
      "Loans: mortgage; fees: bank-fees; interest: none",
    );

    const fees = block(page).getByRole("combobox", { name: "Bank fees" });

    await fees.fill("none");
    await page
      .getByRole("listbox", { name: "Bank fees" })
      .getByRole("option", { name: "None", exact: true })
      .click();
    await expect(fees).toHaveValue("None");
    await expect(page.getByTestId("marks")).toHaveText(
      "Loans: mortgage; fees: none; interest: none",
    );
  });

  test("says a choice is being saved, the other pickers waiting", async ({ page }) => {
    await page.goto(story("categoryoperations", "saving"));

    const interest = block(page).getByRole("combobox", { name: "Interest" });

    await interest.fill("other");
    await page
      .getByRole("listbox", { name: "Interest" })
      .getByRole("option", { name: "Other", exact: true })
      .click();
    await expect(interest).toHaveValue("Other");
    await expect(interest).toHaveAttribute("aria-busy", "true");
    await expect(interest).not.toHaveAttribute("aria-busy", "true");
    await expect(page.getByTestId("marks")).toHaveText(
      "Loans: loans; fees: bank-fees; interest: other",
    );
  });

  test("puts each operation's name beside its picker, above it on a phone", async ({ page }) => {
    const besides = async () => {
      const row = page.locator('[data-slot="category-operation"]').first();
      const name = await row.locator('[data-slot="category-operation-name"]').boundingBox();
      const picker = await row.getByRole("combobox").boundingBox();

      return (name?.x ?? 0) + (name?.width ?? 0) <= (picker?.x ?? 0);
    };

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(story("categoryoperations", "default"));
    expect(await besides()).toBe(true);
    await page.setViewportSize({ width: 375, height: 700 });
    expect(await besides()).toBe(false);
  });

  test("writes French", async ({ page }) => {
    await page.goto(story("categoryoperations", "french"));

    const french = page.getByRole("region", { name: "Où vont les opérations de la banque" });

    await expect(french.getByRole("combobox", { name: "Échéances de prêt" })).toHaveValue(
      "Frais et impôts › Prêts",
    );
    // The story turns the page French after its first paint: the chosen "None" follows it, its
    // list staying closed.
    await expect(french.getByRole("combobox", { name: "Intérêts" })).toHaveValue("Aucune");
    await expect(page.getByRole("listbox")).toHaveCount(0);
  });

  test("its lists fade in in 150 ms, and not under reduced motion", async ({ page }) => {
    await page.goto(story("categoryoperations", "default"));
    await block(page).getByRole("combobox", { name: "Interest" }).pressSequentially("h");

    const popup = page.locator('[data-slot="combobox-content"]');

    await expect(popup).toHaveCSS("transition-duration", "0.15s");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(popup).toHaveCSS("transition-duration", "0s");
  });
});

const formsStory = (component: string, name: string) =>
  `/iframe.html?id=forms-${component}--${name}&viewMode=story`;

test.describe("ColorSwatches (#205)", () => {
  test("chooses a colour by its name, with the arrow keys too", async ({ page }) => {
    await page.goto(formsStory("colorswatches", "default"));

    const group = page.getByRole("radiogroup", { name: "Colour" });

    await expect(group.getByRole("radio")).toHaveCount(12);
    await expect(group.getByRole("radio", { name: "Green" })).toBeChecked();
    await group.getByRole("radio", { name: "Blue" }).click();
    await expect(page.getByTestId("chosen")).toHaveText("Chosen: blue");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("chosen")).toHaveText("Chosen: indigo");
  });

  test("offers no colour first, standing for the parent's", async ({ page }) => {
    await page.goto(formsStory("colorswatches", "parents-colour"));

    const none = page.getByRole("radio", { name: "As Housing" });

    await expect(page.getByRole("radiogroup", { name: "Colour" }).getByRole("radio")).toHaveCount(
      13,
    );
    await expect(none).toBeChecked();
    await page.getByRole("radio", { name: "Pink" }).click();
    await none.click();
    await expect(page.getByTestId("chosen")).toHaveText("Chosen: none");
  });

  test("names its colours in French", async ({ page }) => {
    await page.goto(formsStory("colorswatches", "french"));
    await expect(page.getByRole("radio", { name: "Bleu canard" })).toBeChecked();
  });

  test("the chosen swatch's ring fades in 150 ms, and not under reduced motion", async ({
    page,
  }) => {
    await page.goto(formsStory("colorswatches", "default"));

    const chosen = page.getByRole("radio", { name: "Green" });

    await expect(chosen).toHaveCSS("transition-duration", "0.15s");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(chosen).toHaveCSS("transition-duration", "0s");
  });
});

test.describe("CategoryIconChoice (#205)", () => {
  test("chooses an icon by what it means, with the arrow keys too", async ({ page }) => {
    await page.goto(formsStory("categoryiconchoice", "default"));

    const group = page.getByRole("radiogroup", { name: "Icon" });

    await expect(group.getByRole("radio", { name: "Groceries" })).toBeChecked();
    await group.getByRole("radio", { name: "Bakery" }).click();
    await expect(page.getByTestId("chosen")).toHaveText("Chosen: bakery");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("chosen")).toHaveText("Chosen: transport");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Space");
    await expect(page.getByTestId("chosen")).toHaveText("Chosen: bakery");
  });

  test("marks the chosen tile with one ring, as a chosen colour, and nothing else", async ({
    page,
  }) => {
    await page.goto(formsStory("categoryiconchoice", "default"));

    const chosen = page.getByRole("radio", { name: "Groceries" });

    await expect(chosen).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(chosen).not.toHaveCSS("box-shadow", "none");
    await expect(page.getByRole("radio", { name: "Bakery" })).toHaveCSS("box-shadow", "none");
  });

  test("writes the name of the icon pointed at, then of the chosen one, with no tooltip", async ({
    page,
  }) => {
    await page.goto(formsStory("categoryiconchoice", "default"));

    const name = page.locator('[data-slot="icon-name"]');
    const other = page.getByRole("radio", { name: "Other", exact: true });

    await expect(name).toHaveText("Groceries");
    await expect(other).not.toHaveAttribute("title");
    await other.hover();
    await expect(name).toHaveText("Other");
    await page.mouse.move(0, 0);
    await expect(name).toHaveText("Groceries");
  });

  test("fills its rows and centres the last one", async ({ page }) => {
    await page.goto(formsStory("categoryiconchoice", "default"));

    // Each row of tiles: how many it holds, and how far its middle is from the grid's.
    const rows = await page.getByRole("radiogroup", { name: "Icon" }).evaluate((grid) => {
      const frame = grid.getBoundingClientRect();
      const middle = frame.left + frame.width / 2;

      const tiles = [...grid.querySelectorAll(":scope > [data-icon]")].map((tile) =>
        tile.getBoundingClientRect(),
      );

      return [...new Set(tiles.map((tile) => tile.top))].map((top) => {
        const row = tiles.filter((tile) => tile.top === top);
        const start = Math.min(...row.map((tile) => tile.left));
        const end = Math.max(...row.map((tile) => tile.right));

        return { count: row.length, offset: Math.abs((start + end) / 2 - middle) };
      });
    });

    const [first] = rows;
    const last = rows.at(-1);

    expect(rows.length).toBeGreaterThan(1);
    // The last row is the only short one, and every row, the last too, sits in the middle.
    expect(rows.slice(0, -1).every((row) => row.count === first?.count)).toBe(true);
    expect(last?.count).toBeLessThanOrEqual(first?.count ?? 0);

    for (const row of rows) {
      expect(row.offset).toBeLessThan(1);
    }
  });

  test("its tiles' colours change in 150 ms, and not under reduced motion", async ({ page }) => {
    await page.goto(formsStory("categoryiconchoice", "default"));

    const tile = page.getByRole("radio", { name: "Bakery" });

    await expect(tile).toHaveCSS("transition-duration", "0.15s");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(tile).toHaveCSS("transition-duration", "0s");
  });
});

test.describe("A category's colour where it is named (#205)", () => {
  test("tints its tile in the settings' tree; a child takes its parent's", async ({ page }) => {
    await page.goto(story("categorytree", "default"));

    const tile = (name: string) =>
      page
        .locator('[data-slot="category-row"]')
        .filter({ hasText: new RegExp(`^${name}`) })
        .locator('[data-slot="category-icon"]');

    await expect(tile("Housing")).toHaveAttribute("data-color", "blue");
    await expect(tile("Rent")).toHaveAttribute("data-color", "blue");
    await expect(tile("Energy")).toHaveAttribute("data-color", "amber");
    // None: a neutral tile, `other`'s drawing.
    await expect(tile("Other")).not.toHaveAttribute("data-color");
    await expect(tile("Other")).toHaveAttribute("data-icon", "other");
  });

  test("draws the picker's choices and the chosen one in their colours", async ({ page }) => {
    await page.goto(story("categorypicker", "chosen"));

    // The chosen one's icon, before the input, in its colour.
    await expect(page.locator('[data-icon="bakery"][data-color="green"]').first()).toBeVisible();
    await page.getByRole("button", { name: "Show the options" }).click();
    await expect(
      page.getByRole("option", { name: "Housing › Energy" }).locator('[data-color="amber"]'),
    ).toBeVisible();
  });

  test("draws a breakdown row's icon and bar in its colour", async ({ page }) => {
    await page.goto("/iframe.html?id=money-breakdown--default&viewMode=story");

    const housing = page.locator("li").filter({ hasText: "Housing" });

    await expect(housing.locator('[data-slot="breakdown-icon"]')).toHaveAttribute(
      "data-color",
      "blue",
    );
    await expect(housing.locator('[data-slot="breakdown-fill"]')).toHaveAttribute(
      "data-color",
      "blue",
    );
  });
});

test.describe("LineDetail with its category", () => {
  test("shows the picker first, with the line's category", async ({ page }) => {
    await page.goto("/iframe.html?id=operations-linedetail--with-category&viewMode=story");
    await expect(page.locator('[data-slot="line-category"]')).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Category" })).toHaveValue(
      "Groceries › Supermarket",
    );
  });
});

test.describe("OperationsList with categories", () => {
  test("shows a Category column on a wide screen", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/iframe.html?id=operations-operationslist--with-category&viewMode=story");
    await expect(
      page.locator('[data-slot="operation-row"]').first().getByText("Groceries › Supermarket"),
    ).toBeVisible();
  });
});
