import { createHash } from "node:crypto";

import type { Locator, Page } from "@playwright/test";
import { exampleStatement } from "@gousset/fixture";
import { category, merchant, merchantLogo, statementLine } from "@gousset/db/schema/ledger";
import { plannedPayment } from "@gousset/db/schema/planned";
import { and, eq } from "drizzle-orm";

import type { TestUser } from "../src/auth";
import { onPhone } from "../src/frame";
import { importsOn, statementFile } from "../src/imports";
import { solidPng } from "../src/pictures";
import {
  addUser,
  expect,
  expectAccessible,
  fixDay,
  fullMotion,
  personOfItsOwn,
  test,
  visit,
} from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #282, "How to verify": the planned payments' screens in the browser, against the built app
// and a real Postgres. Each test has a user of its own and a current account; a line comes from a
// statement imported as the import job runs it. #277's invented examples; every name, label and
// amount is invented. The browser and the server read a fixed day (`fixDay`), 20 March 2026.

const TODAY = "2026-03-20";
const CURRENT = "Everyday account";

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** A user of the test's own with an empty current account, signed in on `page` on `TODAY`. */
async function signedIn(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, CURRENT);

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);

  return { owner, accountId };
}

/** Opens the create sheet from the list's "New planned payment". */
async function openNewSheet(page: Page): Promise<Locator> {
  await visit(page, "/planned");
  await page.getByRole("button", { name: "New planned payment", exact: true }).click();

  const sheet = page.getByRole("dialog", { name: "New planned payment" });

  await expect(sheet).toBeVisible();

  return sheet;
}

/** Types a day in a date field, `MM/DD/YYYY` as English writes it. */
async function typeDay(sheet: Locator, label: string, typed: string) {
  const field = sheet.getByRole("textbox", { name: label, exact: true });

  await field.fill(typed);
  await field.press("Tab");
}

/** Fills what is paid: its name, the current account and an exact amount. */
async function fillWhat(sheet: Locator, name: string, amount: string) {
  await sheet.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await sheet.getByRole("combobox", { name: "Account", exact: true }).click();
  await sheet.page().getByRole("option", { name: CURRENT, exact: true }).click();
  await sheet.getByRole("textbox", { name: "Amount", exact: true }).fill(amount);
}

const preview = (sheet: Locator) =>
  sheet.getByRole("list", { name: "Next occurrences" }).getByRole("listitem");

const occurrences = (page: Page) =>
  page.getByRole("list", { name: "Occurrences" }).getByRole("listitem");

