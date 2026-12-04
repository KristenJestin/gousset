import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

// Lines over several years (#288): where a list crosses into another year, a separator says which,
// over the first line of it. It is no row: never focused, out of the rows' count, hidden from
// screen readers (each day says its year), with no motion of its own. The day column holds a day
// with its year on one line, on the narrowest phone too.

const story = (id: string) => `/iframe.html?id=${id}&viewMode=story`;

const separators = (page: Page) => page.locator('[data-slot="year-separator"]');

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

test.describe("OperationsList over several years", () => {
  test("says where each other year starts, over its first line", async ({ page }) => {
    await page.goto(story("operations-operationslist--over-several-years"));

    await expect(separators(page)).toHaveText(["2025", "2024", "2016"]);
    await expect(rows(page)).toHaveCount(7);
    // The current year's lines have none; the first line of 2025 has its year over it.
    await expect(rows(page).nth(1).locator('[data-slot="year-separator"]')).toHaveCount(0);
    await expect(rows(page).nth(2).locator('[data-slot="year-separator"]')).toHaveText("2025");
    await expect(rows(page).nth(3).locator('[data-slot="year-separator"]')).toHaveCount(0);
  });

  test("the separators are no rows: out of the count, never focused, still", async ({ page }) => {
    await page.goto(story("operations-operationslist--over-several-years"));
    await expect(separators(page)).toHaveCount(3);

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
 * One frame of the fold: the year's bands drawn, the most a row covers the next, a row folding, and
 * what was drawn where, to say why when it fails.
 */
type FoldFrame = { bands: number; overlap: number; folding: boolean; drawn: string };

/** Samples every frame for 600 ms from the press on `button` ("Accept the first line of 2025"). */
async function foldFrames(page: Page, button: string): Promise<Array<FoldFrame>> {
  const frames = page.evaluate(
    ({ year, duration }) => {
      // Runs in the page: everything it needs is in its arguments.
      const drawn = (band: Element) =>
        band.textContent === year &&
        getComputedStyle(band).visibility === "visible" &&
        band.getBoundingClientRect().height > 0;

      // What a row draws, cut to its box (a folding row hides what it overflows): its band, when
      // drawn, and its line. A row's bottom border may slide under the next row; these never may.
      const drawnIn = (row: Element) => {
        const box = row.getBoundingClientRect();
        const band = row.querySelector('[data-slot="year-separator"]');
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
        const bands = [...document.querySelectorAll('[data-slot="year-separator"]')];
        const rows = [...document.querySelectorAll('[data-slot="operation-row"]')];
        const pieces = rows.flatMap(drawnIn).toSorted((a, b) => a.top - b.top);

        const above = (index: number) => pieces[index]?.bottom ?? 0;
        const covered = pieces.slice(1).map((piece, index) => above(index) - piece.top);
        const overlap = Math.max(0, ...covered);

        const folding = rows.some((row) => {
          const { height } = row.getBoundingClientRect();

          return height > 1 && height < 47;
        });

        const where = pieces.map(
          ({ name, top, bottom }) => `${name} ${Math.round(top)}-${Math.round(bottom)}`,
        );

        return { bands: bands.filter(drawn).length, overlap, folding, drawn: where.join("; ") };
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
    { year: "2025", duration: 600 },
  );

  await page.getByRole("button", { name: button }).click();

  return frames;
}

const FIRST_OF_2025 = "Accept the first line of 2025";

const SECOND_OF_2025 = "Accept the second line of 2025";

/** The frame where a drawn piece covers another the most. */
const worstOf = (frames: ReadonlyArray<FoldFrame>) =>
  frames.toSorted((a, b) => b.overlap - a.overlap)[0];

test.describe("OperationsList, reviewing over several years", () => {
  // The rare case: the next line takes the year's separator over, so nothing folds or slides.
  test("the line that opened a year goes at once; the next takes its year, never twice", async ({
    page,
  }) => {
    await page.goto(story("operations-operationslist--reviewing-over-years"));
    await expect(separators(page)).toHaveText(["2025", "2024", "2016"]);

    const frames = await foldFrames(page, FIRST_OF_2025);
    // Motion may draw a moved row where it was for the frame of the change, no more.
    const worst = worstOf(frames.slice(2));

    expect(frames.some((frame) => frame.folding)).toBe(false);
    expect(Math.max(...frames.map((frame) => frame.bands))).toBe(1);
    expect(worst?.overlap ?? 0, worst?.drawn).toBeLessThanOrEqual(1);

    const next = page.locator('[data-slot="operation-row"]', { hasText: "Dec 3, 2025" });

    await expect(next.locator('[data-slot="year-separator"]')).toHaveText("2025");
    await expect(separators(page)).toHaveText(["2025", "2024", "2016"]);
  });

  test("a line that opens no year still folds away, covering none", async ({ page }) => {
    await page.goto(story("operations-operationslist--reviewing-over-years"));
    await expect(separators(page)).toHaveCount(3);

    const frames = await foldFrames(page, SECOND_OF_2025);
    const worst = worstOf(frames);

    expect(frames.some((frame) => frame.folding)).toBe(true);
    expect(Math.max(...frames.map((frame) => frame.bands))).toBe(1);
    expect(worst?.overlap ?? 0, worst?.drawn).toBeLessThanOrEqual(1);
    await expect(separators(page)).toHaveText(["2025", "2024", "2016"]);
  });

  test("under reduced motion, neither line folds", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(story("operations-operationslist--reviewing-over-years"));
    await expect(separators(page)).toHaveCount(3);

    const frames = await foldFrames(page, SECOND_OF_2025);

    expect(frames.some((frame) => frame.folding)).toBe(false);
    expect(Math.max(...frames.map((frame) => frame.bands))).toBe(1);
    await expect(separators(page)).toHaveText(["2025", "2024", "2016"]);
  });
});

test.describe("AccountLines over several years", () => {
  test("says where each other year starts, over its first line", async ({ page }) => {
    await page.goto(story("accounts-accountlines--over-several-years"));

    await expect(separators(page)).toHaveText(["2025", "2024", "2016"]);
    await expect(lines(page)).toHaveCount(6);
    await expect(lines(page).nth(2).locator('[data-slot="year-separator"]')).toHaveText("2025");
    await expect(lines(page).nth(3).locator('[data-slot="year-separator"]')).toHaveCount(0);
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
