import type { Page } from "@playwright/test";

import { holidayCountryOf } from "../src/database";
import { addUser, expect, personOfItsOwn, test, visit } from "../src/test";

// Issue #278, the decision of 2026-12-03: the public holidays a planned payment's day moves off are
// those of a country each user chooses in Settings › General, France by default. Nothing moves but
// the combobox's own list, as the currency's. A user of the test's own: the worker's keeps France.

const countryChoice = (page: Page) => page.getByRole("combobox", { name: "Public holidays" });

test("the holidays' country is France by default, and another kept through a reload", async ({
  page,
  app,
  user,
}) => {
  const person = await addUser(app.baseURL, user, personOfItsOwn("holiday-country"));

  await page.context().addCookies([...person.cookies]);
  await visit(page, "/settings");

  const choice = countryChoice(page);

  await expect(choice).toHaveValue("France");

  await choice.fill("");
  await choice.pressSequentially("belg");
  await page.getByRole("option", { name: "Belgium", exact: true }).click();
  await expect(choice).not.toHaveAttribute("aria-busy", "true");
  await expect(choice).toHaveValue("Belgium");
  await expect.poll(() => holidayCountryOf(app.database, person.email)).toBe("BE");

  await page.reload();
  await expect(countryChoice(page)).toHaveValue("Belgium");
});
