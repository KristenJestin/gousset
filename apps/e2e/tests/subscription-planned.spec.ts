import type { Locator, Page } from "@playwright/test";
import {
  account,
  category,
  entry,
  entryPart,
  merchant,
  statementLine,
} from "@gousset/db/schema/ledger";
import { and, eq, isNull } from "drizzle-orm";
import { Schema } from "effect";

import type { TestUser } from "../src/auth";
import { openBlock } from "../src/review";
import {
  addUser,
  animationsDone,
  connectMcp,
  expect,
  fixDay,
  personOfItsOwn,
  test,
  visit,
} from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #280, "How to verify": a monthly series of 9.99 detected for "Mobileco" is made planned;
// the subscriptions list shows it once, as planned, with its past occurrences paid. In the browser
// (the review's subscriptions, the row's "Make it planned…") and through MCP (`planned` `create`
// with `from_subscription`), against the built app and a real Postgres. The user's expenses are
// written as the app writes them. Every name, label and amount is invented.
//
// Since #282, "Make it planned…" opens the create sheet, prefilled with the whole declaration.
//
// The browser reads a fixed day (`fixDay`); the MCP door reads today from the server's clock, so
// its series is written in the months before the current one.

const TODAY = "2026-11-15";
const BLOCK = "Subscriptions and instalments";
const MOBILECO = "Mobileco";
const NAME = "Phone - Mobileco";
const DONE = `${NAME} is planned.`;

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** 9.99 to Mobileco on the 1st of each month given, `YYYY-MM`, from the everyday account. */
function seedPhone(owner: string, months: ReadonlyArray<string>) {
  return data.asUser(owner, async (transaction) => {
    const [everyday] = await transaction
      .insert(account)
      .values({ userId: owner, name: "Everyday account", kind: "current", currency: "EUR" })
      .returning({ id: account.id });

    const leisureOnly = and(
      eq(category.kind, "expense"),
      eq(category.name, "Leisure"),
      isNull(category.parentId),
    );

    const [leisure] = await transaction
      .select({ id: category.id })
      .from(category)
      .where(leisureOnly);

    const [phone] = await transaction
      .insert(merchant)
      .values({ userId: owner, name: MOBILECO })
      .returning({ id: merchant.id });

    if (everyday === undefined || leisure === undefined || phone === undefined) {
      throw new Error("The account, the category or the merchant is missing.");
    }

    for (const month of months) {
      const day = `${month}-01`;

      const [line] = await transaction
        .insert(statementLine)
        .values({
          userId: owner,
          accountId: everyday.id,
          source: "manual",
          bookedOn: day,
          amountMinor: -999,
          label: "PRLV SEPA MOBILECO",
        })
        .returning({ id: statementLine.id });

      const [expense] = await transaction
        .insert(entry)
        .values({
          userId: owner,
          kind: "expense",
          happenedOn: day,
          categoryId: leisure.id,
          merchantId: phone.id,
          classifiedBy: "user",
        })
        .returning({ id: entry.id });

      if (line === undefined || expense === undefined) {
        throw new Error("The line or its expense was not made.");
      }

      await transaction.insert(entryPart).values({
        userId: owner,
        entryId: expense.id,
        lineId: line.id,
        role: "payment",
        amountMinor: 999,
      });
    }
  });
}

/** July to November 2026, the browser's months. */
const BROWSER_MONTHS = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];

/** A user of the test's own with Mobileco's series, signed in on `page` on `TODAY`. */
async function signedInWithPhone(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));

  await seedPhone(await data.ownerOf(person.email), BROWSER_MONTHS);
  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);

  return person;
}

/** The block's groups. */
type Group = "Subscriptions" | "Planned" | "Paid in instalments";

/** The rows holding `name` in one of the block's groups. */
function rowIn(within: Locator, group: Group, name: string) {
  return within
    .getByRole("list", { name: group, exact: true })
    .getByRole("listitem")
    .filter({ hasText: name });
}

/** A toast's words, in the notifications (ui-sdk's announcer says them again outside). */
const toast = (page: Page, text: string) =>
  page.getByRole("region", { name: "Notifications" }).getByText(text, { exact: true });