test('create "Home loan", 612.40 exact, monthly on the 10th, until 2045-06-10: the preview lists the next three tenths; end it: it leaves the list of active ones and keeps its past', async ({
  page,
  app,
  user,
}) => {
  await signedIn(page, app, user, "honorine");

  const sheet = await openNewSheet(page);

  await fillWhat(sheet, "Home loan", "612.40");
  await expect(sheet.getByRole("radio", { name: "Exact" })).toBeChecked();
  // Monthly, every 1, on the start's day: the 10th, from January, so that it has a past.
  await typeDay(sheet, "Starts on", "01/10/2026");
  await sheet.getByRole("radio", { name: "On a day" }).click();
  await typeDay(sheet, "Ends on", "06/10/2045");

  // The next three tenths from today, 20 March; 10 May is a Sunday, which stays.
  await expect(preview(sheet)).toHaveCount(3);
  await expect(preview(sheet).nth(0)).toContainText("Fri, Apr 10, 2026");
  await expect(preview(sheet).nth(1)).toContainText("Sun, May 10, 2026");
  await expect(preview(sheet).nth(1)).toContainText("a Sunday: stays");
  await expect(preview(sheet).nth(2)).toContainText("Wed, Jun 10, 2026");
  await expect(preview(sheet).nth(0)).toContainText("€612.40");
  await expect(sheet).toContainText("the last on Jun 10, 2045 · 234 in all");

  await sheet.getByRole("button", { name: "Create the planned payment", exact: true }).click();
  await expect(sheet).toBeHidden();

  // Its page: its figures, its past tenths late (no line), the next three to come.
  await expect(page.getByRole("heading", { level: 1, name: "Home loan" })).toBeVisible();
  await expect(occurrences(page)).toHaveCount(6);
  await expect(occurrences(page).filter({ hasText: "Mar 10" })).toContainText("late");
  await expect(occurrences(page).filter({ hasText: "Apr 10" })).toContainText("to come");

  // Listed among the active ones, then ended today.
  await visit(page, "/planned");

  const list = page.getByRole("list", { name: "Your planned payments" });

  await expect(list.getByRole("link", { name: /Home loan/ })).toContainText(
    "monthly, on the 10th · until Jun 10, 2045",
  );
  await list.getByRole("link", { name: /Home loan/ }).click();
  await page.getByRole("button", { name: "End", exact: true }).click();

  const end = page.getByRole("dialog", { name: "End the planned payment" });

  await expect(end.getByRole("textbox", { name: "Ends on" })).toHaveValue("03/20/2026");
  await end.getByRole("button", { name: "End it", exact: true }).click();
  await expect(end).toBeHidden();
  await expect(
    page.getByText("Ended on Mar 20. Its past occurrences and their lines stay."),
  ).toBeVisible();

  // It keeps its past: January to March, nothing after the end.
  await expect(occurrences(page)).toHaveCount(3);
  await expect(occurrences(page).filter({ hasText: "Jan 10" })).toBeVisible();

  // It left the active ones, and is found among the ended.
  await visit(page, "/planned");
  await expect(page.getByRole("link", { name: /Home loan/ })).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Active (0)" })).toBeChecked();
  await page.getByRole("radio", { name: "Ended (1)" }).click();
  await expect(page.getByRole("link", { name: /Home loan/ })).toBeVisible();
});

test("a line's detail names the planned payment it paid", async ({ page, app, user }) => {
  const { owner, accountId } = await signedIn(page, app, user, "philibert");

  await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", {
      ...exampleStatement,
      lines: [
        {
          bookedOn: "2026-03-02",
          amountMinor: -999,
          label: "PRLV MOBILECO FACTURE 0326",
          reference: "MOBILECO0326",
        },
      ],
    }),
  );

  const [line] = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: statementLine.id })
      .from(statementLine)
      .where(eq(statementLine.accountId, accountId)),
  );

  if (line === undefined) {
    throw new Error("The line was not imported.");
  }

  // "Phone - Mobileco", 9.99 exact, monthly on the 1st from February: its label pattern finds the
  // line of 2 March, which pays the occurrence of 1 March as soon as it is created.
  const sheet = await openNewSheet(page);

  await fillWhat(sheet, "Phone - Mobileco", "9.99");
  await typeDay(sheet, "Starts on", "02/01/2026");
  await sheet.getByRole("textbox", { name: "Label contains (optional)" }).fill("MOBILECO");
  await sheet.getByRole("button", { name: "Create the planned payment", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(occurrences(page).filter({ hasText: "Mar 1" })).toContainText("paid");
  await expect(occurrences(page).filter({ hasText: "Mar 1" })).toContainText(
    "PRLV MOBILECO FACTURE 0326",
  );

  await visit(page, `/operations?line=${line.id}`);

  const planned = page.getByRole("region", { name: "Planned" });

  await expect(planned).toContainText("Pays Phone - Mobileco, planned on Mar 1.");
  await expect(planned).toContainText("€9.99 expected");

  // Its name leads to its page.
  await planned.getByRole("link", { name: "Phone - Mobileco" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Phone - Mobileco" })).toBeVisible();
});

test("a payment whose end has passed is listed among the ended, and not on the account's page", async ({
  page,
  app,
  user,
}) => {
  const { accountId } = await signedIn(page, app, user, "gaudence");
  const sheet = await openNewSheet(page);

  // Monthly on the 10th from January, ending on 10 February: nothing is left to come on 20 March.
  await fillWhat(sheet, "Gym card", "30.00");
  await typeDay(sheet, "Starts on", "01/10/2026");
  await sheet.getByRole("radio", { name: "On a day" }).click();
  await typeDay(sheet, "Ends on", "02/10/2026");
  await sheet.getByRole("button", { name: "Create the planned payment", exact: true }).click();
  await expect(sheet).toBeHidden();

  await visit(page, "/planned");
  await expect(page.getByRole("link", { name: /Gym card/ })).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Active (0)" })).toBeChecked();
  await page.getByRole("radio", { name: "Ended (1)" }).click();
  await expect(page.getByRole("link", { name: /Gym card/ })).toBeVisible();

  await visit(page, `/accounts/${accountId}`);
  await expect(page.getByRole("region", { name: "Planned payments" })).toHaveCount(0);
});

test("a line's detail shows an income's expected amount with its plus", async ({
  page,
  app,
  user,
}) => {
  const { owner, accountId } = await signedIn(page, app, user, "hermine");

  await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", {
      ...exampleStatement,
      lines: [
        {
          bookedOn: "2026-03-02",
          amountMinor: 250_000,
          label: "VIR EXAMPLECORP SALAIRE 0326",
          reference: "EXAMPLECORP0326",
        },
      ],
    }),
  );

  const [line] = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: statementLine.id })
      .from(statementLine)
      .where(eq(statementLine.accountId, accountId)),
  );

  if (line === undefined) {
    throw new Error("The line was not imported.");
  }

  const sheet = await openNewSheet(page);

  await fillWhat(sheet, "Salary - Example Corp", "2500.00");
  await sheet.getByRole("radio", { name: "Income", exact: true }).click();
  await typeDay(sheet, "Starts on", "02/01/2026");
  await sheet.getByRole("textbox", { name: "Label contains (optional)" }).fill("EXAMPLECORP");
  await sheet.getByRole("button", { name: "Create the planned payment", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(occurrences(page).filter({ hasText: "Mar 1" })).toContainText("paid");

  await visit(page, `/operations?line=${line.id}`);

  const planned = page.getByRole("region", { name: "Planned" });

  await expect(planned).toContainText("Pays Salary - Example Corp, planned on Mar 1.");
  await expect(planned).toContainText("+€2,500.00 expected");
});

