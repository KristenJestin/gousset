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

// The scenarios of issue #324, "How to verify", in the browser: the month's subscriptions and
// instalment plans in the review, each answered from there as through MCP's `merchants` `edit`
// (#269): no subscription, paid in instalments with its count, no plan, the answer taken back.
// Against the built app and a real Postgres; each user is the test's own, their expenses written
// as the app writes them, read on a fixed day. Every name, label and amount is invented.
//
// The MCP door reads today from the server's clock, not the page's cookie: what it is asked of
// here is October 2026's subscriptions, read as of that month's last day whatever today is.

const TODAY = "2026-11-15";

// The subscriptions to answer on are the planned payments' page's since #508, for its `month`.
const OCTOBER = "/planned?month=2026-10";
const BLOCK = "Subscriptions and instalments";
const GONE = "Example Gym's payments are no subscription.";

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** An expense of the user's: its line on the everyday account, its one payment part. */
type Payment = { readonly day: string; readonly minor: number; readonly label: string };

/** A merchant of the user's and its payments, as the app writes them. */
type Series = { readonly merchant: string; readonly payments: ReadonlyArray<Payment> };

/** €29.90 to a gym on the 5th of each month, June to October 2026: a subscription. */
const GYM: Series = {
  merchant: "Example Gym",
  payments: ["06", "07", "08", "09", "10"].map((month) => ({
    day: `2026-${month}-05`,
    minor: 2990,
    label: "PRLV EXAMPLE GYM",
  })),
};

/** €49.72 to a shop on the 8th, August to October 2026, labelled 1/4 to 3/4: a plan. */
const SHOP: Series = {
  merchant: "Example Shop",
  payments: ["08", "09", "10"].map((month, index) => ({
    day: `2026-${month}-08`,
    minor: 4972,
    label: `EXAMPLE SHOP ${index + 1}/4`,
  })),
};

/** Writes the everyday account and each series' expenses, in Leisure; answers their ids. */
function seed(owner: string, series: ReadonlyArray<Series>) {
  return data.asUser(owner, async (transaction) => {
    const ids = new Map<string, string>();

    const [everyday] = await transaction
      .insert(account)
      .values({ userId: owner, name: "Everyday account", kind: "current", currency: "EUR" })
      .returning({ id: account.id });

    const leisureOnly = and(
      eq(category.kind, "expense"),
      eq(category.name, "Leisure"),
      isNull(category.parentId),
    );

    const [leisureCategory] = await transaction
      .select({ id: category.id })
      .from(category)
      .where(leisureOnly);

    if (everyday === undefined || leisureCategory === undefined) {
      throw new Error("The account or the category is missing.");
    }

    for (const each of series) {
      const [made] = await transaction
        .insert(merchant)
        .values({ userId: owner, name: each.merchant })
        .returning({ id: merchant.id });

      if (made === undefined) {
        throw new Error("The merchant was not made.");
      }

      ids.set(each.merchant, made.id);

      for (const payment of each.payments) {
        const [line] = await transaction
          .insert(statementLine)
          .values({
            userId: owner,
            accountId: everyday.id,
            source: "manual",
            bookedOn: payment.day,
            amountMinor: -payment.minor,
            label: payment.label,
          })
          .returning({ id: statementLine.id });

        const [expense] = await transaction
          .insert(entry)
          .values({
            userId: owner,
            kind: "expense",
            happenedOn: payment.day,
            categoryId: leisureCategory.id,
            merchantId: made.id,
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
          amountMinor: payment.minor,
        });
      }
    }

    return ids;
  });
}

/** A user of the test's own with `series`, signed in on `page` on `day`. */
async function signedInWith(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
  series: ReadonlyArray<Series>,
  day = TODAY,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const merchants = await seed(await data.ownerOf(person.email), series);

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, day);

  return merchants;
}

/** Allows the MCP client to read and write, on its consent page. */
const allow = (consent: Page) =>
  consent.getByRole("button", { name: "Allow read and write" }).click();

/** The block's two groups. */
type Group = "Subscriptions" | "Paid in instalments";

/** A merchant's row in one of the block's groups. */
function rowIn(within: Locator, group: Group, name: string) {
  const list = within.getByRole("list", { name: group, exact: true });

  return list.getByRole("listitem").filter({ hasText: name });
}

/** Opens a row's menu, and answers the item it holds to press. */
async function openMenu(within: Locator, name: string) {
  const button = within.getByRole("button", { name: `Actions for ${name}`, exact: true });

  await button.click();

  return (item: string) => within.page().getByRole("menuitem", { name: item, exact: true });
}

/**
 * A toast's words, in the notifications: ui-sdk's announcer, outside them, says the same words for
 * screen readers.
 */
const toast = (page: Page, text: string) =>
  page.getByRole("region", { name: "Notifications" }).getByText(text, { exact: true });

