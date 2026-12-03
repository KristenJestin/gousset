import { DatabaseAccountStore, createAccount } from "@gousset/core";
import type { AccountStore } from "@gousset/core";
import { statementLine } from "@gousset/db/schema/ledger";
import type { Page } from "@playwright/test";
import { Effect, Layer } from "effect";

import type { WorkerEnvironment } from "../src/app-server";
import type { TestUser } from "../src/auth";
import { LINES_PEA, linesPea } from "../src/lines-pea";
import { FIRST_TRANSFER_ON, PAIRED_PEA, pairedPea } from "../src/paired-pea";
import { addUser, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #253, "How to verify", on the web: an account's tax envelope on its page (the room left
// under its cap, its key date and the time until it) and in its form (a cap changed from the law's,
// kept, then put back to the rule). Each test has a user of its own, whose first name no other
// test gives; axe checks each page visited and the one each test ends on. Every amount and name is
// invented.

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** The day the pages are seen on: a PEA opened on 3 February 2026 has 4 years and 3 months left. */
const TODAY = "2026-10-24";

/** Runs the accounts' logic on the worker's database. */
const run = <A, E>(effect: Effect.Effect<A, E, AccountStore>) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(DatabaseAccountStore.pipe(Layer.provide(data.layer)))),
  );

/** A user of the test's own, signed in on `page`: their id. */
async function signedIn(
  setup: { readonly app: WorkerEnvironment; readonly user: TestUser; readonly page: Page },
  local: string,
): Promise<string> {
  const person = await addUser(setup.app.baseURL, setup.user, personOfItsOwn(local));

  await setup.page.context().addCookies([...person.cookies]);

  return data.ownerOf(person.email);
}

/** A PEA of `owner`'s opened on 3 February 2026, under the law's cap and key date: its id. */
async function peaOf(owner: string, name: string): Promise<string> {
  const pea = await run(
    createAccount(owner, {
      institution: "Northbank",
      currency: "EUR",
      mode: "lines",
      name,
      choice: "pea",
      openingBalanceMinor: 0,
      openedOn: "2026-02-03",
    }),
  );

  return pea.id;
}

const envelopeOf = (page: Page) => page.getByRole("region", { name: "Tax envelope" });

const capRowOf = (page: Page) => envelopeOf(page).locator('[data-slot="envelope-cap"]');

const keyDateRowOf = (page: Page) => envelopeOf(page).locator('[data-slot="envelope-key-date"]');

test("a PEA near its ceiling shows the room left", async ({ app, user, page }) => {
  const owner = await signedIn({ app, user, page }, "envelope-web-pea");
  const pea = await peaOf(owner, "Web ceiling PEA");

  // 142,000 paid in: 8,000 left under the cap of 150,000.
  await data.asUser(owner, async (transaction) => {
    await transaction.insert(statementLine).values({
      userId: owner,
      accountId: pea,
      source: "manual",
      bookedOn: "2026-03-02",
      amountMinor: 14_200_000,
      label: "SEPA TRF FROM CURRENT ACCOUNT",
    });
  });

  await fixDay(page, TODAY);
  await visit(page, `/accounts/${pea}`);

  const envelope = envelopeOf(page);

  await expect(envelope).toContainText("PEA");
  await expect(capRowOf(page)).toContainText("€142,000 of €150,000");
  await expect(envelope).toContainText("€8,000 left");
  await expect(envelope.getByRole("meter", { name: "Paid in" })).toHaveAttribute(
    "aria-valuenow",
    "95",
  );
  await expect(keyDateRowOf(page)).toContainText("February 3, 2031");
  await expect(envelope).toContainText("In 4 years and 3 months · Opened on February 3, 2026");
  await expect(envelope).toContainText("Before 5 years, a withdrawal closes the plan.");

  // The investments page draws it too, beside the PEA's positions.
  await visit(page, "/investments");
  await expect(capRowOf(page)).toContainText("€142,000 of €150,000");
  await expect(envelopeOf(page)).toContainText("€8,000 left");
  await expect(keyDateRowOf(page)).toContainText("February 3, 2031");
});

test("a Livret A", async ({ app, user, page }) => {
  const owner = await signedIn({ app, user, page }, "envelope-web-livret");

  const livret = await run(
    createAccount(owner, {
      institution: "Northbank",
      currency: "EUR",
      mode: "lines",
      name: "Web Livret A",
      choice: "livret_a",
      openingBalanceMinor: 1_500_000,
      openedOn: "2019-01-05",
    }),
  );

  await fixDay(page, TODAY);
  await visit(page, `/accounts/${livret.id}`);

  const envelope = envelopeOf(page);

  // Its balance counts against the cap: 22,950 less 15,000.
  await expect(capRowOf(page)).toContainText("€15,000 of €22,950");
  await expect(envelope).toContainText("€7,950 left");
  await expect(envelope.getByRole("meter", { name: "Balance" })).toBeVisible();
  // A Livret A has no key date: no row for it.
  await expect(keyDateRowOf(page)).toHaveCount(0);
  await expect(envelope).toContainText(
    "No deposit once the balance reaches the cap; interest may take it past.",
  );
});

