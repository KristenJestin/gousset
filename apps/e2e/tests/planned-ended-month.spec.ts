import type { Locator, Page } from "@playwright/test";
import { account, statementLine } from "@gousset/db/schema/ledger";
import { plannedPayment, plannedPaymentMatch } from "@gousset/db/schema/planned";

import type { TestUser } from "../src/auth";
import { openBlock } from "../src/review";
import { addUser, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #493, "How to verify": "Subscriptions and instalments" (the review's until #508, the
// planned payments' page's since) lists, under "Planned", only the payments that had not ended
// before the month, and says of a paused one what the Planned page's list says. Against the built app and a real Postgres; the planned payments and the
// lines that paid them are written as the app writes them. Every name and amount is invented. The
// browser and the server read a fixed day (`fixDay`), 7 December 2026.

const TODAY = "2026-12-07";
const BLOCK = "Subscriptions and instalments";

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** A monthly expense: its day of the month is its first day's. */
type Declared = {
  readonly name: string;
  readonly amountMinor: number;
  readonly startsOn: string;
  readonly endsOn?: string;
  readonly occurrenceCount?: number;
  readonly endedOn?: string;
  readonly pausedSince?: string;
  /** The occurrences a line paid, by their day. */
  readonly paidOn: ReadonlyArray<string>;
};

/** "Weekly magazine", the issue's example: 6.90 every month on the 8th, until April. */
const MAGAZINE: Declared = {
  name: "Weekly magazine",
  amountMinor: 690,
  startsOn: "2025-02-08",
  endsOn: "2026-04-08",
  paidOn: ["2026-03-08", "2026-04-08"],
};

/** One that goes on. */
const RENT: Declared = {
  name: "Rent - Glycine Homes",
  amountMinor: 69_000,
  startsOn: "2026-01-05",
  paidOn: ["2026-04-05"],
};

/** A user of the test's own with these planned payments, signed in on `page` on `TODAY`. */
async function signedInWith(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
  payments: ReadonlyArray<Declared>,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  await data.asUser(owner, async (transaction) => {
    const [everyday] = await transaction
      .insert(account)
      .values({ userId: owner, name: "Everyday account", kind: "current", currency: "EUR" })
      .returning({ id: account.id });

    if (everyday === undefined) {
      throw new Error("The account was not made.");
    }

    for (const { paidOn, ...declared } of payments) {
      const [payment] = await transaction
        .insert(plannedPayment)
        .values({
          ...declared,
          userId: owner,
          accountId: everyday.id,
          kind: "expense",
          rhythm: "monthly",
        })
        .returning({ id: plannedPayment.id });

      for (const day of paidOn) {
        const [line] = await transaction
          .insert(statementLine)
          .values({
            userId: owner,
            accountId: everyday.id,
            source: "manual",
            bookedOn: day,
            amountMinor: -declared.amountMinor,
            label: `PRLV ${declared.name.toUpperCase()}`,
          })
          .returning({ id: statementLine.id });

        if (payment === undefined || line === undefined) {
          throw new Error("The planned payment or its line was not made.");
        }

        await transaction
          .insert(plannedPaymentMatch)
          .values({ userId: owner, plannedPaymentId: payment.id, occursOn: day, lineId: line.id });
      }
    }
  });

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
}

/**
 * The planned rows of a month's "Subscriptions and instalments", today's when none is given: the
 * planned payments' page's since #508.
 */
async function plannedOf(page: Page, month?: string): Promise<Locator> {
  await visit(page, month === undefined ? "/planned" : `/planned?month=${month}`);

  const recurring = await openBlock(page, BLOCK);

  return recurring.getByRole("list", { name: "Planned", exact: true }).getByRole("listitem");
}

test("a planned payment ended before the month: not listed in that month's Subscriptions and instalments", async ({
  page,
  app,
  user,
}) => {
  await signedInWith(page, app, user, "leocadie", [
    MAGAZINE,
    // The same, ended by its number of times, and by the user's hand.
    {
      name: "Piano lessons",
      amountMinor: 4000,
      startsOn: "2026-01-12",
      occurrenceCount: 3,
      paidOn: [],
    },
    {
      name: "Old gym",
      amountMinor: 2500,
      startsOn: "2026-01-02",
      endedOn: "2026-11-30",
      paidOn: [],
    },
    RENT,
  ]);

  const december = await plannedOf(page);

  await expect(december).toHaveCount(1);
  await expect(december).toContainText(RENT.name);

  // May, the month after the magazine's last day: it is not there either.
  const may = await plannedOf(page, "2026-05");

  await expect(may.filter({ hasText: RENT.name })).toHaveCount(1);
  await expect(may.filter({ hasText: MAGAZINE.name })).toHaveCount(0);
});

test("a planned payment that ends inside the month: listed for that month, with what was paid", async ({
  page,
  app,
  user,
}) => {
  await signedInWith(page, app, user, "anatole", [
    MAGAZINE,
    {
      name: "Old gym",
      amountMinor: 2500,
      startsOn: "2026-01-02",
      endedOn: "2026-12-03",
      paidOn: ["2026-11-02", "2026-12-02"],
    },
  ]);

  const april = await plannedOf(page, "2026-04");
  const magazine = april.filter({ hasText: MAGAZINE.name });

  await expect(magazine).toContainText("Monthly · 2 paid");
  await expect(magazine).toContainText("€6.90");

  // Ended by the user on 3 December, today's month.
  const december = await plannedOf(page);

  await expect(december.filter({ hasText: "Old gym" })).toContainText("Monthly · 2 paid");
});

test("a paused planned payment: whatever the Planned page says of it, the review says the same", async ({
  page,
  app,
  user,
}) => {
  await signedInWith(page, app, user, "eusebie", [
    {
      name: "Gym",
      amountMinor: 2500,
      startsOn: "2026-01-02",
      pausedSince: "2026-12-01",
      paidOn: ["2026-11-02"],
    },
    RENT,
  ]);

  await visit(page, "/planned?shown=paused");
  await expect(page.getByRole("radio", { name: "Paused (1)" })).toBeChecked();
  await expect(page.getByRole("link", { name: /Gym/ })).toBeVisible();

  const december = await plannedOf(page);
  const gym = december.filter({ hasText: "Gym" });

  await expect(gym.getByText("Paused", { exact: true })).toBeVisible();
  await expect(gym).toContainText("Monthly · 1 paid");
  await expect(
    december.filter({ hasText: RENT.name }).getByText("Paused", { exact: true }),
  ).toHaveCount(0);

  // A month before the pause began says nothing of it.
  const november = await plannedOf(page, "2026-11");
  const before = november.filter({ hasText: "Gym" });

  await expect(before).toContainText("Monthly · 1 paid");
  await expect(before.getByText("Paused", { exact: true })).toHaveCount(0);
});
