import type { Page } from "@playwright/test";
import { account } from "@gousset/db/schema/ledger";
import { sql } from "drizzle-orm";

import type { TestUser } from "../src/auth";
import { detailAtRest, lineDetail, onPhone } from "../src/frame";
import { addUser, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// The scenario of issue #289, "How to verify", plus its other promises: the operations page
// scrolls once, in its list, which takes the height left under the title, the filters and the
// count, down to the window's bottom (above the tab bar on a phone); its column titles stay in
// sight, and the line's sheet opening over it changes nothing. Léontine is the file's own user
// (`personOfItsOwn`), with 300 invented lines on one account.

const TODAY = "2026-11-15";
const LINES = 300;
const FIRST = "CB CORNER SHOP 000";
const LAST = `CB CORNER SHOP ${String(LINES - 1)}`;

let data: ReturnType<typeof openUserData>;
let leontine: TestUser;

test.beforeAll(async ({ app, user }) => {
  data = openUserData(app.database);
  leontine = await addUser(app.baseURL, user, personOfItsOwn("leontine"));

  const owner = await data.ownerOf(leontine.email);

  await data.asUser(owner, async (each) => {
    const [created] = await each
      .insert(account)
      .values({ userId: owner, name: "Daily spending", kind: "current", currency: "EUR" })
      .returning({ id: account.id });

    if (created === undefined) {
      throw new Error("The account was not created.");
    }

    // 5.00 to 7.99, one a day back from the 10th of November.
    await each.execute(sql`
      insert into statement_line (user_id, account_id, source, booked_on, amount_minor, label)
      select ${owner}, ${created.id}::uuid, 'manual', date '2026-11-10' - i, -(500 + i),
        'CB CORNER SHOP ' || lpad(i::text, 3, '0')
      from generate_series(0, ${LINES - 1}) as i`);
  });
});

test.afterAll(async () => {
  await data.close();
});

/** How the operations page sits in the window, in CSS pixels. */
type Fit = {
  /** The document is taller than the window: the page itself scrolls. */
  pageScrolls: boolean;
  /** The page's `main` holds more than it shows: the screen scrolls in itself. */
  screenScrolls: boolean;
  /** The list's own scroller holds more rows than it shows. */
  listScrolls: boolean;
  /** The bottom of the page's `main`. */
  pageBottom: number;
  /** The bottom of the bordered block that holds the list, with the page's padding under it. */
  listEnd: number;
};

async function fitOf(page: Page): Promise<Fit> {
  return page.evaluate(() => {
    const root = document.documentElement;
    const main = document.querySelector("main");
    const rows = document.querySelector('[data-slot="operations-scroller"]');
    const block = document.querySelector('[data-slot="operations-list"]')?.parentElement;

    if (main === null || rows === null || block === null || block === undefined) {
      throw new Error("The operations page is not drawn.");
    }

    const padding = Number.parseFloat(getComputedStyle(main).paddingBottom);

    return {
      pageScrolls: root.scrollHeight > root.clientHeight,
      screenScrolls: main.scrollHeight > main.clientHeight,
      listScrolls: rows.scrollHeight > rows.clientHeight,
      pageBottom: Math.round(main.getBoundingClientRect().bottom),
      listEnd: Math.round(block.getBoundingClientRect().bottom + padding),
    };
  });
}

/**
 * Where the page's room ends: the window's bottom, or on a phone the top of the tab bar's content,
 * the 64 px the frame keeps clear (its 1 px top border rises over the page's padding).
 */
async function roomBottom(page: Page): Promise<number> {
  const height = page.viewportSize()?.height;

  if (height === undefined) {
    throw new Error("The page has no viewport.");
  }

  if (!onPhone(page)) {
    return height;
  }

  const tabBar = page.getByRole("navigation", { name: "Main" });

  return tabBar.evaluate((bar) => {
    const border = Number.parseFloat(getComputedStyle(bar).borderTopWidth);

    return Math.round(bar.getBoundingClientRect().top + border);
  });
}

const list = (page: Page) => page.getByRole("list", { name: "Operations" });

const row = (page: Page, label: string) =>
  list(page).getByRole("listitem").filter({ hasText: label });

const scroller = (page: Page) => page.locator('[data-slot="operations-scroller"]');

/** The list's column titles, drawn over its scroller (hidden from screen readers). */
const amountTitle = (page: Page) =>
  page.locator('[data-slot="operations-list"]').getByText("Amount", { exact: true });

/** The operations page, signed in as Léontine on the fixed day, its first line drawn. */
async function openOperations(page: Page) {
  await page.context().addCookies([...leontine.cookies]);
  await fixDay(page, TODAY);
  await visit(page, "/operations");
  await expect(row(page, FIRST)).toBeVisible();
}

/** One scroll only: the page stays put, and the list ends where the page's room does. */
async function expectOneScroll(page: Page) {
  const fit = await fitOf(page);
  const bottom = await roomBottom(page);

  expect(fit.pageScrolls).toBe(false);
  expect(fit.screenScrolls).toBe(false);
  expect(fit.listScrolls).toBe(true);
  expect(fit.pageBottom).toBe(bottom);
  expect(fit.listEnd).toBe(bottom);
}

/** The wheel over the list scrolls the list, never the page, and its titles stay in sight. */
async function expectWheelScrollsTheList(page: Page) {
  const scrolled = () => scroller(page).evaluate((element) => element.scrollTop);

  await scroller(page).hover();
  await page.mouse.wheel(0, 2000);
  await expect.poll(scrolled).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(amountTitle(page)).toBeInViewport();
}

test("e2e on chromium desktop, 1280×800 and 1440×1200, with 300 invented lines: the page's document does not scroll and the table's bottom sits at the window's bottom", async ({
  page,
}) => {
  test.skip(onPhone(page), "The issue's sizes are a computer's; the phone has its own test.");

  for (const size of [
    { width: 1280, height: 800 },
    { width: 1440, height: 1200 },
  ]) {
    await page.setViewportSize(size);
    await openOperations(page);
    await expectOneScroll(page);
    await expectWheelScrollsTheList(page);
  }
});

test("on a phone, the page does not scroll and the list ends above the tab bar", async ({
  page,
}) => {
  test.skip(!onPhone(page), "The tab bar is a phone's.");

  await openOperations(page);
  await expectOneScroll(page);
  await expectWheelScrollsTheList(page);
});

/** The screen scrolled to its end, then the list to its end until its last line is loaded. */
async function toTheLastLine(page: Page) {
  await page.locator("main").evaluate((main) => main.scrollTo(0, main.scrollHeight));

  await expect
    .poll(async () => {
      await scroller(page).evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });

      return row(page, LAST).count();
    })
    .toBe(1);
}

