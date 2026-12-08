import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { openStory } from "./story";

// The planned payments' list puts the name first (#485): whole, never cut, with an income's chip
// whole beside it (#483) and the merchant's logo before it (#484). No motion of its own.

const rows = (page: Page) => page.locator('[data-slot="planned-row"]');

/** Nothing of an element's text is cut: it overflows neither its width nor its height. */
async function expectWhole(element: Locator) {
  await expect(element).toBeVisible();
  await expect(element).not.toHaveCSS("text-overflow", "ellipsis");

  expect(
    await element.evaluate((node) => [
      Math.max(0, node.scrollWidth - node.clientWidth),
      Math.max(0, node.scrollHeight - node.clientHeight),
    ]),
  ).toEqual([0, 0]);
}

/** How many lines of text an element takes. */
const linesOf = (element: Locator) =>
  element.evaluate((node) =>
    Math.round(
      node.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(node).lineHeight),
    ),
  );

async function boxOf(element: Locator) {
  const box = await element.boundingBox();

  if (box === null) {
    throw new Error("The element is not drawn.");
  }

  return box;
}

/** The ten names of a story, each of 30 to 40 characters. */
async function namesOf(page: Page) {
  const names = await page.locator('[data-slot="planned-name"]').allInnerTexts();

  expect(names).toHaveLength(10);

  for (const name of names) {
    expect(name.length).toBeGreaterThanOrEqual(30);
    expect(name.length).toBeLessThanOrEqual(40);
  }

  return names;
}

const SCREENS = [
  { language: "English", id: "planned-plannedlist--on-the-screen" },
  { language: "French", id: "planned-plannedlist--on-the-screen-french" },
];

for (const { language, id } of SCREENS) {
  for (const width of [1024, 1440, 1920]) {
    test(`ten planned payments with names of 30 to 40 characters at ${width} px in ${language}: every name is whole`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await openStory(page, id);
      await namesOf(page);

      for (const row of await rows(page).all()) {
        const name = row.locator('[data-slot="planned-name"]');
        const next = row.locator('[data-slot="planned-next"]');
        const amount = row.locator('[data-slot="planned-amount"]');

        await expectWhole(name);
        expect(await linesOf(name)).toBeLessThanOrEqual(2);
        expect((await boxOf(name)).width).toBeGreaterThanOrEqual(144);
        // The name keeps to its column, and what is beneath it too.
        await expectWhole(row.locator('[data-slot="planned-facts"]'));
        expect((await boxOf(name)).x + (await boxOf(name)).width).toBeLessThanOrEqual(
          (await boxOf(next)).x,
        );
        // The amount on one line, and the state's chip alone, whole.
        expect(await linesOf(amount)).toBe(1);
        expect(
          await row
            .locator('[data-slot="status-chip"] > span')
            .last()
            .evaluate((node) => node.scrollWidth - node.clientWidth),
        ).toBe(0);
      }
    });
  }

  test(`at 390 px in ${language}, each row shows the name, the next date and the amount, nothing cut but the name past 40 characters`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openStory(page, id);
    await namesOf(page);

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);

    for (const row of await rows(page).all()) {
      const next = row.locator('[data-slot="planned-next"]');
      const amount = row.locator('[data-slot="planned-amount"]');

      await expectWhole(row.locator('[data-slot="planned-name"]'));
      await expectWhole(next);
      await expect(amount).toBeVisible();
      expect(await linesOf(amount)).toBe(1);
      expect((await boxOf(amount)).x + (await boxOf(amount)).width).toBeLessThanOrEqual(390);
      // The rest is on the payment's page.
      await expect(row.locator('[data-slot="planned-facts"]')).toBeHidden();
      await expect(row.locator('[data-slot="planned-latest"]')).toBeHidden();
    }
  });
}

test("the latest occurrence's detail shows in a tooltip, on hovering its chip and on the row's keyboard focus", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStory(page, "planned-plannedlist--on-the-screen");

  const changed = rows(page).nth(2);
  const detail = page.getByRole("tooltip").filter({ visible: true });

  await expect(detail).toHaveCount(0);
  await changed.locator('[data-slot="status-chip"]').hover();
  await expect(detail).toHaveText("€652.10 on Mar 16 (+€12.10)");

  await page.mouse.move(0, 0);
  await expect(detail).toHaveCount(0);

  // The row is the one tab stop: reached from the keyboard, it shows its own detail.
  await rows(page).nth(1).focus();
  await page.keyboard.press("Tab");
  await expect(changed).toBeFocused();
  await expect(detail).toHaveText("€652.10 on Mar 16 (+€12.10)");
  await page.keyboard.press("Tab");
  await expect(rows(page).nth(3)).toBeFocused();
  await expect(detail).toHaveText("Feb 27 · €2,048.60");
});

// An income's chip keeps its whole word and its border beside a long planned payment's name (#483),
// and the name is whole beside it (#485). The story is the list in its block, without the app's
// sidebar (224 px) and with 16 px of padding on each side, as the page has on a phone: 984 px of
// window gives the list its width at 1240 px.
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
    test(`two incomes with long names at ${width.page} px in ${language}: the chip reads ${word} whole, the name whole beside it`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: width.story, height: 800 });
      await openStory(page, id);

      for (const name of NAMES) {
        const title = rows(page).filter({ hasText: name }).locator('[data-slot="planned-title"]');

        const label = title.getByText(name, { exact: true });
        const chip = title.getByText(word, { exact: true });

        await expect(chip).toBeVisible();

        // The chip: its word is not cut, and it does not spill past its column onto the next one.
        expect(await chip.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);

        const column = await boxOf(title);
        const pill = await boxOf(chip);

        expect(pill.x + pill.width).toBeLessThanOrEqual(column.x + column.width);

        // The name: all of it, beside the chip, on two lines at most.
        await expectWhole(label);
        expect((await boxOf(label)).width).toBeGreaterThanOrEqual(144);
        expect(await linesOf(label)).toBeLessThanOrEqual(2);
        expect((await boxOf(label)).x + (await boxOf(label)).width).toBeLessThanOrEqual(pill.x);
      }
    });
  }
}