test("a changed ceiling is kept", async ({ app, user, page }) => {
  const owner = await signedIn({ app, user, page }, "envelope-web-ceiling");
  const pea = await peaOf(owner, "Web changed PEA");

  await fixDay(page, TODAY);
  await visit(page, `/accounts/${pea}`);
  await expect(envelopeOf(page)).toContainText("€150,000 left");

  const dialog = page.getByRole("dialog", { name: "Edit the account" });
  const section = dialog.getByRole("group", { name: "Tax envelope" });
  const cap = section.getByLabel("Cap", { exact: true });
  const backToRule = section.getByRole("button", { name: "Back to the rule (Cap)" });

  // The form starts from the law's cap, with no way back to take.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(cap).toHaveValue("150,000.00");
  await expect(backToRule).toHaveCount(0);

  await cap.fill("120000");
  await expect(backToRule).toBeVisible();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(envelopeOf(page)).toContainText("€120,000 left");

  // Opened again, the form has the account's own cap, and goes back to the law's.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(cap).toHaveValue("120,000.00");
  await backToRule.click();
  await expect(cap).toHaveValue("150,000.00");
  await expect(backToRule).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(envelopeOf(page)).toContainText("€150,000 left");

  // The rule's value is no value of the account's: opened again, nothing to go back from.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(cap).toHaveValue("150,000.00");
  await expect(backToRule).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

// Issue #397, "How to verify": a PEA kept by its balance counts its room from the transfers paired
// to it (`../src/paired-pea`: 525.00 EUR in three transfers), on its page and on the investments
// page, which give its net contributions from the same transfers.

test("the invented PEA gives room left 149,475.00 EUR on the accounts and investments pages", async ({
  app,
  user,
  page,
}) => {
  const owner = await signedIn({ app, user, page }, "envelope-web-paired");
  // Opened the day of its first transfer: every deposit is known.
  const pea = await pairedPea(data, owner, FIRST_TRANSFER_ON);

  await fixDay(page, TODAY);
  await visit(page, `/accounts/${pea}`);
  await expect(capRowOf(page)).toContainText("€525 of €150,000");
  await expect(envelopeOf(page).getByText("€149,475 left", { exact: true })).toBeVisible();

  await visit(page, `/investments?account=${pea}`);
  await expect(capRowOf(page)).toContainText("€525 of €150,000");
  await expect(envelopeOf(page).getByText("€149,475 left", { exact: true })).toBeVisible();

  const figures = page.getByRole("region", { name: PAIRED_PEA });

  await expect(figures).toContainText("Net contributions€525.00");
  await expect(figures).toContainText("2025: €300.00");
  await expect(figures).toContainText("2026: €225.00");
});

test("the same PEA opened before its first paired transfer gives at most 149,475.00 EUR with its reason", async ({
  app,
  user,
  page,
}) => {
  const owner = await signedIn({ app, user, page }, "envelope-web-at-most");
  // Opened years before its first transfer: deposits before it may not have been imported.
  const pea = await pairedPea(data, owner, "2019-06-14");

  const atMost =
    "At most €149,475 left · Paid in since October 3, 2025, its first transfer: earlier deposits may be missing";

  await fixDay(page, TODAY);
  await visit(page, `/accounts/${pea}`);
  await expect(capRowOf(page)).toContainText("€525 of €150,000");
  await expect(envelopeOf(page).getByText(atMost, { exact: true })).toBeVisible();

  await visit(page, `/investments?account=${pea}`);
  await expect(capRowOf(page)).toContainText("€525 of €150,000");
  await expect(envelopeOf(page).getByText(atMost, { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: PAIRED_PEA })).toContainText(
    "Net contributions€525.00",
  );
});

// Issue #404, "How to verify": a PEA kept by its lines (`../src/lines-pea`: 500.00 EUR paired as a
// transfer, 200.00 EUR from its own statement paired to nothing) counts the same 700.00 EUR paid in
// for its room and for its net contributions, on its page and on the investments page.

test("the invented PEA kept by its lines gives the same paid-in figure to its room and to its net contributions on the accounts and investments pages", async ({
  app,
  user,
  page,
}) => {
  const owner = await signedIn({ app, user, page }, "envelope-web-lines");
  const pea = await linesPea(data, owner);

  await fixDay(page, TODAY);
  await visit(page, `/accounts/${pea}`);
  await expect(capRowOf(page)).toContainText("€700 of €150,000");
  await expect(envelopeOf(page).getByText("€149,300 left", { exact: true })).toBeVisible();

  await visit(page, `/investments?account=${pea}`);
  await expect(capRowOf(page)).toContainText("€700 of €150,000");
  await expect(envelopeOf(page).getByText("€149,300 left", { exact: true })).toBeVisible();

  const figures = page.getByRole("region", { name: LINES_PEA });

  await expect(figures).toContainText("Net contributions€700.00");
  await expect(figures).toContainText("2026: €700.00");
});
