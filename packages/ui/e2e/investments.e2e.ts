import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

// An investment account's positions at their latest price and the price entered by hand (#251),
// on their stories: variant A, a table on a wide screen and a card per position on a phone.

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
  test.skip(({ isMobile }) => isMobile, "A table from 1024 px on; the phone's cards below");

  test("a position with no price says why, is shown at cost and offers to enter a price", async ({
    page,
  }) => {
    await page.goto(story("positions-prices"));

    const { row } = positionsOf(page);
    const bond = row("Euro bond fund");

    await expect(bond).toContainText("No symbol found at the source");
    await expect(bond).toContainText("at cost");
    await expect(bond.getByRole("button", { name: "Enter a price" })).toBeVisible();
    // A stale price says how old it is; one entered by hand says so.
    await expect(row("Emerging Markets ETF")).toContainText("Stale · 8 days old");
    await expect(row("Green Energy ETF")).toContainText("Entered by hand");
    await expect(row("World Index ETF")).toContainText("23 Oct.");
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

  test("the rows fade and slide up in 200 ms, and not under reduced motion", async ({ page }) => {
    await page.goto(story("positions-prices"));
    await expect(positionsOf(page).row("World Index ETF")).toHaveCSS("animation-duration", "0.2s");

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(story("positions-prices"));
    await expect(positionsOf(page).row("World Index ETF")).toHaveCSS("animation-duration", "0s");
  });
});

test.describe("PositionsTable, on a phone", () => {
  test("each position is a card: its units, cost, price and value, one line each", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await page.goto(story("positions-prices-phone"));

    const cards = page.getByRole("list", { name: "Positions of Northbank PEA" });
    const card = (name: string) => cards.getByRole("listitem").filter({ hasText: name });
    const world = card("World Index ETF");

    await expect(page.getByRole("table")).toBeHidden();

    for (const line of ["Units", "Cost", "Price", "Value"]) {
      await expect(world.getByRole("term").filter({ hasText: line })).toBeVisible();
    }

    await expect(world).toContainText("23 Oct.");

    const bond = card("Euro bond fund");

    await expect(bond).toContainText("No symbol found at the source");
    await expect(bond.getByRole("button", { name: "Enter a price" })).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );

    expect(overflow).toBeLessThanOrEqual(0);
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