test("an account's page lists its planned payments, and See all opens the list on it", async ({
  page,
  app,
  user,
}) => {
  const { accountId } = await signedIn(page, app, user, "eulalie");
  const sheet = await openNewSheet(page);

  await fillWhat(sheet, "Car insurance", "640.00");
  await sheet.getByRole("radio", { name: "About" }).click();
  await typeDay(sheet, "Starts on", "03/15/2026");
  await sheet.getByRole("combobox", { name: "Unit" }).click();
  await page.getByRole("option", { name: "years", exact: true }).click();
  await sheet.getByRole("button", { name: "Create the planned payment", exact: true }).click();
  await expect(sheet).toBeHidden();

  await visit(page, `/accounts/${accountId}`);

  const block = page.getByRole("region", { name: "Planned payments" });

  await expect(block.getByRole("link", { name: /Car insurance/ })).toContainText(
    "about €640.00 ±5%",
  );
  await block.getByRole("link", { name: "See all" }).click();
  await expect(page).toHaveURL(new RegExp(`/planned\\?account=${accountId}`));
  await expect(page.getByRole("link", { name: /Car insurance/ })).toBeVisible();
});

// Issue #484: who pays or is paid, in a planned payment's header and in the list.

const SALARY = "Salary - Example Corp";
const RENT = "Rent - Landlord";
const PHONE = "Phone - Mobileco";

/**
 * The issue's planned payments: a salary of "Example Corp", which has a logo, a phone bill of
 * "Mobileco", which has none, and a rent with no merchant, matched on a label.
 */
