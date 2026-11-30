import type { Page } from "@playwright/test";
import { createSubject } from "@gousset/core";
import type { SubjectInput } from "@gousset/core";
import { Effect } from "effect";

import type { TestUser } from "../src/auth";
import { onPhone } from "../src/frame";
import { addUser, animationsDone, expect, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #298: the subjects' screen on a wide screen, whatever the way in, shows a subject's page
// with its row current, never the tree alone; and the tree's column does not cut a name beside a
// dated subject's figure while the page leaves room. One test per way in. Each test has a user of
// its own. Every name here is invented. The browser's clock is the machine's (no `fixDay`): the
// answers the server rendered the page with must age in the browser as they do for the user.

let data: ReturnType<typeof openUserData>;

test.beforeAll(async ({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

async function subject(owner: string, input: SubjectInput): Promise<string> {
  const made = await Effect.runPromise(
    createSubject(owner, input).pipe(Effect.provide(data.layer)),
  );

  return made.id;
}

/**
 * The issue's three subjects, made as the sheet or an agent over MCP makes them: Flat, Sale inside
 * it, and Moving house, dated. Flat is the first open one of the tree.
 */
async function threeSubjects(owner: string) {
  const flat = await subject(owner, { name: "Flat" });

  await subject(owner, { name: "Sale", parentId: flat });

  const moving = await subject(owner, {
    name: "Moving house",
    startsOn: "2023-06-15",
    endsOn: "2023-08-31",
  });

  return { flat, moving };
}

async function personFor(app: { baseURL: string }, admin: TestUser, local: string) {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(local));

  return { person, owner: await data.ownerOf(person.email) };
}

/** A person of the test's own with the issue's three subjects. */
async function withThreeSubjects(app: { baseURL: string }, admin: TestUser, local: string) {
  const { person, owner } = await personFor(app, admin, local);

  return { person, ...(await threeSubjects(owner)) };
}

/** The page, signed in as `person`. */
async function as(page: Page, person: TestUser, path: string) {
  await page.context().addCookies([...person.cookies]);
  await visit(page, path);
  await expect(page.locator("button[data-hydrated]").first()).toBeAttached();
}

/**
 * The browser's clock `minutes` from now: what the app keeps of the server's answers ages (it is
 * fresh for a minute), as it does while the user is away.
 */
async function later(page: Page, minutes: number) {
  await page.clock.setFixedTime(new Date(Date.now() + minutes * 60_000));
}

const tree = (page: Page) => page.getByRole("navigation", { name: "Your subjects" });

const treeRow = (page: Page, name: string) =>
  tree(page)
    .locator('[data-slot="subject-row"]')
    .filter({ has: page.getByText(name, { exact: true }) });

const sidebarLink = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true });

/** The subject `name`'s page is on screen beside the tree, its row the current one. */
async function expectShown(page: Page, id: string, name: string) {
  await expect(page).toHaveURL(new RegExp(`/subjects/${id}$`));
  await expect(page.locator('[data-slot="subject-heading"]')).toContainText(name);
  await expect(treeRow(page, name)).toHaveAttribute("aria-current", "page");
  // Its blocks fade in: axe reads them once drawn.
  await animationsDone(page);
}

test.describe("the subjects' screen on a wide screen", () => {
  test.beforeEach(({ page }) => {
    test.skip(onPhone(page), "The sidebar and the tree's column are a wide screen's.");
  });

  test("opened by its address, it shows the first open subject", async ({ page, app, user }) => {
    const { person, flat } = await withThreeSubjects(app, user, "subjects-in-address");

    await as(page, person, "/subjects");
    await expectShown(page, flat, "Flat");
  });

  test("reached from another screen by the sidebar, it shows the first open subject", async ({
    page,
    app,
    user,
  }) => {
    const { person, flat } = await withThreeSubjects(app, user, "subjects-in-sidebar");

    await as(page, person, "/accounts");
    await sidebarLink(page, "Subjects").click();
    await expectShown(page, flat, "Flat");
  });

  test("the sidebar's Subjects from a subject's page shows the first open subject", async ({
    page,
    app,
    user,
  }) => {
    const { person, flat, moving } = await withThreeSubjects(app, user, "subjects-in-again");

    await as(page, person, `/subjects/${moving}`);
    await expectShown(page, moving, "Moving house");
    await sidebarLink(page, "Subjects").click();
    await expectShown(page, flat, "Flat");

    // Once more, already on the first one.
    await sidebarLink(page, "Subjects").click();
    await expectShown(page, flat, "Flat");
  });

  test("back and forward through the redirect, then a reload, show a subject", async ({
    page,
    app,
    user,
  }) => {
    const { person, flat, moving } = await withThreeSubjects(app, user, "subjects-in-history");

    await as(page, person, "/accounts");
    await sidebarLink(page, "Subjects").click();
    await expectShown(page, flat, "Flat");
    await treeRow(page, "Moving house").click();
    await expectShown(page, moving, "Moving house");

    await page.goBack();
    await expectShown(page, flat, "Flat");
    await page.goBack();
    await expect(page).toHaveURL(/\/accounts$/);
    await page.goForward();
    await expectShown(page, flat, "Flat");

    await page.reload();
    await expectShown(page, flat, "Flat");
  });

  // The screen was seen with no subject, then subjects were made elsewhere (an agent over MCP,
  // another tab): what the app kept of the empty list must not leave the screen empty.
  for (const minutes of [0, 2]) {
    const when = minutes === 0 ? "a moment later" : "minutes later";

    test(`subjects made elsewhere after the screen was seen empty: the sidebar's Subjects ${when} shows the first one`, async ({
      page,
      app,
      user,
    }) => {
      const { person, owner } = await personFor(app, user, `subjects-in-made-${minutes}`);

      await as(page, person, "/subjects");
      await expect(page.getByText("No subject yet")).toBeVisible();
      await sidebarLink(page, "Accounts").click();
      await expect(page.getByRole("heading", { level: 1, name: "Accounts" })).toBeVisible();

      const { flat } = await threeSubjects(owner);

      await later(page, minutes);
      await sidebarLink(page, "Subjects").click();
      await expectShown(page, flat, "Flat");
    });
  }

  test("subjects made elsewhere while the screen shows none: back to the window, it shows the first one", async ({
    page,
    app,
    user,
  }) => {
    const { person, owner } = await personFor(app, user, "subjects-in-focus");

    await as(page, person, "/subjects");
    await expect(page.getByText("No subject yet")).toBeVisible();

    const { flat } = await threeSubjects(owner);

    // Away for a while, then back: the app asks for the subjects again.
    await later(page, 2);
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await expectShown(page, flat, "Flat");
  });

  test("the subjects not read again (the server unreachable): the sidebar's Subjects shows the first one it knew", async ({
    page,
    app,
    user,
  }) => {
    const { person, flat, moving } = await withThreeSubjects(app, user, "subjects-in-offline");

    await as(page, person, "/accounts");

    // The list's server function, told apart by its answer: the only one naming both subjects.
    const listAnswer = page.waitForResponse(async (response) => {
      if (!response.url().includes("/_serverFn/")) {
        return false;
      }

      const text = await response.text();

      return text.includes('"Flat"') && text.includes('"Moving house"');
    });

    // Both pages seen once: the app keeps them.
    await sidebarLink(page, "Subjects").click();
    await expectShown(page, flat, "Flat");

    const listPath = new URL((await listAnswer).url()).pathname;

    await treeRow(page, "Moving house").click();
    await expectShown(page, moving, "Moving house");

    // Then the list cannot be read again.
    const unreachable = (url: URL) => url.pathname === listPath;

    await page.route(unreachable, (route) => route.abort());
    await sidebarLink(page, "Subjects").click();
    await expectShown(page, flat, "Flat");
    await page.unroute(unreachable);
  });

  test("the tree shows a dated subject's whole name beside its dates", async ({
    page,
    app,
    user,
  }) => {
    const { person, moving } = await withThreeSubjects(app, user, "subjects-tree-names");

    await as(page, person, `/subjects/${moving}`);

    const row = treeRow(page, "Moving house");
    const name = row.getByText("Moving house", { exact: true });
    const dates = row.getByText("Jun 15 – Aug 31, 2023", { exact: true });

    await expect(dates).toBeVisible();

    // Not cut: the name's text fits its box; the dates hold one line.
    const fits = await name.evaluate((node) => node.scrollWidth <= node.clientWidth);

    const lines = await dates.evaluate(
      (node) =>
        node.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(node).lineHeight),
    );

    expect(fits).toBe(true);
    expect(Math.round(lines)).toBe(1);
  });
});
