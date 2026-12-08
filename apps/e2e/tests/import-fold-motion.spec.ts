import type { Locator, Page } from "@playwright/test";

import { IMPORTED, seedImports } from "../src/import-history";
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

/** The opacity of each thing a fold unfolded, as drawn now. */
const opacitiesOf = (unfolded: Locator) =>
  unfolded.evaluateAll((elements) =>
    elements.map((element) => Number(getComputedStyle(element).opacity)),
  );

const NOVEMBER_FILES = IMPORTED.filter((each) => each.at.startsWith("2026-11")).length;

/**
 * Holds every animation an unfold inside a month's fold starts from now on, and gives them back.
 * Its 250 ms can be over before a slow runner reads anything, and a stalled page draws no frame of
 * them: held, the test moves them itself. A playback rate of 0, not a pause, which Motion undoes by
 * setting their start time.
 */
const holdUnfolds = (page: Page) =>
  page.evaluateHandle(() => {
    const held: Array<Animation> = [];
    const animate = Element.prototype.animate;

    Element.prototype.animate = function (keyframes, options) {
      const animation = animate.call(this, keyframes, options);

      if (this.matches('[data-slot="import-fold"] [data-slot="unfold"]')) {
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

  // The month's files are read once it opens, and each unfolds as it arrives: all of them there
  // before any is moved.
  await expect(content.locator('[data-slot="import-done"]')).toHaveCount(NOVEMBER_FILES);

  const unfolded = content.locator('[data-slot="unfold"]');
  const unfolds = await unfolded.count();
  const each = (value: number) => Array.from({ length: unfolds }, () => value);

  // Each one's clip and fade, over 250 ms.
  await expect
    .poll(() =>
      held.evaluate((animations) =>
        animations.map((animation) => animation.effect?.getComputedTiming().endTime),
      ),
    )
    .toEqual(Array.from({ length: 2 * unfolds }, () => 250));

  const seek = (time: number) =>
    held.evaluate((animations, to) => {
      for (const animation of animations) {
        animation.currentTime = to;
      }
    }, time);

  // Faded out at first, under way halfway, whole at the end.
  expect(await opacitiesOf(unfolded)).toEqual(each(0));
  await seek(125);

  const halfway = await opacitiesOf(unfolded);

  expect(halfway.filter((opacity) => opacity <= 0 || opacity >= 1)).toEqual([]);
  await seek(250);
  expect(await opacitiesOf(unfolded)).toEqual(each(1));

  // Let go, it ends there and stays.
  await held.evaluate((animations) => {
    for (const animation of animations) {
      animation.playbackRate = 1;
      animation.play();
    }
  });
  await expect.poll(() => opacitiesOf(unfolded)).toEqual(each(1));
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