function declared(owner: string, accountId: string) {
  return data.asUser(owner, async (transaction) => {
    const merchants = await transaction
      .insert(merchant)
      .values([
        { userId: owner, name: "Example Corp" },
        { userId: owner, name: "Mobileco" },
      ])
      .returning({ id: merchant.id, name: merchant.name });

    const idOf = (name: string) => merchants.find((each) => each.name === name)?.id ?? null;
    const corp = idOf("Example Corp");

    const [pay] = await transaction
      .select({ id: category.id })
      .from(category)
      .where(and(eq(category.kind, "income"), eq(category.name, "Pay")));

    if (corp === null || pay === undefined) {
      throw new Error("The merchant or the category is missing.");
    }

    const logo = solidPng(8, [40, 110, 80]);

    await transaction.insert(merchantLogo).values({
      merchantId: corp,
      userId: owner,
      mediaType: "image/png",
      content: logo,
      sha256: createHash("sha256").update(logo).digest("hex"),
    });

    const monthly = {
      userId: owner,
      accountId,
      rhythm: "monthly" as const,
      startsOn: "2026-03-01",
    };

    const payments = await transaction
      .insert(plannedPayment)
      .values([
        {
          ...monthly,
          name: SALARY,
          kind: "income",
          amountMinor: 205_000,
          tolerancePercent: 10,
          categoryId: pay.id,
          merchantId: corp,
        },
        {
          ...monthly,
          name: RENT,
          kind: "expense",
          amountMinor: 64_000,
          labelPattern: "VIR LANDLORD",
        },
        {
          ...monthly,
          name: PHONE,
          kind: "expense",
          amountMinor: 999,
          merchantId: idOf("Mobileco"),
        },
      ])
      .returning({ id: plannedPayment.id, name: plannedPayment.name });

    return (name: string) => `/planned/${payments.find((each) => each.name === name)?.id ?? ""}`;
  });
}