// A window too short for the list's least height (its titles and three rows): the screen scrolls
// in itself rather than leave the list's end under a phone's tab bar. The document may scroll too
// at such a height, for the sidebar's sake: its links are taller than 340 px.
for (const size of [
  { width: 667, height: 375 },
  { width: 1280, height: 340 },
]) {
  test(`${String(size.width)}×${String(size.height)}, too short for the list, the screen scrolls and the last line can be reached and pressed above the tab bar`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openOperations(page);
    expect((await fitOf(page)).screenScrolls).toBe(true);
    await toTheLastLine(page);

    const bottom = await roomBottom(page);
    const last = row(page, LAST);

    await expect
      .poll(async () => {
        const box = await last.boundingBox();

        return box !== null && box.y >= 0 && box.y + box.height <= bottom;
      })
      .toBe(true);

    const box = await last.boundingBox();

    if (box === null) {
      throw new Error("The last line is not drawn.");
    }

    // A press where it is drawn, not Playwright's click, which would scroll it into view first.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(lineDetail(page, LAST)).toBeVisible();
  });
}

test("the line's detail sheet opening over the list changes nothing", async ({ page }) => {
  await openOperations(page);

  const before = await fitOf(page);

  await row(page, FIRST).click();

  const detail = lineDetail(page, FIRST);

  await expect(detail).toBeVisible();
  await detailAtRest(detail);
  expect(await fitOf(page)).toEqual(before);
});
