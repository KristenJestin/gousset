import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { openStory } from "./story";

// The banks (#209): the accounts grouped by bank and the move between groupings, the account's
// bank field, and Settings, Banks with its sheet. Every bank and account is the stories' own,
// invented.

/** What to read at each frame: how many elements match, or the first one's opacity or transform. */
type Reading = { selector: string; read: "count" | "opacity" | "transform" };

/** One frame: its time from the press, in ms, and each reading's value, in order. */
type Frame = { at: number; values: Array<string> };

/** Samples `readings` at every frame for `forMs`, from the press on `trigger`. */
async function sampleFrames(
  page: Page,
  readings: ReadonlyArray<Reading>,
  trigger: Locator,
  forMs = 600,
): Promise<Array<Frame>> {
  const frames = page.evaluate(
    ({ wanted, duration }) => {
      // Runs in the page: everything it needs is in its arguments.
      const readAll = () =>
        wanted.map(({ selector, read }) => {
          const found = document.querySelectorAll(selector);
          const first = found.item(0);

          if (read === "count") {
            return String(found.length);
          }

          if (first === null) {
            return "none";
          }

          const style = getComputedStyle(first);

          return read === "opacity" ? style.opacity : style.transform;
        });

      return new Promise<Array<Frame>>((resolve) => {
        const seen: Array<Frame> = [];

        const run = () => {
          const begin = performance.now();

          const sample = () => {
            const at = performance.now() - begin;

            seen.push({ at, values: readAll() });

            if (at < duration) {
              requestAnimationFrame(sample);
            } else {
              resolve(seen);
            }
          };

          requestAnimationFrame(sample);
        };

        document.addEventListener("pointerdown", run, { once: true, capture: true });
      });
    },
    { wanted: readings, duration: forMs },
  );

  await trigger.click();

  return frames;
}

/** An opacity on its way: neither hidden nor whole. */
const fading = (opacity: string) => {
  const value = Number(opacity);

  return value > 0 && value < 1;
};

/** A transform that moves the element: anything but none or the identity. */
const moves = (transform: string) =>
  transform !== "none" && transform !== "" && transform !== "matrix(1, 0, 0, 1, 0, 0)";

/** The times of the frames whose value at `index` passes `test`. */
const timesWhen = (frames: ReadonlyArray<Frame>, index: number, test: (value: string) => boolean) =>
  frames.flatMap(({ at, values }) => (test(values[index] ?? "") ? [at] : []));

/**
 * An account's row, within `within` (the page by default): its list item, holding the link named
 * after the account. The link is found from the page: a `has` locator is read inside each item, so
 * one that starts from a group would look for that group inside the item.
 */
function accountRow(page: Page, name: string, within: Page | Locator = page) {
  const link = page.getByRole("link", { name: new RegExp(`^${name}( |$)`) });

  return within.getByRole("listitem").filter({ has: link });
}

/** A group of the accounts overview, by its accessible name. */
const group = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

/** An option of an open list, by its whole accessible name. */
const option = (page: Page, name: string) => page.getByRole("option", { name, exact: true });

const AVATAR = '[data-slot="avatar"]';

/** The readings of a change of grouping, by use to by bank. */
const REGROUPING: ReadonlyArray<Reading> = [
  { selector: '[data-grouping="use"]', read: "opacity" },
  { selector: '[data-grouping="bank"]', read: "opacity" },
  { selector: '[data-slot="bank-group"]', read: "transform" },
  { selector: '[data-slot="bank-group"] li', read: "transform" },
  { selector: '[data-grouping="use"]', read: "count" },
];

