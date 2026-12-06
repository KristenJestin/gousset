import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

// Lines over several months and years (#456, #288): where a month starts in a list, a separator says
// which, with its year in another than the current one, over the first line of it. It is no row:
// never focused, out of the rows' count, hidden from screen readers (each day says its month), with
// no motion of its own. The day column holds a day with its year on one line, on the narrowest
// phone too.

const story = (id: string) => `/iframe.html?id=${id}&viewMode=story`;

const separators = (page: Page) => page.locator('[data-slot="month-separator"]');

/** The months of the `OverSeveralMonths` stories, then of the `OverSeveralYears` ones. */
const MONTHS = ["March", "February", "January"];

const OPERATIONS_YEARS = [
  "November",
  "January",
  "December 2025",
  "May 2025",
  "January 2024",
  "January 2016",
];

const ACCOUNT_YEARS = ["November", "January", "December 2025", "January 2024", "January 2016"];

/** No motion of its own: no transition, no animation. */
async function staysStill(element: Locator) {
  await expect(element).toHaveCSS("transition-duration", "0s");
  await expect(element).toHaveCSS("animation-name", "none");
}

/** On one line, never cut. */
async function fitsOnOneLine(day: Locator) {
  const fits = await day.evaluate((element) => {
    const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);

    return (
      element.scrollWidth <= element.clientWidth &&
      element.getBoundingClientRect().height <= lineHeight
    );
  });

  expect(fits).toBe(true);
}

/** The separators are no rows: hidden from screen readers, never focused, nothing to press. */
async function expectNoRows(page: Page) {
  for (const separator of await separators(page).all()) {
    await expect(separator).toHaveAttribute("aria-hidden", "true");
    await expect(separator).not.toHaveAttribute("tabindex");
    await expect(separator.locator("a, button, input, [tabindex]")).toHaveCount(0);
    await staysStill(separator);
  }
}

const rows = (page: Page) => page.getByRole("list", { name: "Operations" }).getByRole("listitem");

const lines = (page: Page) => page.locator('[data-slot="account-lines"] > li');

test.describe("OperationsList over several months and years", () => {
  test("says where each month starts, over its first line", async ({ page }) => {
    await page.goto(story("operations-operationslist--over-several-months"));

    await expect(separators(page)).toHaveText(MONTHS);
    await expect(rows(page)).toHaveCount(4);
    await expect(rows(page).nth(1).locator('[data-slot="month-separator"]')).toHaveText("February");
    await expect(rows(page).nth(2).locator('[data-slot="month-separator"]')).toHaveCount(0);
  });

  test("says the year of a month of another year", async ({ page }) => {
    await page.goto(story("operations-operationslist--over-several-years"));

    await expect(separators(page)).toHaveText(OPERATIONS_YEARS);
    await expect(rows(page)).toHaveCount(7);
    await expect(rows(page).nth(2).locator('[data-slot="month-separator"]')).toHaveText(
      "December 2025",
    );
    await expect(rows(page).nth(3).locator('[data-slot="month-separator"]')).toHaveCount(0);
  });

  test("the separators are no rows: out of the count, never focused, still", async ({ page }) => {
    await page.goto(story("operations-operationslist--over-several-years"));
    await expect(separators(page)).toHaveCount(6);

    for (const row of await rows(page).all()) {
      await expect(row).toHaveAttribute("aria-setsize", "7");
    }

    await expectNoRows(page);
  });

  test("on the narrowest phone, a day with its year holds on one line", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(story("operations-operationslist--over-several-years-on-phone"));

    const days = page.locator('[data-slot="operation-day"]');

    await expect(days.nth(2)).toHaveText("Dec 31, 2025");

    for (const day of await days.all()) {
      await fitsOnOneLine(day);
    }
  });
});

/**
 * One frame of the fold: where the month's bands are drawn, the most a row covers the next, a row
 * folding whole or down to its separator, and what was drawn where, to say why when it fails.
 */
type FoldFrame = {
  bands: ReadonlyArray<number>;
  overlap: number;
  folding: boolean;
  holding: boolean;
  drawn: string;
};

