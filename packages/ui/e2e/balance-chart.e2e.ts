import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

const STEPS = "/iframe.html?id=accounts-balancechart--steps&viewMode=story";

/**
 * The drawn line between each day and the next, in pixels: the heights it goes through, and the
 * heights of the two balances. The days are evenly spaced and the value axis is linear, so the
 * line's two ends, which every curve goes through, place every day and every balance of the
 * figures' table (the first and last balances of the story differ).
 */
async function drawnBetweenDays(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(STEPS);

  const figure = page.getByRole("figure", { name: "The PEA's cash in October" });
  const line = figure.locator('path[stroke="var(--chart-1)"]').first();

  await expect(line).toBeVisible();

  // The table is closed, its cells are in the DOM all the same.
  const cells = await figure.locator("table tbody tr td:last-child").allTextContents();
  const balances = cells.map((cell) => Number(cell.replaceAll(/[^\d.]/gu, "")));

  expect(balances).toHaveLength(20);

  return line.evaluate((path: SVGPathElement, values) => {
    const length = path.getTotalLength();

    const samples = Array.from({ length: 8001 }, (_, index) =>
      path.getPointAtLength((length * index) / 8000),
    );

    const start = path.getPointAtLength(0);
    const end = path.getPointAtLength(length);
    const first = values[0] ?? 0;
    const perUnit = (end.y - start.y) / ((values.at(-1) ?? 0) - first);
    const perDay = (end.x - start.x) / (values.length - 1);
    const heightOf = (value: number) => start.y + (value - first) * perUnit;

    return values.slice(1).map((next, index) => {
      const from = start.x + index * perDay;
      const heights: Array<number> = [];

      // A pixel inside each day: a step's riser stands on the day itself.
      for (const point of samples) {
        if (point.x > from + 1 && point.x < from + perDay - 1) {
          heights.push(point.y);
        }
      }

      return {
        day: index + 1,
        moved: next !== values[index],
        before: heightOf(values[index] ?? 0),
        after: heightOf(next),
        highest: Math.min(...heights),
        lowest: Math.max(...heights),
      };
    });
  }, balances);
}

/** Half a pixel for the browser's own arithmetic along the path. */
const SLACK = 0.5;

test.describe("the balance chart (#490)", () => {
  test("the line never goes above the higher nor below the lower of two consecutive balances", async ({
    page,
  }) => {
    const days = await drawnBetweenDays(page);

    // A screen's y grows downwards: the higher balance has the smaller y.
    const outside = days.filter(
      (day) =>
        day.highest < Math.min(day.before, day.after) - SLACK ||
        day.lowest > Math.max(day.before, day.after) + SLACK,
    );

    expect(outside).toEqual([]);
  });

  test("a balance that does not move between two days is drawn flat between them", async ({
    page,
  }) => {
    const still = (await drawnBetweenDays(page)).filter((day) => !day.moved);

    expect(still).toHaveLength(16);
    expect(
      still.filter(
        (day) =>
          Math.abs(day.highest - day.before) > SLACK || Math.abs(day.lowest - day.before) > SLACK,
      ),
    ).toEqual([]);
  });

  test("a balance that moves does so on its day, never as a slope towards it", async ({ page }) => {
    const moved = (await drawnBetweenDays(page)).filter((day) => day.moved);

    expect(moved.map((day) => day.day)).toEqual([11, 13, 19]);
    expect(
      moved.filter(
        (day) =>
          Math.abs(day.highest - day.before) > SLACK || Math.abs(day.lowest - day.before) > SLACK,
      ),
    ).toEqual([]);
  });
});
