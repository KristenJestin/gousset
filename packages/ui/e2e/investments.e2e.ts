import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

// An investment account's positions at their latest price and the price entered by hand (#251),
// their share of the value in their rows, one table at every width (#511); its operations folded by
// month (#511), on their stories.

const story = (name: string) =>
  `/iframe.html?id=investments-investmentfigures--${name}&viewMode=story`;

const settings = (name: string) => `/iframe.html?id=settings-pricesettings--${name}&viewMode=story`;

/** The longest transition of an element, in seconds, as the browser computes it. */
async function transitionSeconds(element: Locator) {
  const durations = await element.evaluate((node) => getComputedStyle(node).transitionDuration);

  return Math.max(...durations.split(",").map((value) => Number.parseFloat(value)));
}

/** Where the sheet's box ends, right and bottom, once it stopped moving. */
async function sheetEdges(sheet: Locator) {
  const box = await sheet.boundingBox();

  return {
    right: Math.round((box?.x ?? 0) + (box?.width ?? 0)),
    bottom: Math.round((box?.y ?? 0) + (box?.height ?? 0)),
    width: Math.round(box?.width ?? 0),
  };
}

const PHONE = { width: 390, height: 844 };

/** The positions' table, and a row of it by its security's name. */
function positionsOf(page: Page) {
  const table = page.getByRole("table", { name: "Positions of Northbank PEA" });

  return { table, row: (name: string) => table.getByRole("row").filter({ hasText: name }) };
}

test.describe("PositionsTable, on a wide screen", () => {
  test.skip(
    ({ isMobile }) => isMobile,
    "The units, the cost, the price and the bars from 1024 px on",
  );

  test("a position with no price says so and why, has no value, and offers to enter a price", async ({
    page,
  }) => {
    await page.goto(story("positions-prices"));

    const { row } = positionsOf(page);
    const bond = row("Euro bond fund");

    await expect(bond).toContainText("No price");
    await expect(bond).toContainText("No symbol found at the source");
    // An unknown figure is said unknown (#511, decision 6): never its cost as a value.
    await expect(bond).not.toContainText("at cost");
    await expect(bond.getByRole("button", { name: "Enter a price" })).toBeVisible();
    // A stale price says how old it is; one entered by hand says so beside its day.
    await expect(row("Emerging Markets ETF")).toContainText("Stale · 8 days old");
    await expect(row("Green Energy ETF")).toContainText("20 Oct., by hand");
    await expect(row("World Index ETF")).toContainText("23 Oct.");
  });

  test("each position's share of the value is a bar in its row, its average cost to the cent", async ({
    page,
  }) => {
    await page.goto(story("positions"));

    const { row } = positionsOf(page);
    const world = row("World Index ETF");

    // "By security" joined the positions (#511, decision 4): no list of its own.
    await expect(page.locator('[data-slot="position-split"]')).toHaveCount(0);
    await expect(world.locator('[data-slot="position-share"]')).toBeVisible();
    await expect(world).toContainText("96.8% of the value");
    await expect(world).toContainText("€142.27");
    await expect(world).not.toContainText("€142.2708");
    await expect(row("Cash").locator('[data-slot="position-share"]')).toBeVisible();
  });

  test("a priced position's menu enters a price; only one entered by hand can be deleted", async ({
    page,
  }) => {
    await page.goto(story("positions-prices"));
    await page.getByRole("button", { name: "Price of Green Energy ETF" }).click();

    const menu = page.getByRole("menu");
    const enter = menu.getByRole("menuitem", { name: "Enter a price" });
    const remove = menu.getByRole("menuitem", { name: "Delete the price entered by hand" });

    await expect(enter).toBeVisible();
    await expect(remove).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();

    await page.getByRole("button", { name: "Price of World Index ETF" }).click();
    await expect(enter).toBeVisible();
    await expect(remove).toHaveCount(0);
  });

  test("the rows stay still: no motion of their own", async ({ page }) => {
    await page.goto(story("positions-prices"));
    await expect(positionsOf(page).row("World Index ETF")).toHaveCSS("animation-name", "none");
  });
});

