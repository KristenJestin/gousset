import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { openStory } from "./story";

const story = (component: string, name: string) =>
  `/iframe.html?id=import-${component}--${name}&viewMode=story`;

/**
 * Presses the button named `trigger` and, from that press, samples at every frame for half a
 * second the clip of the first element `selector` matches ("none" while there is none). Returns
 * the distinct clips it took while it appeared (its absence left out): `Unfold` reveals its content
 * by its clip, never by its height.
 */
async function clipsWhileAppearing(page: Page, trigger: string, selector: string) {
  const samples = page.evaluate((matched) => {
    const value = () => {
      const element = document.querySelector(matched);

      return element === null ? "none" : getComputedStyle(element).clipPath;
    };

    return new Promise<Array<string>>((resolve) => {
      const seen: Array<string> = [];

      document.addEventListener(
        "pointerdown",
        () => {
          const start = performance.now();

          const sample = () => {
            seen.push(value());

            if (performance.now() - start < 500) {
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
  }, selector);

  await page.getByRole("button", { name: trigger }).click();

  return new Set((await samples).filter((sample) => sample !== "none")).size;
}

/** A drag of made-up files, as the browser hands it to the page. */
async function draggedFiles(page: Page) {
  return page.evaluateHandle(() => {
    const transfer = new DataTransfer();

    transfer.items.add(new File(["OFXHEADER:100"], "statement_october.ofx"));
    transfer.items.add(new File(["!Type:Bank"], "savings.qif"));

    return transfer;
  });
}

/**
 * Playwright's Firefox kills the page's content process when a synthetic drag carries a
 * `DataTransfer` handle ("Page crashed", on every drag check): a crash of the browser under test,
 * not of the zone. Chromium and the phone run them.
 */
const NO_SYNTHETIC_DRAG = "Playwright's Firefox crashes on a synthetic drag with files";

const FILES = [
  { name: "statement_october.ofx", mimeType: "application/x-ofx", buffer: Buffer.from("OFX") },
  { name: "savings.qif", mimeType: "application/qif", buffer: Buffer.from("!Type:Bank") },
];

test.describe("FileDrop", () => {
  test("choosing files hands every one of them at once", async ({ page }) => {
    await page.goto(story("file-drop", "default"));
    await page.locator('[data-slot="file-drop-input"]').setInputFiles(FILES);
    await expect(page.getByTestId("received")).toHaveText(
      "Call 1: statement_october.ofx, savings.qif",
    );
  });

  test("its button opens the file picker from the keyboard, for several files", async ({
    page,
  }) => {
    await page.goto(story("file-drop", "default"));

    const button = page.getByRole("button", { name: "Choose files" });

    await expect(button).toHaveAccessibleDescription("OFX, QIF, CAMT.053, MT940 or CSV");
    // A press before the button works is lost (button.tsx, `data-hydrated`): wait for what is
    // drawn to say it works, then focus and press the button as it is now, in one step.
    await expect(button).toHaveAttribute("data-hydrated", "");

    const chooser = page.waitForEvent("filechooser");

    await button.press("Enter");

    const picker = await chooser;

    expect(picker.isMultiple()).toBe(true);
    await picker.setFiles(FILES);
    await expect(page.getByTestId("received")).toHaveText(
      "Call 1: statement_october.ofx, savings.qif",
    );
  });

  test("files dragged over it light the zone up, and dropping them hands them over", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name === "firefox", NO_SYNTHETIC_DRAG);
    await page.goto(story("file-drop", "default"));

    const zone = page.getByRole("group", { name: "Drop your statements here" });
    const transfer = await draggedFiles(page);

    await expect(zone).not.toHaveAttribute("data-dragging");
    await zone.dispatchEvent("dragenter", { dataTransfer: transfer });
    await zone.dispatchEvent("dragover", { dataTransfer: transfer });
    await expect(zone).toHaveAttribute("data-dragging", "true");
    await expect(zone).toHaveCSS("transition-duration", "0.15s");
    await expect(zone).toHaveCSS("transition-timing-function", "cubic-bezier(0, 0, 0.2, 1)");
    await zone.dispatchEvent("drop", { dataTransfer: transfer });
    await expect(zone).not.toHaveAttribute("data-dragging");
    await expect(page.getByTestId("received")).toHaveText(
      "Call 1: statement_october.ofx, savings.qif",
    );
  });

  test("files dragged away leave the zone as it was", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "firefox", NO_SYNTHETIC_DRAG);
    await page.goto(story("file-drop", "default"));

    const zone = page.getByRole("group", { name: "Drop your statements here" });
    const transfer = await draggedFiles(page);

    await zone.dispatchEvent("dragenter", { dataTransfer: transfer });
    await expect(zone).toHaveAttribute("data-dragging", "true");
    await zone.dispatchEvent("dragleave", { dataTransfer: transfer });
    await expect(zone).not.toHaveAttribute("data-dragging");
  });

  test("its zone changes at once under reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(story("file-drop", "default"));
    await expect(page.locator('[data-slot="file-drop"]')).toHaveCSS("transition-duration", "0s");
  });

  test("disabled, it takes no file", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "firefox", NO_SYNTHETIC_DRAG);
    await page.goto(story("file-drop", "disabled"));
    await expect(page.getByRole("button", { name: "Choose files" })).toBeDisabled();

    const zone = page.getByRole("group", { name: "Drop your statements here" });
    const transfer = await draggedFiles(page);

    await zone.dispatchEvent("dragenter", { dataTransfer: transfer });
    await zone.dispatchEvent("drop", { dataTransfer: transfer });
    await expect(zone).not.toHaveAttribute("data-dragging");
    await expect(page.getByTestId("received")).toHaveText("Nothing received yet.");
  });

  test("says its button in French on a French page", async ({ page }) => {
    await page.goto(story("file-drop", "french"));
    await expect(page.getByRole("button", { name: "Choisir des fichiers" })).toBeVisible();
  });
});