test.describe("Accounts by bank", () => {
  test("by use, each row shows its bank's avatar before its name; an account at no bank, none", async ({
    page,
  }) => {
    await openStory(page, "accounts-overview--default");

    await expect(accountRow(page, "Current account").locator(`${AVATAR} img`)).toHaveCount(1);
    await expect(accountRow(page, "Joint account").locator(AVATAR)).toHaveText("RB");
    await expect(accountRow(page, "Cash").locator(AVATAR)).toHaveCount(0);
    await expect(page.getByRole("radio", { name: "By use", exact: true })).toBeChecked();
  });

  test("by bank, a group per bank named after it, No bank last, a loan's sides beside the total", async ({
    page,
  }) => {
    await openStory(page, "accounts-overview--by-bank");

    const groups = page.locator('[data-slot="bank-group"]');

    await expect(groups).toHaveCount(5);

    const names = await groups.evaluateAll((all) =>
      all.map((each) => each.getAttribute("aria-label")),
    );

    expect(names).toEqual(["Harbor Broker", "MealCard", "Northbank", "Riverside Bank", "No bank"]);

    const riverside = group(page, "Riverside Bank").locator("header");

    await expect(riverside).toContainText("2 accounts");
    await expect(riverside).toContainText("−€41,501.30");
    await expect(riverside).toContainText("(€798.70 held · −€42,300.00 owed)");

    // Its rows: no avatar, their use or their envelope as a chip.
    const northbank = group(page, "Northbank");

    await expect(northbank.locator("ul").locator(AVATAR)).toHaveCount(0);
    await expect(accountRow(page, "Current account", northbank)).toContainText("Available");
    await expect(accountRow(page, "Livret A", northbank)).toContainText("Livret A");

    // Every account of MealCard's is of restricted use: its total is hatched.
    const mealcard = group(page, "MealCard").locator("header");

    await expect(mealcard.locator('[data-slot="restricted-amount"]')).toHaveText("€126.00");
    await expect(group(page, "Available")).toHaveCount(0);
  });

  test("changing the grouping cross-fades the groups in 150 ms, no group nor row moving", async ({
    page,
  }) => {
    await openStory(page, "accounts-overview--default");

    const byBank = page.getByRole("radio", { name: "By bank", exact: true });
    const frames = await sampleFrames(page, REGROUPING, byBank);
    const arriving = timesWhen(frames, 1, fading);

    // The new groups fade in while the last ones fade out, all within about 150 ms.
    expect(arriving.length).toBeGreaterThan(1);
    expect(timesWhen(frames, 0, fading).length).toBeGreaterThan(0);
    expect(Math.max(...arriving)).toBeLessThan(400);
    expect(timesWhen(frames, 2, moves)).toEqual([]);
    expect(timesWhen(frames, 3, moves)).toEqual([]);
    expect(frames.at(-1)?.values[4]).toBe("0");
    await expect(group(page, "Northbank")).toBeVisible();
  });

  test("under reduced motion, the new grouping is there at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openStory(page, "accounts-overview--default");

    const byBank = page.getByRole("radio", { name: "By bank", exact: true });
    const frames = await sampleFrames(page, REGROUPING, byBank);

    expect(timesWhen(frames, 1, fading)).toEqual([]);
    expect(timesWhen(frames, 2, moves)).toEqual([]);
    expect(timesWhen(frames, 3, moves)).toEqual([]);
    expect(frames.at(-1)?.values[4]).toBe("0");
  });
});

test.describe("BankField", () => {
  test("offers every bank with its count of accounts once focused", async ({ page }) => {
    await openStory(page, "forms-bankfield--default");

    await page.getByRole("combobox", { name: "Bank" }).click();
    await expect(page.getByRole("option")).toHaveCount(4);
    await expect(option(page, "Northbank 3 accounts")).toBeVisible();
    await expect(option(page, "MealCard 1 account")).toBeVisible();
  });

  test("a name none of the banks has offers its creation first, which keeps the name", async ({
    page,
  }) => {
    await openStory(page, "forms-bankfield--creating");

    const field = page.getByRole("combobox", { name: "Bank" });
    const options = page.getByRole("option");

    await field.click();
    await expect(options.first()).toHaveAccessibleName('Create "Riverside"');
    await expect(options.nth(1)).toHaveAccessibleName(/^Riverside Bank /);
    await option(page, 'Create "Riverside"').click();
    await expect(field).toHaveValue("Riverside");
    await expect(page.getByTestId("value")).toHaveText("Bank: Riverside");
  });

  test("a name that differs only by case or accents offers that bank first", async ({ page }) => {
    await openStory(page, "forms-bankfield--twin");

    const field = page.getByRole("combobox", { name: "Bank" });
    const options = page.getByRole("option");

    await field.click();
    await expect(options.first()).toHaveAccessibleName(/^Northbank /);
    await expect(options.nth(1)).toHaveAccessibleName('Create "northbank"');

    await field.fill("RÏVERSIDE BANK");
    await expect(options.first()).toHaveAccessibleName(/^Riverside Bank /);
    await options.first().click();
    await expect(field).toHaveValue("Riverside Bank");
  });

  test("says it is optional and where the logo is given", async ({ page }) => {
    await openStory(page, "forms-bankfield--default");

    const help =
      "Optional. Pick one of yours, or type a new name. Its logo is given in Settings → Banks.";

    await expect(page.getByRole("combobox", { name: "Bank" })).toHaveAccessibleDescription(help);
  });
});