/** Opens a row's menu and presses one of its items. */
async function answer(within: Locator, name: string, item: string) {
  const itemOf = await openMenu(within, name);

  await itemOf(item).click();
}

/** Gives the count in the dialog a menu item opened, and confirms it. */
async function confirmCount(page: Page, count: number) {
  const dialog = page.getByRole("dialog", { name: "Paid in instalments" });

  await expect(dialog).toBeVisible();
  await dialog.getByRole("spinbutton", { name: "Instalments" }).fill(String(count));
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(dialog).toBeHidden();
}

test("a monthly series said to be no subscription leaves the subscriptions, and MCP reads the same", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(120_000);
  await signedInWith(page, app, user, "gaspard", [GYM]);
  await visit(page, OCTOBER);

  const subscriptions = await openBlock(page, BLOCK);
  const gym = rowIn(subscriptions, "Subscriptions", GYM.merchant);

  await expect(gym).toContainText("Monthly");
  await answer(subscriptions, GYM.merchant, "Not a subscription");
  await expect(gym).toHaveCount(0);
  await expect(toast(page, GONE)).toBeVisible();

  // The same answer, read through MCP: October lists no subscription of the gym's any more.
  const session = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allow,
    scope: "read write",
    clientId: mcpClientId,
  });

  const call = async (name: string, args: { readonly [key: string]: Schema.Json }) => {
    const result = await session.client.callTool({ name, arguments: args });
    const [text] = result.content ?? [];

    return text?.type === "text" ? text.text : "";
  };

  const october = await call("month", { action: "subscriptions", month: "2026-10" });
  const shown = await call("merchants", { action: "show", merchant: GYM.merchant });

  expect(october).not.toContain("- Example Gym:");
  expect(shown).toContain("The user said its payments are no subscription");

  // Taken back through MCP, the review proposes it again.
  await call("merchants", { action: "edit", merchant: GYM.merchant, subscription: true });
  await visit(page, OCTOBER);

  const again = await openBlock(page, BLOCK);

  await expect(rowIn(again, "Subscriptions", GYM.merchant)).toBeVisible();
});

test("a merchant said to be no subscription is proposed again from its page", async ({
  page,
  app,
  user,
}) => {
  const merchants = await signedInWith(page, app, user, "honorine", [GYM]);

  await visit(page, OCTOBER);
  await answer(await openBlock(page, BLOCK), GYM.merchant, "Not a subscription");
  await expect(toast(page, GONE)).toBeVisible();

  const said = "You said its payments are no subscription: they are never proposed as one.";
  const proposeAgain = page.getByRole("button", { name: "Propose them again" });

  await visit(page, `/settings/merchants/${merchants.get(GYM.merchant) ?? ""}`);
  await expect(page.getByText(said)).toBeVisible();
  await proposeAgain.click();
  await expect(proposeAgain).toHaveCount(0);

  await visit(page, OCTOBER);

  const again = await openBlock(page, BLOCK);

  await expect(rowIn(again, "Subscriptions", GYM.merchant)).toBeVisible();
});

test("a series labelled 1/4 to 3/4 is proposed as a plan; confirmed with 4, it is never stopped", async ({
  page,
  app,
  user,
}) => {
  // November, past the day the fourth was due (the 8th) and its tolerance: none came.
  await signedInWith(page, app, user, "leandre", [SHOP], "2026-11-20");
  await visit(page, OCTOBER);

  const october = await openBlock(page, BLOCK);
  const plan = rowIn(october, "Paid in instalments", SHOP.merchant);

  await expect(plan).toContainText("Proposed");
  await expect(plan).toContainText("3 of 4 paid");

  await answer(october, SHOP.merchant, "Confirm, 4 instalments…");
  await confirmCount(page, 4);
  await expect(toast(page, "Example Shop: paid in 4 instalments.")).toBeVisible();
  await expect(plan).toContainText("3 of 4 paid");
  await expect(plan).not.toContainText("Proposed");

  // November, the fourth missing: still a plan, and nowhere stopped.
  await visit(page, "/planned?month=2026-11");

  const november = await openBlock(page, BLOCK);

  await expect(rowIn(november, "Paid in instalments", SHOP.merchant)).toBeVisible();
  await expect(rowIn(november, "Subscriptions", SHOP.merchant)).toHaveCount(0);
  await expect(november).not.toContainText("Stopped");
});