/** The files waiting and those imported, in the import screen's lists (#510). */
const waitingFiles = (page: Page) => page.locator('[data-slot="import-waiting-file"]');

const doneFiles = (page: Page) =>
  page.getByRole("list", { name: "December 2026" }).locator('[data-slot="import-done"]');

test.describe("ImportWaiting", () => {
  test("one line per file waiting, in a named list, and no table", async ({ page }) => {
    await page.goto(story("import-history", "default"));
    await expect(page.getByRole("list", { name: "Waiting for you" })).toBeVisible();
    await expect(waitingFiles(page)).toHaveCount(3);
    await expect(page.getByRole("table")).toHaveCount(0);
  });

  test("the file's name comes first, its facts set back under it", async ({ page }) => {
    await page.goto(story("import-history", "default"));

    const first = waitingFiles(page).first();
    const name = first.locator('[data-slot="import-file-name"]');
    const facts = first.locator('[data-slot="import-file-facts"]');

    await expect(facts).toHaveText("OFX · Dec 1 to Dec 7 · 9 lines");
    await expect(name).toHaveCSS("font-weight", "500");
    await expect(facts).toHaveCSS("font-size", "12px");
    expect(await name.evaluate((element) => getComputedStyle(element).color)).not.toBe(
      await facts.evaluate((element) => getComputedStyle(element).color),
    );
    expect((await facts.boundingBox())?.y).toBeGreaterThan((await name.boundingBox())?.y ?? 0);
  });

  test("a file's question unfolds when it appears", async ({ page }) => {
    await page.goto(story("import-history", "opening-row"));
    // Nothing, then the clips on the way, then the whole content.
    expect(
      await clipsWhileAppearing(
        page,
        "Ask for the account",
        '[data-slot="import-waiting-file"] [data-slot="unfold"]',
      ),
    ).toBeGreaterThan(3);
    await expect(page.getByRole("button", { name: "Import into this account" })).toBeVisible();
  });

  test("a file's question appears at once under reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(story("import-history", "opening-row"));
    expect(
      await clipsWhileAppearing(
        page,
        "Ask for the account",
        '[data-slot="import-waiting-file"] [data-slot="unfold"]',
      ),
    ).toBeLessThanOrEqual(2);
  });
});