test.describe("Settings, Banks", () => {
  test("lists the banks with their counts; a row opens the bank's sheet, titled by its name", async ({
    page,
  }) => {
    await openStory(page, "settings-banks--default");

    const list = page.getByRole("list", { name: "Banks" });

    await expect(list.getByRole("button", { name: /^Northbank 3 accounts/ })).toBeVisible();
    await expect(list.getByRole("button", { name: /^Southbank no account/ })).toBeVisible();

    await list.getByText("Riverside Bank", { exact: true }).click();

    const sheet = page.getByRole("dialog", { name: "Riverside Bank" });
    const logo = sheet.getByRole("group", { name: "Logo" });

    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("textbox", { name: "Name" })).toHaveValue("Riverside Bank");
    await expect(logo.locator('input[type="file"]')).toHaveCount(1);
    await expect(sheet.getByRole("list", { name: "Accounts" })).toContainText("Home loan");
    await expect(sheet.getByRole("button", { name: "Delete" })).toBeDisabled();
  });

  test("merging asks first, naming both banks, then does it", async ({ page }) => {
    await openStory(page, "settings-banks--merging");

    const sheet = page.getByRole("dialog", { name: "NorthBank" });
    const into = sheet.getByRole("combobox", { name: "Merge into another bank" });

    // Its twin is chosen at first; the bank itself is never offered.
    await expect(into).toHaveValue("Northbank");
    await into.click();
    await expect(option(page, "NorthBank")).toHaveCount(0);
    await option(page, "Northbank").click();
    await sheet.getByRole("button", { name: "Merge", exact: true }).click();

    const confirmation = page.getByRole("alertdialog");

    const what =
      "Its accounts move to Northbank; NorthBank is deleted. Northbank keeps its logo and colour.";

    await expect(confirmation).toContainText("Merge NorthBank into Northbank?");
    await expect(confirmation).toContainText(what);
    await confirmation.getByRole("button", { name: "Merge", exact: true }).click();
    await expect(confirmation).toBeHidden();
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId("done")).toHaveText("Merged NorthBank into northbank");
  });

  test("a bank with no account is deleted once confirmed", async ({ page }) => {
    await openStory(page, "settings-banks--without-accounts");

    const sheet = page.getByRole("dialog", { name: "Southbank" });

    await expect(sheet).toContainText("No account at this bank.");
    await sheet.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId("done")).toHaveText("Deleted Southbank");
  });

  test("a new bank asks its name, colour and logo, and saves them", async ({ page }) => {
    await openStory(page, "settings-banks--new");

    const sheet = page.getByRole("dialog", { name: "New bank" });
    const name = sheet.getByRole("textbox", { name: "Name" });

    await expect(name).toBeFocused();
    await expect(sheet.getByRole("button", { name: "Delete" })).toHaveCount(0);
    await expect(sheet.getByRole("radio", { name: "Automatic", exact: true })).toBeChecked();
    await name.fill("Southbank");
    await sheet.getByRole("radio", { name: "Teal", exact: true }).click();
    await sheet.getByRole("button", { name: "Add the bank" }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId("done")).toHaveText("Saved: Southbank, teal, logo kept");
  });
});