/** An avatar showing the merchant's uploaded logo, drawn by the browser. */
async function expectLogo(avatar: Locator) {
  const image = avatar.locator("img");

  await expect(image).toHaveAttribute("src", /^\/api\/merchants\/[^/]+\/logo\?v=[0-9a-f]{16}$/);
  await expect
    .poll(async () => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
    .toBeGreaterThan(0);
}

/** The screen's header: its title and what it says under it. */
const screenHeader = (page: Page) => page.getByRole("main").locator("header").first();

test("a planned payment with a merchant: its page shows the merchant's name and logo in the header", async ({
  page,
  app,
  user,
}) => {
  const { owner, accountId } = await signedIn(page, app, user, "melisende");
  const pageOf = await declared(owner, accountId);

  await visit(page, pageOf(SALARY));

  const header = screenHeader(page);

  await expect(header).toContainText(`income · ${CURRENT} · Salary › Pay`);
  await expect(header.locator('[data-slot="page-who"]')).toHaveText("Example Corp");
  await expectLogo(header.locator('[data-slot="page-who"] [data-slot="avatar"]'));
});

test("a planned payment with a label and no merchant: its header shows the label it matches", async ({
  page,
  app,
  user,
}) => {
  const { owner, accountId } = await signedIn(page, app, user, "barnabe");
  const pageOf = await declared(owner, accountId);

  await visit(page, pageOf(RENT));

  const header = screenHeader(page);

  await expect(header).toContainText(`expense · ${CURRENT} · label holding "VIR LANDLORD"`);
  await expect(header.locator('[data-slot="avatar"]')).toHaveCount(0);
});

test("the list of planned payments shows each one's merchant logo or initials, and nothing for one matched by label", async ({
  page,
  app,
  user,
}) => {
  const { owner, accountId } = await signedIn(page, app, user, "clotilde");

  await declared(owner, accountId);
  await visit(page, "/planned");

  const row = (name: string) =>
    page
      .getByRole("list", { name: "Your planned payments" })
      .getByRole("link", { name: new RegExp(name) });

  // A row is drawn twice, for a phone and for a table: the one shown.
  const slot = (name: string) =>
    row(name).locator('[data-slot="planned-avatar"]').filter({ visible: true });

  await expectLogo(slot(SALARY).locator('[data-slot="avatar"]'));
  await expect(slot(PHONE).locator('[data-slot="avatar"]')).toHaveText("M");
  await expect(slot(PHONE).locator("img")).toHaveCount(0);
  await expect(slot(RENT)).toHaveCount(1);
  await expect(slot(RENT).locator('[data-slot="avatar"]')).toHaveCount(0);

  // The room is kept: every name starts at the same place.
  const startOf = async (name: string) =>
    (await row(name).getByText(name, { exact: true }).filter({ visible: true }).boundingBox())?.x;

  expect(await startOf(RENT)).toBe(await startOf(SALARY));
});

// Issue #485: the list puts the name first.

test("the list of planned payments puts the name first: whole at 1024 px, the account under it only under All accounts, ≈ on one line, the latest detail in a tooltip; at 390 px the name, the next date and the amount", async ({
  page,
  app,
  user,
}) => {
  const { owner, accountId } = await signedIn(page, app, user, "radegonde");
  const savings = await imports.createAccount(owner, "Savings account");
  const insurance = "Car insurance - Example Mutual Company";

  await data.asUser(owner, async (transaction) => {
    const monthly = { userId: owner, rhythm: "monthly" as const, startsOn: "2026-03-01" };

    await transaction.insert(plannedPayment).values([
      {
        ...monthly,
        accountId,
        name: insurance,
        kind: "expense",
        amountMinor: 64_000,
        tolerancePercent: 5,
      },
      {
        ...monthly,
        accountId: savings,
        name: "Fibre internet - Example Networks",
        kind: "expense",
        amountMinor: 2999,
      },
    ]);
  });

  await page.setViewportSize({ width: 1024, height: 800 });
  await visit(page, "/planned");

  const list = page.getByRole("list", { name: "Your planned payments" });
  const row = list.getByRole("link", { name: new RegExp(insurance) });
  const name = row.getByText(insurance, { exact: true });
  const facts = row.locator('[data-slot="planned-facts"]');
  const amount = row.locator('[data-slot="planned-amount"]');

  expect(await name.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
  await expect(facts).toHaveText(`${CURRENT} · monthly, on the 1st`);
  await expect(amount.locator('[aria-hidden="true"]')).toHaveText("≈ €640.00 ±5%");
  // Screen readers are given the words.
  await expect(row).toHaveAccessibleName(/about €640\.00 ±5%/);
  await expect(row).toHaveAccessibleName(/late.*expected Mar 1/);

  // The latest occurrence is its state's chip; its detail comes with the pointer.
  await row.locator('[data-slot="status-chip"]').hover();
  await expect(page.getByRole("tooltip").filter({ visible: true })).toHaveText("expected Mar 1");

  await visit(page, `/planned?account=${accountId}`);
  await expect(facts).toHaveText("monthly, on the 1st");

  // A hovered row keeps its chip readable. Firefox hovers it as the page loads under the pointer
  // left there; the others only once the pointer moves.
  await name.hover();
  await expectAccessible(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(name).toBeVisible();
  await expect(row.locator('[data-slot="planned-next"]')).toHaveText("next Apr 1");
  await expect(amount).toBeVisible();
  await expect(facts).toBeHidden();
  await expect(row.locator('[data-slot="status-chip"]')).toBeHidden();
});

test("motion: the create sheet slides in from its edge in 300 ms; under reduced motion it is there at once", async ({
  page,
  app,
  user,
}) => {
  await fullMotion(page);
  await signedIn(page, app, user, "anselme");

  const sheet = await openNewSheet(page);
  const create = page.getByRole("button", { name: "New planned payment", exact: true });

  // From the right edge on a desktop, from the bottom on a phone (`Sheet`), easing out.
  await expect(sheet).toHaveAttribute("data-side", onPhone(page) ? "bottom" : "right");
  await expect(sheet).toHaveCSS("transition-duration", "0.3s");
  await expect(sheet).toHaveCSS("transition-timing-function", "cubic-bezier(0, 0, 0.2, 1)");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  await page.emulateMedia({ reducedMotion: "reduce" });
  await create.click();
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveCSS("transition-duration", "0s");
  // In its place from the first frame: never stood off its edge, nothing under way; the preview's
  // rows have no motion of their own.
  await expect(sheet).toHaveCSS("translate", "none");
  expect(await sheet.evaluate((node) => node.getAnimations().length)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(create).toBeFocused();
});