test.describe("PositionsTable, on a phone", () => {
  test("one table: the position, its value and its gain; Enter a price under a name", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await page.goto(story("positions-prices-phone"));

    const { table, row } = positionsOf(page);

    await expect(table.getByRole("columnheader", { name: "Position" })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Value" })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Gain" })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Units" })).toBeHidden();
    await expect(table.getByRole("columnheader", { name: "Price" })).toBeHidden();

    // Under its name: the row says it again in the price's column, hidden at this width.
    const bond = row("Euro bond fund").getByRole("rowheader");

    await expect(bond.getByText("No symbol found at the source")).toBeVisible();
    await expect(bond.getByRole("button", { name: "Enter a price" })).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );

    expect(overflow).toBeLessThanOrEqual(0);
  });
});

/** The folds of the operations, the open one first. */
const folds = (page: Page) => page.locator('[data-slot="operation-fold"]');

test.describe("InvestmentOperations, folded by month", () => {
  test("the latest month open, the two before it, the rest of the year and older years folded", async ({
    page,
  }) => {
    await page.goto(story("operations"));

    const list = page.getByRole("region", { name: "Operations of Northbank PEA" });

    await expect(folds(page)).toHaveCount(5);
    await expect(list.getByRole("listitem")).toHaveCount(4);
    await expect(list.getByRole("listitem").nth(1)).toContainText("Purchase · 2.2 units");
    await expect(list.getByRole("listitem").nth(1)).toContainText("World Index ETF");

    for (const { title, summary } of [
      { title: "September 2026", summary: "3 operations, a dividend" },
      { title: "August 2026", summary: "4 operations" },
      { title: "Earlier in 2026", summary: "30 operations, a dividend" },
      { title: "2025", summary: "48 operations, a dividend" },
    ]) {
      const fold = list.getByRole("button", { name: title });

      await expect(fold).toContainText(summary);
      await expect(fold).toHaveAttribute("aria-expanded", "false");
    }
  });

  test("a fold opens in place, at once", async ({ page }) => {
    await page.goto(story("operations-opened"));

    const september = page.getByRole("button", { name: "September 2026" });

    await september.click();
    await expect(september).toHaveAttribute("aria-expanded", "true");

    const region = page.getByRole("region", { name: "September 2026" });

    await expect(region.getByRole("listitem")).toHaveCount(3);
    await expect(region.getByRole("listitem").first()).toContainText("Emerging Markets ETF, tax");
    await september.click();
    await expect(region.getByRole("listitem")).toHaveCount(0);
  });

  test("a fold that could not be read offers to try again", async ({ page }) => {
    await page.goto(story("operations-older-failed"));

    const list = page.locator('[data-slot="investment-operations"]');

    await expect(list).toContainText("Older operations could not be loaded.");
    await expect(list.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("the month under way says it has no operation yet", async ({ page }) => {
    await page.goto(story("operations-none-yet"));
    await expect(page.locator('[data-slot="investment-operations"]')).toContainText(
      "November 2026none yet",
    );
  });
});

/** The words of an element that run over two lines: broken inside. */
const brokenWords = (element: Locator) =>
  element.evaluate((node) => {
    const broken: Array<string> = [];
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);

    for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
      for (const word of (text.textContent ?? "").matchAll(/\S+/gu)) {
        const range = document.createRange();

        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);

        if (new Set(Array.from(range.getClientRects(), (box) => Math.round(box.top))).size > 1) {
          broken.push(word[0]);
        }
      }
    }

    return broken;
  });

