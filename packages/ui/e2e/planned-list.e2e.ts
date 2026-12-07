import { expect, test } from "@playwright/test";

import { openStory } from "./story";

// An income's chip keeps its whole word and its border beside a long planned payment's name; only
// the name gives way (#483). No motion of its own.

// The story is the list in its block, without the app's sidebar (224 px) and with 16 px of padding on
// each side, as the page has on a phone: 984 px of window gives the list its width at 1240 px.
const WIDTHS = [
  { page: 1240, story: 984 },
  { page: 390, story: 390 },
];

const LANGUAGES = [
  { language: "English", id: "planned-plannedlist--long-names", word: "Income" },
  { language: "French", id: "planned-plannedlist--long-names-french", word: "Revenu" },
];

const NAMES = ["Meal vouchers - Example Corporation", "Monthly salary - Example Corporation"];

for (const width of WIDTHS) {
  for (const { language, id, word } of LANGUAGES) {
    test(`two incomes with long names at ${width.page} px in ${language}: the chip reads ${word} whole, the name ends with an ellipsis`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: width.story, height: 800 });
      await openStory(page, id);

      for (const name of NAMES) {
        const row = page.locator('[data-slot="planned-row"]').filter({ hasText: name });
        // A row is drawn twice, for a phone and for a table: the one shown.
        const title = row.locator('[data-slot="planned-title"]').filter({ visible: true });
        const label = title.getByText(name, { exact: true });
        const chip = title.getByText(word, { exact: true });

        await expect(chip).toBeVisible();

        // The chip: its word is not cut, and it does not spill past its column onto the next one.
        expect(await chip.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);

        const column = await title.boundingBox();
        const pill = await chip.boundingBox();

        expect((pill?.x ?? 0) + (pill?.width ?? 0)).toBeLessThanOrEqual(
          (column?.x ?? 0) + (column?.width ?? 0),
        );

        // The name: some of it left, cut with an ellipsis.
        await expect(label).toHaveCSS("text-overflow", "ellipsis");
        // On a phone in French, the merchant's logo (#484) leaves the name about 35 px.
        expect(await label.evaluate((node) => node.clientWidth)).toBeGreaterThan(30);
        expect(await label.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeGreaterThan(
          0,
        );
      }
    });
  }
}