test("a plan refused is a subscription again; taking the answer back proposes it again", async ({
  page,
  app,
  user,
}) => {
  await signedInWith(page, app, user, "ombeline", [SHOP]);
  await visit(page, OCTOBER);

  const october = await openBlock(page, BLOCK);
  const plan = rowIn(october, "Paid in instalments", SHOP.merchant);
  const subscription = rowIn(october, "Subscriptions", SHOP.merchant);

  await answer(october, SHOP.merchant, "Not an instalment plan");
  await expect(plan).toHaveCount(0);

  // Three payments a month apart at one price: a subscription, which says the user's answer.
  await expect(subscription).toContainText("Monthly");
  await expect(subscription).toContainText("Not a plan");

  await answer(october, SHOP.merchant, "Take my answer back");
  await expect(subscription).toHaveCount(0);
  await expect(plan).toContainText("Proposed");
});

test("a confirmed plan taken back is proposed again", async ({ page, app, user }) => {
  await signedInWith(page, app, user, "clothilde", [SHOP]);
  await visit(page, OCTOBER);

  const october = await openBlock(page, BLOCK);
  const plan = rowIn(october, "Paid in instalments", SHOP.merchant);

  await answer(october, SHOP.merchant, "Confirm, 4 instalments…");
  await confirmCount(page, 4);
  await expect(plan).not.toContainText("Proposed");

  // The same series, the same row: it leaves as the answer is taken back, and comes back proposed
  // once the plans are read again (#402).
  await answer(october, SHOP.merchant, "Take my answer back");
  await expect(toast(page, "Example Shop: your answer is taken back.")).toBeVisible();
  await expect(plan).toContainText("Proposed");
});

test("an answer is undone from its toast", async ({ page, app, user }) => {
  await signedInWith(page, app, user, "philemon", [GYM]);
  await visit(page, OCTOBER);

  const october = await openBlock(page, BLOCK);
  const gym = rowIn(october, "Subscriptions", GYM.merchant);

  await answer(october, GYM.merchant, "Not a subscription");
  await expect(gym).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(gym).toBeVisible();
});

const Height = Schema.NullOr(Schema.Number);

/** One frame of the page's clock, as its `requestAnimationFrame` counts them. */
const FRAME_MS = 16;

/** Frames enough for a fold of 200 ms (13 of them), and to spare. */
const FOLD_FRAMES = 40;

/**
 * The height of the block's row of `name` at each frame of its way out, once `leave` started it:
 * from whole to gone. Its content's (`clientHeight`), its border left out. The page's clock (fixed
 * by `fixDay`) is paused before `leave` and moved on one frame at a time, so that every frame of
 * the fold is run and read however slow the runner (#338); it runs again before this returns.
 *
 * On a phone the block's content is drawn twice: in the page, hidden there (`Folded`), and in the
 * sheet that shows it. Only a row that is drawn (it has a box, even of no height) is read: the
 * hidden copy's row, of no height from the start, is never the one the user sees fold.
 */
async function heightsAsItLeaves(page: Page, name: string, leave: () => Promise<void>) {
  const read = `(() => {
    const rows = [...document.querySelectorAll('[data-slot="subscription-row"]')];
    const found = rows.find((element) =>
      element.getClientRects().length > 0 &&
      (element.textContent ?? "").includes(${JSON.stringify(name)}),
    );

    return found === undefined ? null : found.clientHeight;
  })()`;

  const whole = Schema.decodeUnknownSync(Schema.Number)(await page.evaluate(read));
  const heights: Array<number> = [];

  await page.clock.pauseAt(new Date(`${TODAY}T12:00:00Z`));

  try {
    await leave();

    for (let frame = 0; frame < FOLD_FRAMES; frame += 1) {
      await page.clock.runFor(FRAME_MS);

      const height = Schema.decodeUnknownSync(Height)(await page.evaluate(read));

      if (height === null) {
        break;
      }

      heights.push(height);
    }
  } finally {
    await page.clock.resume();
  }

  return { whole, heights };
}

for (const reduced of [false, true]) {
  const how = reduced ? "under reduced motion, it is gone at once" : "it folds in 200 ms";
  const motion = reduced ? "reduced" : "full";

  test(`motion: a subscription said to be none folds away from the list; ${how}`, async ({
    page,
    app,
    user,
  }) => {
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
    await signedInWith(page, app, user, reduced ? "sidonie" : "anatole", [GYM]);
    await visit(page, OCTOBER);
    await expect(page.locator("html")).toHaveAttribute("data-motion", motion);

    const october = await openBlock(page, BLOCK);

    await animationsDone(page);

    // The menu opens before the clock stops: only the row's way out is read frame by frame.
    const itemOf = await openMenu(october, GYM.merchant);
    const notOne = itemOf("Not a subscription");

    await expect(notOne).toBeVisible();
    await animationsDone(page);

    const { whole, heights } = await heightsAsItLeaves(page, GYM.merchant, async () => {
      await notOne.click();
      // The answer's toast comes in the render that starts the row's exit.
      await expect(toast(page, GONE)).toBeAttached();
    });

    await expect(rowIn(october, "Subscriptions", GYM.merchant)).toHaveCount(0);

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