test.describe("InvestmentOperations, on a phone", () => {
  // The screen's stories give the rows their real width, inside the page's block.
  for (const id of ["split-on-the-screen", "split-on-the-screen-french", "operations-phone"]) {
    test(`${id}: no word of a row is broken inside, each label whole`, async ({ page }) => {
      await page.setViewportSize(PHONE);
      await page.goto(story(id));

      const labels = page.locator('[data-slot="operation-title"], [data-slot="operation-detail"]');

      await expect(labels.first()).toBeVisible();

      for (const label of await labels.all()) {
        expect(await brokenWords(label)).toEqual([]);
        expect(
          await label.evaluate((node) => node.scrollWidth - node.clientWidth),
          await label.innerText(),
        ).toBeLessThanOrEqual(0);
      }
    });
  }

  test("a row's actions are in its menu", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto(story("operations"));

    const row = page.getByRole("listitem").nth(1);

    await expect(row.getByRole("button", { name: "Correct this operation" })).toHaveCount(0);
    await row.getByRole("button", { name: "Actions on Purchase · 2.2 units" }).click();
    await expect(page.getByRole("menuitem", { name: "Correct this operation" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Delete this operation" })).toBeVisible();
  });
});

test.describe("A position's share of the value", () => {
  test("stops at all of it and at none, in its figure as in its bar", async ({ page }) => {
    await page.goto(story("positions-negative-cash"));

    const shares = positionsOf(page).table.locator('[data-slot="position-share"]');

    await expect(shares).toHaveText(["100.0% of the value", "0.0% of the value"]);
  });
});

test.describe("HandPriceForm", () => {
  test("its day and its price, and Cancel closes it", async ({ page }) => {
    await page.goto(story("hand-price"));

    const sheet = page.getByRole("dialog", { name: "Enter a price" });

    await expect(sheet).toContainText("Euro bond fund: one unit's price on a day, in EUR.");
    await expect(sheet.getByRole("textbox", { name: "Price" })).toHaveValue("101,80");
    await expect(sheet.getByRole("button", { name: "Save the price" })).toBeVisible();
    await sheet.getByRole("button", { name: "Cancel" }).click();
    await expect(sheet).toBeHidden();
  });

  test("a refusal shows under its field", async ({ page }) => {
    await page.goto(story("hand-price-refused"));

    const sheet = page.getByRole("dialog", { name: "Enter a price" });
    const price = sheet.getByRole("textbox", { name: "Price" });

    await expect(price).toHaveAttribute("aria-invalid", "true");
    await expect(price).toHaveAccessibleDescription(/Enter a number above zero/);
  });

  test("it slides in from the right in 300 ms and out in 200 ms; not under reduced motion", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "A side sheet from 768 px on");
    await page.goto(story("hand-price"));

    const sheet = page.getByRole("dialog", { name: "Enter a price" });
    const width = page.viewportSize()?.width ?? 0;

    await expect(sheet).toBeVisible();
    expect(await transitionSeconds(sheet)).toBe(0.3);
    // Along the right edge, once in place.
    await expect.poll(async () => (await sheetEdges(sheet)).right).toBe(width);

    // The watch is in place before Escape: the exit's mark would otherwise come before it.
    const watch = await sheet.evaluateHandle((node) => ({
      leaving: new Promise<string>((resolve) => {
        const observer = new MutationObserver(() => {
          if (node.hasAttribute("data-ending-style")) {
            observer.disconnect();
            resolve(getComputedStyle(node).transitionDuration);
          }
        });

        observer.observe(node, { attributes: true, attributeFilter: ["data-ending-style"] });
      }),
    }));

    await page.keyboard.press("Escape");

    const leaving = await watch.evaluate((held) => held.leaving);

    expect(Number.parseFloat(leaving)).toBe(0.2);
    await expect(sheet).toBeHidden();

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByRole("button", { name: "Enter a price" }).click();
    await expect(sheet).toBeVisible();
    expect(await transitionSeconds(sheet)).toBe(0);
  });

  test("on a phone it rises from the bottom in 300 ms, its whole width", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto(story("hand-price-phone"));

    const sheet = page.getByRole("dialog", { name: "Enter a price" });

    await expect(sheet).toBeVisible();
    expect(await transitionSeconds(sheet)).toBe(0.3);
    await expect
      .poll(async () => {
        const { bottom, width } = await sheetEdges(sheet);

        return { bottom, width };
      })
      .toEqual({ bottom: PHONE.height, width: PHONE.width });
  });
});

test.describe("PriceSettings", () => {
  test("the switch shows its new value at once, pending until it is saved", async ({ page }) => {
    await page.goto(settings("saving"));

    const fetching = page.getByRole("switch", { name: "Fetch prices daily" });
    const sent = page.getByText("Only the ISIN of each security is sent to the source");

    await expect(fetching).toBeChecked();
    await expect(sent).toBeVisible();
    await fetching.click();
    await expect(fetching).not.toBeChecked();
    await expect(fetching).toHaveAttribute("aria-busy", "true");
    await expect(fetching).not.toHaveAttribute("aria-busy");
    await expect(page.getByText(/No price is fetched\./)).toBeVisible();
  });

  test("anyone but the administrator reads them, the controls disabled", async ({ page }) => {
    await page.goto(settings("read-only"));

    await expect(page.getByRole("switch", { name: "Fetch prices daily" })).toBeDisabled();
    await expect(page.getByRole("combobox", { name: "Source" })).toBeDisabled();
    await expect(page.getByText("Only the administrator changes these settings.")).toBeVisible();
  });
});
