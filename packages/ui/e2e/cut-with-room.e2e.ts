import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { openStory } from "./story";

// Nothing is cut where there is room (#494): the filter bar's placeholder and choices, the
// operations' category column (cut at its start, on one line, since #558), the investments'
// securities. No motion: all of it is static.
// Planned payments' names and chips are `planned-list.e2e.ts`'s (#485).

/** Nothing of an element's text is cut: it overflows neither its width nor its height. */
async function expectWhole(element: Locator) {
  await expect(element).toBeVisible();

  expect(
    await element.evaluate((node) => [
      Math.max(0, node.scrollWidth - node.clientWidth),
      Math.max(0, node.scrollHeight - node.clientHeight),
    ]),
    await element.innerText(),
  ).toEqual([0, 0]);
}

/** How many lines of text an element takes. */
const linesOf = (element: Locator) =>
  element.evaluate((node) =>
    Math.round(
      node.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(node).lineHeight),
    ),
  );

/** The room an input has left once its placeholder is written in it, in pixels. */
const placeholderRoom = (input: Locator) =>
  input.evaluate((node) => {
    const context = document.createElement("canvas").getContext("2d");

    if (context === null) {
      throw new Error("No canvas to measure with.");
    }

    const style = getComputedStyle(node);

    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;

    return (
      node.clientWidth -
      Number.parseFloat(style.paddingLeft) -
      Number.parseFloat(style.paddingRight) -
      context.measureText(node.getAttribute("placeholder") ?? "").width
    );
  });

const SCHEMES = ["light", "dark"] as const;
const WIDTHS = [1440, 1024] as const;

async function show(page: Page, id: string, width: number, scheme: (typeof SCHEMES)[number]) {
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  await page.setViewportSize({ width, height: 900 });
  await openStory(page, id);
}

const BARS = [
  {
    id: "operations-operationsfilters--on-the-screen",
    what: "in English",
    choices: ["All accounts", "All subjects"],
  },
  {
    id: "operations-operationsfilters--on-the-screen-french",
    what: "in French",
    choices: ["Tous les comptes", "Tous les sujets"],
  },
  {
    id: "operations-operationsfilters--on-the-screen-chosen",
    what: "with an account chosen",
    choices: ["Current account", "All subjects"],
  },
];

const LISTS = [
  { id: "operations-operationslist--on-the-screen", what: "in English", badge: "To review" },
  { id: "operations-operationslist--on-the-screen-french", what: "in French", badge: "À vérifier" },
];

const SPLITS = [
  { id: "investments-investmentfigures--split-on-the-screen", what: "in English" },
  { id: "investments-investmentfigures--split-on-the-screen-french", what: "in French" },
];

for (const scheme of SCHEMES) {
  for (const width of WIDTHS) {
    for (const { id, what, choices } of BARS) {
      test(`at ${width} px, ${scheme}, ${what}, the placeholder and the filters' choices are whole`, async ({
        page,
      }) => {
        await show(page, id, width, scheme);

        const bar = page.locator('[data-slot="operations-filters"]');

        expect(await placeholderRoom(bar.locator('input[type="search"]'))).toBeGreaterThanOrEqual(
          0,
        );
        expect(
          await bar.evaluate((node) => node.scrollWidth - node.clientWidth),
          "nothing runs past the bar",
        ).toBeLessThanOrEqual(0);

        // Under 1,024 px of bar the choices are folded into the Filters sheet.
        if (width === 1440) {
          for (const choice of choices) {
            await expectWhole(bar.getByText(choice, { exact: true }).filter({ visible: true }));
          }
        }
      });
    }

    for (const { id, what, badge } of LISTS) {
      test(`at ${width} px, ${scheme}, ${what}, no category takes a second line and no badge is cut inside a word`, async ({
        page,
      }) => {
        await show(page, id, width, scheme);

        const list = page.getByRole("list", { name: "Operations" });

        const categories = list
          .locator('[data-slot="operation-category-name"]')
          .filter({ visible: true });

        // Under 768 px of list there is no category column.
        await expect(categories).toHaveCount(width === 1440 ? 7 : 0);

        // A category stays on one line, cut at its start when too long (#558, `category-cut.e2e.ts`).
        for (const category of await categories.all()) {
          await expect(category).toBeVisible();
          expect(await linesOf(category)).toBe(1);
        }

        for (const row of await list.getByRole("listitem").all()) {
          expect((await row.boundingBox())?.height, "the row keeps its height").toBe(48);
        }

        await expectWhole(list.getByText(badge, { exact: true }).filter({ visible: true }));
      });
    }

    for (const { id, what } of SPLITS) {
      test(`at ${width} px, ${scheme}, ${what}, no security's name is cut`, async ({ page }) => {
        await show(page, id, width, scheme);

        // "By security" joined the positions (#511): each name whole in its row.
        const names = page.locator('[data-slot="position-name"]');

        await expect(names).toHaveCount(2);

        for (const name of await names.all()) {
          await expectWhole(name);
          expect(await linesOf(name)).toBeLessThanOrEqual(2);
        }

        expect(
          await page
            .locator('[data-slot="positions"]')
            .evaluate((node) => node.scrollWidth - node.clientWidth),
          "the names' room does not push the table past its block",
        ).toBeLessThanOrEqual(0);
      });
    }
  }

  for (const { id, what } of SPLITS) {
    test(`at 390 px, ${scheme}, ${what}, a security's name wraps rather than be cut`, async ({
      page,
    }) => {
      await show(page, id, 390, scheme);

      const names = page.locator('[data-slot="position-name"]');

      await expect(names).toHaveCount(2);

      for (const name of await names.all()) {
        await expectWhole(name);
      }
    });
  }
}