/**
 * Opens Mobileco's menu and presses "Make it planned…": the create sheet (#282) opens, prefilled.
 */
async function openPlanDialog(within: Locator) {
  await within.getByRole("button", { name: `Actions for ${MOBILECO}`, exact: true }).click();
  await within.page().getByRole("menuitem", { name: "Make it planned…", exact: true }).click();

  const dialog = within.page().getByRole("dialog", { name: "New planned payment" });

  await expect(dialog).toBeVisible();

  return dialog;
}

test("a monthly series of 9.99 detected for Mobileco is made planned; the subscriptions list shows it once, as planned, with its past occurrences paid", async ({
  page,
  app,
  user,
}) => {
  await signedInWithPhone(page, app, user, "philemon");
  await visit(page, "/planned");

  const recurring = await openBlock(page, BLOCK);

  await expect(rowIn(recurring, "Subscriptions", MOBILECO)).toContainText("Monthly");

  const dialog = await openPlanDialog(recurring);

  // What it prefills, the whole declaration (#282's sheet): the merchant's name, the exact price,
  // the account, monthly; the preview lists the next occurrences.
  await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue(MOBILECO);
  await expect(dialog.getByRole("textbox", { name: "Amount" })).toHaveValue("9.99");
  await expect(dialog.getByRole("combobox", { name: "Account" })).toContainText("Everyday account");
  await expect(dialog.getByRole("radio", { name: "Exact" })).toBeChecked();
  await expect(
    dialog.getByRole("list", { name: "Next occurrences" }).getByRole("listitem"),
  ).toHaveCount(3);

  await dialog.getByRole("textbox", { name: "Name" }).fill(NAME);
  await dialog.getByRole("button", { name: "Create the planned payment", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(toast(page, DONE)).toBeVisible();

  // Once, as planned: no longer a subscription, its five payments its occurrences paid.
  await expect(rowIn(recurring, "Subscriptions", MOBILECO)).toHaveCount(0);
  await expect(rowIn(recurring, "Planned", NAME)).toContainText("Monthly · 5 paid");
  await expect(recurring.getByRole("listitem").filter({ hasText: "Mobileco" })).toHaveCount(1);

  // Read again from the server: the same.
  await visit(page, "/planned");

  const again = await openBlock(page, BLOCK);

  await expect(rowIn(again, "Planned", NAME)).toContainText("5 paid");
  await expect(again.getByRole("listitem").filter({ hasText: "Mobileco" })).toHaveCount(1);
});

/** The month `offset` months from the current one, `YYYY-MM`, as the server's clock reads it. */
function monthFromNow(offset: number): string {
  const now = new Date();

  return new Date(Date.UTC(now.getFullYear(), now.getMonth() + offset, 1))
    .toISOString()
    .slice(0, 7);
}

test("an MCP client makes Mobileco's 9.99 a month planned: month subscriptions no longer lists it, planned shows its past occurrences paid", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(120_000);

  const person = await addUser(app.baseURL, user, personOfItsOwn("isidore"));
  const months = [-4, -3, -2, -1].map(monthFromNow);
  const [firstMonth = ""] = months;
  const lastMonth = monthFromNow(-1);

  await seedPhone(await data.ownerOf(person.email), months);
  await page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: (consent) => consent.getByRole("button", { name: "Allow read and write" }).click(),
    scope: "read write",
    clientId: mcpClientId,
  });

  const call = async (name: string, args: { readonly [key: string]: Schema.Json }) => {
    const result = await session.client.callTool({ name, arguments: args });
    const [text] = result.content ?? [];

    return { error: result.isError === true, text: text?.type === "text" ? text.text : "" };
  };

  const before = await call("month", { action: "subscriptions", month: lastMonth });

  expect(before.text).toContain("- Mobileco: monthly");

  const made = await call("planned", {
    action: "create",
    from_subscription: MOBILECO,
    name: NAME,
  });

  expect(made.error).toBe(false);
  expect(made.text).toContain(`"${NAME}" is declared from Mobileco's subscription`);
  expect(made.text).toContain("9.99 EUR exact, Mobileco; every month on the 1st");

  // Its past occurrences, each paid by the series' line of its month.
  const shown = await call("planned", { action: "show", name: NAME, from: `${firstMonth}-01` });

  for (const month of months) {
    expect(shown.text).toContain(`- ${month}-01: paid, by 9.99 EUR on ${month}-01`);
  }

  // Once, as planned: month subscriptions no longer lists it; planned does.
  const after = await call("month", { action: "subscriptions", month: lastMonth });
  const listed = await call("planned", { action: "list" });

  expect(after.text).not.toContain("- Mobileco:");
  expect(listed.text).toContain(`- ${NAME}: expense from Everyday account`);

  // Made planned twice, the second finds no subscription left.
  const again = await call("planned", { action: "create", from_subscription: MOBILECO });

  expect(again.error).toBe(true);
  expect(again.text).toContain("No subscription of Mobileco's is detected today");
});