/** Samples every frame for 600 ms from the press on `button` ("Accept the first line of December"). */
async function foldFrames(page: Page, button: string): Promise<Array<FoldFrame>> {
  const frames = page.evaluate(
    ({ month, duration }) => {
      // Runs in the page: everything it needs is in its arguments.
      const drawn = (band: Element) =>
        band.textContent === month &&
        getComputedStyle(band).visibility === "visible" &&
        band.getBoundingClientRect().height > 0;

      // What a row draws, cut to its box (a folding row hides what it overflows): its band, when
      // drawn, and its line. A row's bottom border may slide under the next row; these never may.
      const drawnIn = (row: Element) => {
        const box = row.getBoundingClientRect();
        const band = row.querySelector('[data-slot="month-separator"]');
        // The row's own box under its separator: its button is the day alone (#415).
        const line = row.lastElementChild;

        return [band !== null && drawn(band) ? band : null, line].flatMap((piece) => {
          if (piece === null) {
            return [];
          }

          const rect = piece.getBoundingClientRect();
          const top = Math.max(rect.top, box.top);
          const bottom = Math.min(rect.bottom, box.bottom);

          const label = (line?.textContent ?? "").slice(0, 12);
          const name = `${piece === line ? "line" : "band"} ${label}`;

          return bottom - top > 0.5 ? [{ top, bottom, name }] : [];
        });
      };

      const read = (): FoldFrame => {
        const bands = [...document.querySelectorAll('[data-slot="month-separator"]')];
        const rows = [...document.querySelectorAll('[data-slot="operation-row"]')];
        const pieces = rows.flatMap(drawnIn).toSorted((a, b) => a.top - b.top);

        const above = (index: number) => pieces[index]?.bottom ?? 0;
        const covered = pieces.slice(1).map((piece, index) => above(index) - piece.top);
        const overlap = Math.max(0, ...covered);

        const heights = rows.map((row) => row.getBoundingClientRect().height);

        // A row of 48 px on its way to nothing; one at rest at its separator's 32 px is not folding.
        const folding = heights.some(
          (height) => height > 1 && height < 47 && Math.abs(height - 32) > 0.5,
        );

        // A row of 80 px on its way to its separator's 32 px, its line folding.
        const holding = heights.some(
          (height) => height > 33 && height < 79 && Math.abs(height - 48) > 0.5,
        );

        const where = pieces.map(
          ({ name, top, bottom }) => `${name} ${Math.round(top)}-${Math.round(bottom)}`,
        );

        const tops = bands.flatMap((band) =>
          drawn(band) ? [band.getBoundingClientRect().top] : [],
        );

        return { bands: tops, overlap, folding, holding, drawn: where.join("; ") };
      };

      return new Promise<Array<FoldFrame>>((resolve) => {
        document.addEventListener(
          "pointerdown",
          () => {
            const start = performance.now();
            const seen: Array<FoldFrame> = [];

            const sample = () => {
              seen.push(read());

              if (performance.now() - start < duration) {
                requestAnimationFrame(sample);
              } else {
                resolve(seen);
              }
            };

            requestAnimationFrame(sample);
          },
          { once: true, capture: true },
        );
      });
    },
    { month: "December 2025", duration: 600 },
  );

  await page.getByRole("button", { name: button }).click();

  return frames;
}

const FIRST_OF_DECEMBER = "Accept the first line of December";

const SECOND_OF_DECEMBER = "Accept the second line of December";

/** The frame where a drawn piece covers another the most. */
const worstOf = (frames: ReadonlyArray<FoldFrame>) =>
  frames.toSorted((a, b) => b.overlap - a.overlap)[0];

/** How many of the month's separators are drawn at the frames, each count once. */
const bandCounts = (frames: ReadonlyArray<FoldFrame>) => [
  ...new Set(frames.map((frame) => frame.bands.length)),
];

