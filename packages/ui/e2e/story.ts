import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

declare global {
  interface Window {
    /**
     * Storybook's preview (`PreviewWeb`), which it puts on the window: its current render goes
     * through its phases (`preparing`, `loading`, `rendering`, `playing`, `completing`,
     * `completed`, `afterEach`) to `finished` once the story is mounted and done with.
     */
    __STORYBOOK_PREVIEW__?: { currentRender?: { phase?: string } };
  }
}

/**
 * Waits until a story stands still: Storybook's render of it has finished (mounted, played, its
 * `afterEach` run: no remount of the story is left to come) and the page's fonts are loaded.
 * Before that, Playwright may read the page while Storybook still mounts the story; under Firefox
 * an accessible name read then threw from inside Playwright's own computation (#341). Ask for a
 * role or a name once the story rests.
 *
 * Before its render finishes, Storybook may wait for a story's running animations, up to 5 s at a
 * time: the wait allows for more than one.
 */
export async function storyAtRest(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            window.__STORYBOOK_PREVIEW__?.currentRender?.phase === "finished" &&
            document.fonts.status === "loaded",
        ),
      { timeout: 15_000 },
    )
    .toBe(true);
}

/** Opens a story alone, as `iframe.html` shows it, and waits until it rests (`storyAtRest`). */
export async function openStory(page: Page, id: string): Promise<void> {
  await page.goto(`/iframe.html?id=${id}&viewMode=story`);
  await storyAtRest(page);
}