/** One frame of the page's clock, as its `requestAnimationFrame` counts them. */
const FRAME_MS = 16;

/** Frames enough for a fold of 200 ms (13 of them), and to spare. */
const FOLD_FRAMES = 40;

/** How long, in real time, the rows read again may take to come. */
const READ_AGAIN_MS = 10_000;

const Height = Schema.NullOr(Schema.Number);

/** The height of the block's drawn row of `name`, null once it is gone. */
const heightOf = (page: Page, name: string) =>
  page
    .evaluate(
      `(() => {
        const rows = [...document.querySelectorAll('[data-slot="subscription-row"]')];
        const found = rows.find((element) =>
          element.getClientRects().length > 0 &&
          (element.textContent ?? "").includes(${JSON.stringify(name)}) &&
          element.closest('[aria-labelledby]')?.previousElementSibling?.textContent === "Subscriptions",
        );

        return found === undefined ? null : found.clientHeight;
      })()`,
    )
    .then((value) => Schema.decodeUnknownSync(Height)(value));

for (const reduced of [false, true]) {
  const how = reduced ? "under reduced motion, it is gone at once" : "it folds in 200 ms";
  const motion = reduced ? "reduced" : "full";

  test(`motion: a subscription made planned folds away from the subscriptions, as one said to be none; ${how}`, async ({
    page,
    app,
    user,
  }) => {
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
    await signedInWithPhone(page, app, user, reduced ? "clemence" : "barnabe");
    await visit(page, "/planned");
    await expect(page.locator("html")).toHaveAttribute("data-motion", motion);

    const recurring = await openBlock(page, BLOCK);

    await animationsDone(page);

    const dialog = await openPlanDialog(recurring);
    const whole = await heightOf(page, MOBILECO);

    if (whole === null) {
      throw new Error("Mobileco's row is not drawn.");
    }

    // The row leaves once the rows are read again after the answer. The page's clock is paused
    // before it, then moved on one frame at a time, so that every frame of the row's way out is read
    // however slow the runner (#338); the rows read again come in real time, hence the bound.
    const heights: Array<number> = [];
    const until = Date.now() + READ_AGAIN_MS;
    let folded = 0;

    await page.clock.pauseAt(new Date(`${TODAY}T12:00:00Z`));

    try {
      await dialog.getByRole("button", { name: "Create the planned payment", exact: true }).click();
      await expect(toast(page, `${MOBILECO} is planned.`)).toBeAttached();

      while (folded < FOLD_FRAMES && Date.now() < until) {
        await page.clock.runFor(FRAME_MS);

        const height = await heightOf(page, MOBILECO);

        if (height === null) {
          break;
        }

        heights.push(height);
        folded += height < whole ? 1 : 0;
      }
    } finally {
      await page.clock.resume();
    }

    await expect(rowIn(recurring, "Subscriptions", MOBILECO)).toHaveCount(0);

    const folding = heights.filter((height) => height > 0 && height < whole);

    // On its way out, its height only goes down.
    expect(heights).toEqual(heights.toSorted((a, b) => b - a));

    if (reduced) {
      expect(folding).toEqual([]);
    } else {
      expect(folding.length).toBeGreaterThan(0);
    }

    await animationsDone(page);
  });
}
