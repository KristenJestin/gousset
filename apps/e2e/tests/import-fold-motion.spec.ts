import type { Locator } from "@playwright/test";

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

test("motion: a month's files unfold in place, over 250 ms", async ({ page, app, user }) => {
  await fullMotion(page);
  await seedImports(page, app, user, data, "import-fold-motion");

  const november = page.getByRole("button", { name: /^November 2026/ });
  const content = page.locator('[data-slot="import-fold"]').filter({ has: november });

  await november.click();

  const opened = content.locator('[data-slot="unfold"]').first();
  const started = Date.now();

  // Under way at first, faded out; whole once the 250 ms are over.
  expect(await opacityOf(opened)).toBeLessThan(1);
  await expect(opened).toHaveCSS("opacity", "1");
  expect(Date.now() - started).toBeLessThan(1500);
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
