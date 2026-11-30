import type { Browser, Page } from "@playwright/test";

import type { TestUser } from "../src/auth";
import { colorSchemeOf } from "../src/database";
import { openAccountMenu } from "../src/frame";
import {
  addUser,
  animationsDone,
  expect,
  personOfItsOwn,
  signIn,
  slowServerWrites,
  test,
  visit,
} from "../src/test";

// The scenarios of issue #50 (the colour scheme kept on the user's account), "How to verify", one
// test each. Every user here is the test's own: the worker's shared users keep the system's
// scheme, as the other tests expect.

/** The app's own scripts, whatever bundle they come from: kept from running, no hydration. */
const APP_SCRIPTS = /\.m?js(\?.*)?$/;

/** Picks a colour scheme as the user would, in the settings, and waits until their account keeps it. */
async function pickScheme(
  page: Page,
  database: string,
  person: TestUser,
  scheme: { name: "Light" | "Dark"; value: "light" | "dark" },
) {
  await visit(page, "/settings");
  await page.getByRole("radio", { name: scheme.name }).click();

  // Applied at once, without a reload, then kept on the account.
  await expect(page.locator("html")).toHaveAttribute("data-color-scheme", scheme.value);
  await expect.poll(() => colorSchemeOf(database, person.email)).toBe(scheme.value);
}

/** Signs in on the sign-in page the browser shows, as a person does: the app opens without a reload. */
async function signInThroughThePage(page: Page, person: TestUser) {
  await page.getByLabel("E-mail").fill(person.email);
  await page.getByLabel("Password", { exact: true }).fill(person.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Monthly review" })).toBeVisible();
}

/** A browser of the person's own, signed in with a session of its own: another device. */
async function anotherBrowser(browser: Browser, baseURL: string, person: TestUser) {
  const context = await browser.newContext({ baseURL });
  const session = await signIn(baseURL, person);

  await context.addCookies([...session.cookies]);

  return context;
}

test("a user picks dark, signs out; another user signs in on the same browser and sees their own choice", async ({
  page,
  browser,
  app,
  user,
}) => {
  const jules = await addUser(app.baseURL, user, personOfItsOwn("jules"));
  const nico = await addUser(app.baseURL, user, personOfItsOwn("nico"));

  // Nico chose light, on a browser of their own.
  const nicoElsewhere = await anotherBrowser(browser, app.baseURL, nico);

  try {
    const elsewhere = await nicoElsewhere.newPage();

    await visit(elsewhere, "/");
    await pickScheme(elsewhere, app.database, nico, { name: "Light", value: "light" });
  } finally {
    await nicoElsewhere.close();
  }

  // On this browser, Jules picks dark, then signs out.
  await visit(page, "/sign-in");
  await signInThroughThePage(page, jules);
  await pickScheme(page, app.database, jules, { name: "Dark", value: "dark" });

  const menu = await openAccountMenu(page, jules.name);

  await menu.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  // Survives only if the page is never reloaded: Nico's choice comes at once, with the sign-in.
  await page.evaluate(() => {
    document.documentElement.dataset.e2eNoReload = "yes";
  });
  await signInThroughThePage(page, nico);
  await expect(page.locator("html")).toHaveAttribute("data-color-scheme", "light");
  expect(await page.evaluate(() => document.documentElement.dataset.e2eNoReload)).toBe("yes");

  // And again on the next visit, from the server: Jules's dark, left in this browser, never comes back.
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-color-scheme", "light");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
  // The review's blocks fade in: axe, at the end, would measure their contrast halfway.
  await animationsDone(page);
});

// Issue #238: the other settings applied at once, checked as the currency was. The choice shows at
// once; a reload before its save ended would read the account's previous one.
test("the colour scheme keeps a new choice through a reload as soon as it shows saved", async ({
  page,
  app,
  user,
}) => {
  const sam = await addUser(app.baseURL, user, personOfItsOwn("scheme-reload"));

  await page.context().addCookies([...sam.cookies]);
  await visit(page, "/settings");

  const picker = page.getByRole("radiogroup", { name: "Colour scheme" });

  await expect(picker.getByRole("radio", { name: "System" })).toBeChecked();

  // A slow save: the browser holds it a second before it leaves.
  const unslow = await slowServerWrites(page, 1000);

  await picker.getByRole("radio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-color-scheme", "dark");

  // Saved once it no longer says it is being saved.
  await expect(picker).not.toHaveAttribute("aria-busy", "true");
  await expect(picker.getByRole("radio", { name: "Dark" })).toBeChecked();
  await unslow();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-color-scheme", "dark");
  await expect(
    page.getByRole("radiogroup", { name: "Colour scheme" }).getByRole("radio", { name: "Dark" }),
  ).toBeChecked();
  expect(await colorSchemeOf(app.database, sam.email)).toBe("dark");
});

test("the same user signs in on another browser and gets dark on the first paint", async ({
  page,
  browser,
  app,
  user,
}) => {
  const remy = await addUser(app.baseURL, user, personOfItsOwn("remy"));

  await page.context().addCookies([...remy.cookies]);
  await visit(page, "/");
  await pickScheme(page, app.database, remy, { name: "Dark", value: "dark" });

  // A browser that never saw Remy's choice, and whose system is light.
  const other = await anotherBrowser(browser, app.baseURL, remy);

  try {
    const firstPaint = await other.newPage();

    // No script of the app runs: what shows is the server's page alone, as on the first paint.
    await firstPaint.route(APP_SCRIPTS, (route) => route.abort());
    await firstPaint.goto("/");
    await expect(firstPaint.locator("html")).toHaveAttribute("data-color-scheme", "dark");
    await expect(firstPaint.locator("html")).toHaveCSS("color-scheme", "dark");
  } finally {
    await other.close();
  }

  // The review's blocks fade in: axe, at the end, would measure their contrast halfway.
  await animationsDone(page);
});