/** The rows of the list as they stand: each one's top, from the list's, and height. */
const standing = (page: Page) =>
  page.locator('[data-slot="operation-row"]').evaluateAll((found) =>
    found
      .map((row) => {
        const start = row.parentElement?.getBoundingClientRect().top ?? 0;
        const { top, height } = row.getBoundingClientRect();

        return [Math.round(top - start), Math.round(height)] as const;
      })
      .toSorted(([a], [b]) => a - b),
  );

test.describe("OperationsList, reviewing over several months", () => {
  // December 2025 is a month of another year: a year's start behaves the same.
  test("the line that opened a month folds under its separator, which stays still", async ({
    page,
  }) => {
    await page.goto(story("operations-operationslist--reviewing-over-months"));
    await expect(separators(page)).toHaveText(OPERATIONS_YEARS);

    const frames = await foldFrames(page, FIRST_OF_DECEMBER);
    const worst = worstOf(frames);
    const tops = frames.flatMap((frame) => frame.bands);

    // Only the line folds: its row goes down to the separator's height, frame by frame.
    expect(frames.some((frame) => frame.holding)).toBe(true);
    // One separator at every frame, never two, where it was.
    expect(bandCounts(frames)).toEqual([1]);
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
    expect(worst?.overlap ?? 0, worst?.drawn).toBeLessThanOrEqual(1);

    // It is the next row's now, and every row stands at its place: each of the six starts a month.
    const next = page.locator('[data-slot="operation-row"]', { hasText: "Dec 3, 2025" });

    await expect(next.locator('[data-slot="month-separator"]')).toHaveText("December 2025");
    await expect(separators(page)).toHaveText(OPERATIONS_YEARS);
    await expect
      .poll(() => standing(page))
      .toEqual([0, 80, 160, 240, 320, 400].map((y) => [y, 80]));
  });

  test("a line that opens no month still folds away, covering none", async ({ page }) => {
    await page.goto(story("operations-operationslist--reviewing-over-months"));
    await expect(separators(page)).toHaveCount(6);

    const frames = await foldFrames(page, SECOND_OF_DECEMBER);
    const worst = worstOf(frames);

    expect(frames.some((frame) => frame.folding)).toBe(true);
    expect(bandCounts(frames)).toEqual([1]);
    expect(worst?.overlap ?? 0, worst?.drawn).toBeLessThanOrEqual(1);
    await expect(separators(page)).toHaveText(OPERATIONS_YEARS);
  });

  for (const [which, button] of [
    ["the line that opened a month", FIRST_OF_DECEMBER],
    ["a line that opens none", SECOND_OF_DECEMBER],
  ] as const) {
    test(`under reduced motion, ${which} does not fold`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(story("operations-operationslist--reviewing-over-months"));
      await expect(separators(page)).toHaveCount(6);

      const frames = await foldFrames(page, button);

      expect(frames.some((frame) => frame.folding || frame.holding)).toBe(false);
      expect(bandCounts(frames)).toEqual([1]);
      await expect(separators(page)).toHaveText(OPERATIONS_YEARS);
    });
  }
});

test.describe("AccountLines over several months and years", () => {
  test("says where each month starts, over its first line", async ({ page }) => {
    await page.goto(story("accounts-accountlines--over-several-months"));

    await expect(separators(page)).toHaveText(MONTHS);
    await expect(lines(page)).toHaveCount(4);
    await expect(lines(page).nth(2).locator('[data-slot="month-separator"]')).toHaveCount(0);
    await expectNoRows(page);
  });

  test("says the year of a month of another year", async ({ page }) => {
    await page.goto(story("accounts-accountlines--over-several-years"));

    await expect(separators(page)).toHaveText(ACCOUNT_YEARS);
    await expect(lines(page)).toHaveCount(6);
    await expect(lines(page).nth(2).locator('[data-slot="month-separator"]')).toHaveText(
      "December 2025",
    );
    await expect(lines(page).nth(3).locator('[data-slot="month-separator"]')).toHaveCount(0);
    await expectNoRows(page);
  });

  test("on the narrowest phone, a day with its year holds on one line", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(story("accounts-accountlines--over-several-years-on-phone"));

    for (const day of await page.locator('[data-slot="account-line-day"]').all()) {
      await fitsOnOneLine(day);
    }
  });
});