/** The first of two imported lines: the one that arrives once the import finishes. */
const ARRIVING = '[data-slot="import-done"]:first-child:nth-last-child(2) [data-slot="unfold"]';

test.describe("ImportDone", () => {
  test("says each count with what it counts, the new lines in the ink's weight", async ({
    page,
  }) => {
    await page.goto(story("import-history", "default"));

    const first = doneFiles(page).first();
    const added = first.locator('[data-figure="added"]');

    await expect(added).toHaveText("3 new");
    await expect(added).toHaveCSS("font-weight", "500");
    await expect(first.locator('[data-figure="known"]')).toHaveText("41 already known");
    // A finished file stays quiet: no state to read, no summary under it.
    await expect(first.locator('[data-slot="status-chip"]')).toHaveCount(0);
  });

  test("the link to review shows only on a file with lines to review", async ({ page }) => {
    await page.goto(story("import-history", "default"));
    await expect(doneFiles(page).nth(0).getByRole("link", { name: "1 to review" })).toBeVisible();
    await expect(doneFiles(page).nth(1).locator('[data-figure="review"]')).toHaveCount(0);
  });

  test("a file undone says so in place of its counts", async ({ page }) => {
    await page.goto(story("import-history", "default"));

    const undone = doneFiles(page).nth(3);

    await expect(undone).toHaveAttribute("data-undone", "true");
    await expect(undone.locator('[data-figure="undone"]')).toHaveText("Undone");
    await expect(undone.locator('[data-figure="added"]')).toHaveCount(0);
    await expect(undone.locator('[data-figure="known"]')).toHaveCount(0);
  });

  test("says the page's note under a file's line, and none without one", async ({ page }) => {
    await page.goto(story("import-history", "default"));
    await expect(doneFiles(page).nth(2).locator('[data-slot="import-done-note"]')).toHaveText(
      /^This file's balance looks empty and was ignored/,
    );
    await expect(doneFiles(page).first().locator('[data-slot="import-done-note"]')).toHaveCount(0);
  });

  test("undoing is set back in the line's menu", async ({ page }) => {
    await openStory(page, "import-import-history--default");
    await expect(page.getByRole("menuitem", { name: "Undo this import" })).toHaveCount(0);

    const actions = page.getByRole("button", {
      name: "Actions of riverside-current-2026-12-07.ofx",
    });

    await actions.click();
    await expect(page.getByRole("menuitem", { name: "Undo this import" })).toBeVisible();
  });

  test("a long name keeps its end whole and gives way at its start", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "phone", "A phone shows the name on two lines");
    await page.goto(story("import-history", "long-name"));

    const name = page.locator('[data-slot="import-file-name"]').first();
    const full = "northbank_current-account_statement_full-history_2016-01-01_to_2026-10-31.ofx";

    await expect(name).toHaveAttribute("title", full);
    await expect(name).toHaveText(full);

    const end = name.locator("span").last();

    await expect(end).toHaveText("2016-01-01_to_2026-10-31.ofx");
    // One line, the end inside the cell: nothing of it is cut.
    expect((await name.boundingBox())?.height).toBeLessThanOrEqual(20);
    expect(await end.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  });

  test("on a phone a file's name takes two lines at most, its day left out", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "The narrow line is the phone's");
    await page.goto(story("import-history", "long-name"));

    const name = page.locator('[data-slot="import-file-name"]').first();

    await expect(name).toBeVisible();
    expect((await name.boundingBox())?.height).toBeLessThanOrEqual(40);
    await expect(doneFiles(page).first().getByText("today", { exact: true })).toBeHidden();
  });

  test("a finished file unfolds when it arrives", async ({ page }) => {
    await page.goto(story("import-history", "arriving"));
    await expect(doneFiles(page)).toHaveCount(1);
    expect(await clipsWhileAppearing(page, "Finish the import", ARRIVING)).toBeGreaterThan(3);
    await expect(doneFiles(page)).toHaveCount(2);
  });

  test("a finished file arrives at once under reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(story("import-history", "arriving"));
    await expect(doneFiles(page)).toHaveCount(1);
    expect(await clipsWhileAppearing(page, "Finish the import", ARRIVING)).toBeLessThanOrEqual(2);
    await expect(doneFiles(page)).toHaveCount(2);
  });
});

