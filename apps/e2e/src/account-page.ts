import type { Page } from "@playwright/test";

// An account's page as #509 draws it (docs/prototypes/1.0/02-account.html): its settings are
// folded at the bottom, Edit among them (decision 8), and closing, reopening and deleting it are in
// the header's menu.

/** Opens the account's details, unless they are open already, then its Edit. */
export async function editTheAccount(page: Page) {
  await openDetails(page);
  await page
    .getByRole("region", { name: "Details", exact: true })
    .getByRole("button", { name: "Edit", exact: true })
    .click();
}

/** Opens the header's menu and picks `item`: "Close", "Reopen" or "Delete". */
export async function fromAccountMenu(page: Page, item: "Close" | "Reopen" | "Delete") {
  await page.getByRole("button", { name: "More: close, delete" }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

/** Opens every folded month of the account's lines (decision 10), each read as it opens. */
export async function unfoldLines(page: Page) {
  const folded = page.locator('[data-slot="account-months"] button[aria-expanded="false"]');

  while ((await folded.count()) > 0) {
    await folded.first().click();
  }
}

/** Opens the account's details (decision 8), its settings, unless they are open already. */
export async function openDetails(page: Page) {
  const toggle = page
    .getByRole("region", { name: "Details", exact: true })
    .getByRole("button", { name: /^Details/ });

  if ((await toggle.getAttribute("aria-expanded")) !== "true") {
    await toggle.click();
  }
}
