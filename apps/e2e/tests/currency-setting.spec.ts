import { setTimeout as sleep } from "node:timers/promises";

import type { Locator, Page, Route } from "@playwright/test";

import { SERVER_FUNCTIONS } from "../src/latency";
import { addUser, expect, personOfItsOwn, slowServerWrites, test, visit } from "../src/test";

// Issue #238: in Settings › General, the currency choice showed the new currency saved as soon as
// it was picked, while its save was still running; a reload in that moment read the old one. Each
// test has a user of its own: the worker's user keeps its currency.

const currencyChoice = (page: Page) => page.getByRole("combobox", { name: "Currency" });

/** Types a few letters of the currency and picks it from the list. */
async function pick(page: Page, code: string) {
  const choice = currencyChoice(page);

  await choice.fill("");
  // In lower case: the input shows the code in capitals only once it is chosen.
  await choice.pressSequentially(code.toLowerCase());
  await page.getByRole("option", { name: code, exact: true }).click();
}

/**
 * Sends a currency's save a second late, naming a currency Gousset does not know, invented here:
 * the server refuses it. Every other call goes as it is.
 */
async function refuseUsd(route: Route) {
  const sent = route.request();
  const body = sent.postData() ?? "";

  if (sent.method() !== "POST" || !body.includes('"USD"')) {
    await route.fallback();

    return;
  }

  await sleep(1000);
  await route.fallback({ postData: body.replaceAll('"USD"', '"ZZZ"') });
}

/** The choice shows its currency saved: no save of it is pending any more. */
async function expectSaved(choice: Locator, code: string) {
  await expect(choice).not.toHaveAttribute("aria-busy", "true");
  await expect(choice).toHaveValue(code);
}

test("the currency choice keeps a new currency through a reload as soon as it shows saved", async ({
  page,
  app,
  user,
}) => {
  const person = await addUser(app.baseURL, user, personOfItsOwn("currency-reload"));

  await page.context().addCookies([...person.cookies]);
  await visit(page, "/settings");
  await expectSaved(currencyChoice(page), "EUR");

  // A slow save: the browser holds it a second before it leaves; what it then reads again goes at
  // once, so the choice shows it saved about a second after the pick.
  const unslow = await slowServerWrites(page, 1000);

  await pick(page, "USD");
  await expect(currencyChoice(page)).toHaveValue("USD");
  await expectSaved(currencyChoice(page), "USD");
  await unslow();
  await page.reload();
  await expectSaved(currencyChoice(page), "USD");
});

test("a failed currency save goes back to the kept currency with its message", async ({
  page,
  app,
  user,
}) => {
  const person = await addUser(app.baseURL, user, personOfItsOwn("currency-fails"));

  await page.context().addCookies([...person.cookies]);
  await visit(page, "/settings");

  await page.route(SERVER_FUNCTIONS, refuseUsd);
  await pick(page, "USD");

  // Busy while it is sent, then back to what the account holds, saying what went wrong.
  const choice = currencyChoice(page);

  await expect(choice).toHaveAttribute("aria-busy", "true");
  await expect(choice).toHaveValue("USD");
  await expect(page.getByText("Something went wrong. Try again.")).toBeVisible();
  await expectSaved(choice, "EUR");
  await expect(choice).toHaveAccessibleDescription(/Something went wrong\. Try again\./);
  await page.unroute(SERVER_FUNCTIONS, refuseUsd);

  // Nothing was saved.
  await page.reload();
  await expectSaved(currencyChoice(page), "EUR");
});