test.describe("ImportPrompt", () => {
  test("its alert waits in the page, empty and taking no line, until a refusal", async ({
    page,
  }) => {
    await page.goto(story("import-prompt", "default"));

    const alert = page.locator('[data-slot="import-prompt-error"]');

    await expect(alert).toHaveAttribute("role", "alert");
    await expect(alert).toHaveText("");
    await expect(alert).toHaveCSS("display", "block");
    expect((await alert.boundingBox())?.height).toBe(0);
  });

  test("a refusal fades in under the line in 200 ms", async ({ page }) => {
    await page.goto(story("import-prompt", "refused"));

    const refusal = page.locator('[data-slot="import-prompt-error"] span');

    await expect(page.getByRole("alert").filter({ hasText: "no longer exists" })).toBeVisible();
    await expect(refusal).toHaveCSS("animation-duration", "0.2s");
  });

  test("a refusal appears at once under reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(story("import-prompt", "refused"));
    await expect(page.locator('[data-slot="import-prompt-error"] span')).toHaveCSS(
      "animation-duration",
      "0s",
    );
  });

  test("a failure carries its mark; a question waits on the primary's tint", async ({ page }) => {
    await page.goto(story("import-prompt", "failed"));

    const prompt = page.locator('[data-slot="import-prompt"]');

    await expect(prompt.locator("p svg")).toHaveClass(/tabler-icon-alert-circle/);
    await expect(prompt).not.toHaveClass(/bg-primary/);
    await page.goto(story("import-prompt", "default"));
    await expect(prompt).toHaveClass(/bg-primary/);
    await expect(prompt.locator("p svg")).toHaveCount(0);
  });

  test("the account question sits on one line, with no gap", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "phone", "A phone stacks the question");
    await page.goto(story("import-prompt", "default"));

    const prompt = page.locator('[data-slot="import-prompt"]');
    const select = prompt.getByRole("combobox", { name: "Account of statement_october.ofx" });
    const button = prompt.getByRole("button", { name: "Import into this account" });
    const box = await prompt.boundingBox();
    const selectBox = await select.boundingBox();
    const buttonBox = await button.boundingBox();

    // The sentence, the select and the button share one line: the inset is one control high,
    // its edge included.
    expect(box?.height).toBeLessThanOrEqual(52);
    expect(Math.abs((selectBox?.y ?? 0) - (buttonBox?.y ?? 0))).toBeLessThan(2);
    expect(buttonBox?.x).toBeGreaterThan(selectBox?.x ?? 0);
  });

  test("on a phone the account question stacks, its button full width", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "The stacked question is the phone's");
    await page.goto(story("import-prompt", "default"));

    const prompt = page.locator('[data-slot="import-prompt"]');
    const select = await prompt.getByRole("combobox").boundingBox();
    const button = await prompt.getByRole("button").boundingBox();

    expect(button?.y).toBeGreaterThan(select?.y ?? 0);
    expect(Math.abs((button?.width ?? 0) - (select?.width ?? 0))).toBeLessThan(2);
  });
});
