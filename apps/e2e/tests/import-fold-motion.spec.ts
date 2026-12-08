import type { Locator, Page } from "@playwright/test";

import { seedImports } from "../src/import-history";
import { expect, fullMotion, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #510, the import screen's motion (docs/prototypes/1.0/03-import.html, "Motion"), filmed:
// only the `motion-*` projects run this file. A month's line opens its files in place, revealed
// from their top and faded in over 250 ms (ease-out), its chevron turning; under reduced motion
// they are there at once. Each test has a user of its own (`seedImports`).

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** The opacity of what a fold opened, as drawn now. */
const opacityOf = async (content: Locator) =>
  Number(await content.evaluate((element) => getComputedStyle(element).opacity));

/**
 * Holds every animation an unfold starts from now on at its start, and gives them back. Its 250 ms
 * can be over before a slow runner reads anything, and a stalled page draws no frame of them: held,
 * the test moves them itself. A playback rate of 0, not a pause, which Motion undoes by setting
 * their start time.
 */
const holdUnfolds = (page: Page) =>
  page.evaluateHandle(() => {
    const held: Array<Animation> = [];
    const animate = Element.prototype.animate;

    Element.prototype.animate = function (keyframes, options) {
      const animation = animate.call(this, keyframes, options);

      if (this.matches('[data-slot="unfold"]')) {
        animation.playbackRate = 0;
        held.push(animation);
      }

      return animation;
    };

    return held;
  });

test("motion: a month's files unfold in place, over 250 ms", async ({ page, app, user }) => {
  await fullMotion(page);
  await seedImports(page, app, user, data, "import-fold-motion");

  const november = page.getByRole("button", { name: /^November 2026/ });
  const content = page.locator('[data-slot="import-fold"]').filter({ has: november });
  const held = await holdUnfolds(page);

  await november.click();

  const opened = content.locator('[data-slot="unfold"]').first();

  // Its clip and its fade, each over 250 ms.
  await expect
    .poll(() =>
      held.evaluate((animations) =>
        animations.map((animation) => animation.effect?.getComputedTiming().endTime),
      ),
    )
    .toEqual([250, 250]);

  const seek = (time: number) =>
    held.evaluate((animations, to) => {
      for (const animation of animations) {
        animation.currentTime = to;
      }
    }, time);

  // Faded out at first, under way halfway, whole at the end.
  expect(await opacityOf(opened)).toBe(0);
  await seek(125);
  expect(await opacityOf(opened)).toBeGreaterThan(0);
  expect(await opacityOf(opened)).toBeLessThan(1);
  await seek(250);
  expect(await opacityOf(opened)).toBe(1);

  // Let go, it ends there and stays.
  await held.evaluate((animations) => {
    for (const animation of animations) {
      animation.playbackRate = 1;
      animation.play();
    }
  });
  await expect(opened).toHaveCSS("opacity", "1");
});

test("motion: under reduced motion, a month's files are there at once", async ({
  page,
  app,
  user,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await seedImports(page, app, user, data, "import-fold-still");

  const november = page.getByRole("button", { name: /^November 2026/ });
  const content = page.locator('[data-slot="import-fold"]').filter({ has: november });

  await november.click();
  // Within a few frames, never the 250 ms of the move.
  await expect(content.locator('[data-slot="unfold"]').first()).toHaveCSS("opacity", "1", {
    timeout: 150,
  });
});
