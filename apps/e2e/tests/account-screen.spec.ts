import type { Page } from "@playwright/test";
import {
  DatabaseAccountStore,
  DatabaseCategoryStore,
  DatabaseLineStore,
  Today,
  merchantsLayer,
  setLoanSchedule,
} from "@gousset/core";
import type { AccountStore, CategoryStore, LineStore, Merchants } from "@gousset/core";
import { account, accountBalance, statementImport, statementLine } from "@gousset/db/schema/ledger";
import { transfer } from "@gousset/db/schema/transfers";
import type { UserData } from "@gousset/db/user-data";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import {
  addUser,
  expect,
  fixDay,
  fullMotion,
  openDetails,
  personOfItsOwn,
  test,
  visit,
} from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #509: an account's page as the 1.0 wireframes draw it (docs/prototypes/1.0/02-account.html),
// one scenario per numbered decision of its panel that a test can see, at 1440 and on a phone (the
// phone's project runs in the full matrix). Each test has a user of its own, whose accounts and
// lines are written here; every name, label and amount is invented, on the wireframes' day.

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** The wireframes' day, Monday, December 7, 2026. */
const TODAY = "2026-12-07";

type Services = AccountStore | CategoryStore | Merchants | LineStore | UserData;

/** Runs the core's writes on the worker's database, `TODAY` as today. */
const run = <A, E>(effect: Effect.Effect<A, E, Services>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(
          DatabaseAccountStore,
          DatabaseCategoryStore,
          merchantsLayer,
          DatabaseLineStore,
          data.layer,
        ).pipe(Layer.provide(data.layer)),
      ),
      Effect.provideService(Today, { day: Effect.succeed(TODAY) }),
    ),
  );

type Line = {
  readonly bookedOn: string;
  readonly amountMinor: number;
  readonly label: string;
  /** A transfer in from this account: its side out is written there, and the two are paired. */
  readonly from?: string;
};

type Made = {
  readonly name: string;
  readonly kind: "current" | "savings" | "card" | "investment" | "loan" | "benefit";
  readonly envelope?: "pea" | "livret_a";
  readonly mode?: "lines" | "balance";
  readonly openingBalanceMinor?: number;
  readonly openedOn?: string;
  readonly closedOn?: string;
  readonly settlesIntoAccountId?: string;
  readonly borrowedMinor?: number;
  readonly lines?: ReadonlyArray<Line & { readonly expiresOn?: string }>;
};

/** An account of `owner`'s at Riverside Bank, with its lines, as the user's own rows: its id. */
async function made(owner: string, values: Made): Promise<string> {
  const institutionId = await data.institutionId(owner, "Riverside Bank");

  return data.asUser(owner, async (each) => {
    const [created] = await each
      .insert(account)
      .values({
        userId: owner,
        name: values.name,
        kind: values.kind,
        envelope: values.envelope ?? null,
        institutionId,
        currency: "EUR",
        mode: values.mode ?? "lines",
        openingBalanceMinor: values.openingBalanceMinor ?? 0,
        openedOn: values.openedOn ?? null,
        closedOn: values.closedOn ?? null,
        settlesIntoAccountId: values.settlesIntoAccountId ?? null,
        borrowedMinor: values.borrowedMinor ?? null,
      })
      .returning({ id: account.id });

    if (created === undefined) {
      throw new Error("The account was not created.");
    }

    for (const line of values.lines ?? []) {
      const [written] = await each
        .insert(statementLine)
        .values({
          userId: owner,
          accountId: created.id,
          source: "manual",
          bookedOn: line.bookedOn,
          amountMinor: line.amountMinor,
          label: line.label,
          expiresOn: line.expiresOn ?? null,
        })
        .returning({ id: statementLine.id });

      if (line.from !== undefined && written !== undefined) {
        const [out] = await each
          .insert(statementLine)
          .values({
            userId: owner,
            accountId: line.from,
            source: "manual",
            bookedOn: line.bookedOn,
            amountMinor: 0 - line.amountMinor,
            label: line.label,
          })
          .returning({ id: statementLine.id });

        if (out !== undefined) {
          await each
            .insert(transfer)
            .values({ userId: owner, outLineId: out.id, inLineId: written.id, pairedBy: "user" });
        }
      }
    }

    return created.id;
  });
}

/** A user of the test's own, signed in on `page` on `TODAY`: their id. */
async function signedIn(
  page: Page,
  app: { readonly baseURL: string },
  admin: TestUser,
  local: string,
): Promise<string> {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(local));

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);

  return data.ownerOf(person.email);
}

/**
 * A current account opened with 1,000.00: November's rent and a transfer to its Livret A, then
 * December's salary, rent and fuel. Its balance today is 2,235.91; December so far, +2,911.00 in
 * and −735.09 out.
 */
const CURRENT_LINES: ReadonlyArray<Line> = [
  { bookedOn: "2026-11-05", amountMinor: -69_000, label: "PRLV GLYCINE HOMES LOYER" },
  { bookedOn: "2026-11-20", amountMinor: -25_000, label: "VIR LIVRET A" },
  { bookedOn: "2026-12-02", amountMinor: 291_100, label: "VIR ACME CONSULTING SALAIRE" },
  { bookedOn: "2026-12-05", amountMinor: -69_000, label: "PRLV GLYCINE HOMES LOYER" },
  { bookedOn: "2026-12-06", amountMinor: -4509, label: "CB FUELSTOP 0412 RIVERTON" },
];

const currentOf = (owner: string) =>
  made(owner, {
    name: "Current account",
    kind: "current",
    openingBalanceMinor: 100_000,
    openedOn: "2019-03-03",
    lines: CURRENT_LINES,
  });

/**
 * A deferred card debited from the current account: October's purchase and its debit, November's
 * and its debit, then two purchases in December. 90.91 to be debited, for 2 purchases since Dec 1.
 * Its debits are transfers from the current account, whose balance they bring to 1,409.51.
 */
const cardOf = (owner: string, current: string) =>
  made(owner, {
    name: "Deferred card",
    kind: "card",
    settlesIntoAccountId: current,
    lines: [
      { bookedOn: "2026-10-12", amountMinor: -44_035, label: "CB GREENMARKET" },
      { bookedOn: "2026-10-31", amountMinor: 44_035, label: "PRLV CARTE DIFFEREE", from: current },
      { bookedOn: "2026-11-15", amountMinor: -38_605, label: "CB CORNER GROCER" },
      { bookedOn: "2026-11-30", amountMinor: 38_605, label: "PRLV CARTE DIFFEREE", from: current },
      { bookedOn: "2026-12-01", amountMinor: -4800, label: "CB GREENMARKET" },
      { bookedOn: "2026-12-04", amountMinor: -4291, label: "CB FUELSTOP 0412 RIVERTON" },
    ],
  });

/** A Livret A opened in 2015 at 18,000.00, 250.00 paid in on November 20: 18,250.00. */
const livretOf = (owner: string) =>
  made(owner, {
    name: "Livret A",
    kind: "savings",
    envelope: "livret_a",
    openingBalanceMinor: 1_800_000,
    openedOn: "2015-05-04",
    lines: [{ bookedOn: "2026-11-20", amountMinor: 25_000, label: "VIR DEPUIS COMPTE COURANT" }],
  });

/** The first block's headline, the kind's own (decision 1). */
const headline = (page: Page) => page.locator('[data-slot="account-headline"]').first();

const headlineLabel = (page: Page) => headline(page).locator("dt").first();

test("1 · a first block per kind, its headline first", async ({ page, app, user }) => {
  // Seven account pages in one test: on the slowest project (firefox-phone) they come close to the
  // default 30 seconds, and a full run once went past them (#574).
  test.setTimeout(60_000);

  const owner = await signedIn(page, app, user, "account-509-kinds");
  const current = await currentOf(owner);
  const card = await cardOf(owner, current);
  const livret = await livretOf(owner);

  const benefit = await made(owner, {
    name: "MealCard",
    kind: "benefit",
    lines: [{ bookedOn: "2026-12-01", amountMinor: 22_000, label: "MEALCARD CREDIT" }],
  });

  const loan = await made(owner, {
    name: "Mortgage",
    kind: "loan",
    mode: "balance",
    openingBalanceMinor: -16_056_862,
  });

  const closed = await made(owner, {
    name: "Old savings",
    kind: "savings",
    openingBalanceMinor: 120_000,
    closedOn: "2026-12-07",
  });

  const expected = [
    [current, "Balance today", "€1,409.51"],
    [card, "To be debited", "€90.91"],
    [livret, "Balance", "€18,250.00"],
    [benefit, "Usable", "€220.00"],
    [loan, "Capital owed", "€160,568.62"],
    [closed, "Closed on", "Dec 7, 2026"],
  ] as const;

  for (const [id, label, value] of expected) {
    await visit(page, `/accounts/${id}`);
    await expect(headlineLabel(page)).toHaveText(label);
    await expect(headline(page).locator('[data-slot="account-headline-value"]')).toContainText(
      value,
    );
  }

  // Never a cash "Balance" for what is no cash: a card says what will be debited, and from where.
  await visit(page, `/accounts/${card}`);
  await expect(headline(page)).toContainText("from Current account, for 2 purchases since Dec 1");
  await expect(headline(page)).toContainText("Last debit");
  await expect(headline(page)).toContainText("Nov 30, from Current account");
  await expect(headline(page)).not.toContainText("Balance");
});

test("2 · in and out of the month only where money moves through the account", async ({
  page,
  app,
  user,
}) => {
  const owner = await signedIn(page, app, user, "account-509-in-out");
  const current = await currentOf(owner);
  const livret = await livretOf(owner);

  await visit(page, `/accounts/${current}`);

  const figures = page.locator('[data-slot="account-figure"]');

  await expect(figures.filter({ hasText: "In, December so far" })).toContainText("+€2,911.00");
  await expect(figures.filter({ hasText: "Out, December so far" })).toContainText("−€735.09");

  // A savings account has none: a figure always at zero is noise.
  await visit(page, `/accounts/${livret}`);
  await expect(headlineLabel(page)).toHaveText("Balance");
  await expect(page.getByText(/^(In|Out), December so far$/u)).toHaveCount(0);
});

test("3 · charts step, with euros and a year; a card has none", async ({ page, app, user }) => {
  const owner = await signedIn(page, app, user, "account-509-charts");
  const current = await currentOf(owner);
  const card = await cardOf(owner, current);
  const livret = await livretOf(owner);

  await visit(page, `/accounts/${current}`);

  const chart = page.locator('[data-slot="balance-chart"]');

  await expect(chart).toContainText("Balance, the last 12 months");
  await expect(chart.locator('[data-slot="money-axis"] text').first()).toContainText("€");
  // The year where it turns: the chart runs from December 2025 into 2026.
  await expect(chart.locator('[data-slot="axis-year"]')).toHaveText(["2025", "2026"]);

  // A Livret A's cap, dotted, named in the legend.
  await visit(page, `/accounts/${livret}`);
  await expect(page.locator('[data-slot="balance-chart"]')).toContainText("cap, €22,950.00");

  // A card's balance resets each month: no chart.
  await visit(page, `/accounts/${card}`);
  await expect(headlineLabel(page)).toHaveText("To be debited");
  await expect(page.locator('[data-slot="balance-chart"]')).toHaveCount(0);
});

/** A home loan of 100,000.00: three instalments of 612.40 from November 10, 2026. */
const SCHEDULE = [
  "date;instalment;interest;insurance;capital;capital left",
  "2026-11-10;612.40;200.00;12.40;400.00;99600.00",
  "2026-12-10;612.40;199.00;12.40;401.00;99199.00",
  "2027-01-10;612.40;198.00;12.40;402.00;98797.00",
].join("\n");

test("4 · the loan is its debt and its schedule", async ({ page, app, user }) => {
  const owner = await signedIn(page, app, user, "account-509-loan");

  const loan = await made(owner, {
    name: "Mortgage",
    kind: "loan",
    mode: "balance",
    openingBalanceMinor: -10_000_000,
    openedOn: "2026-10-10",
  });

  await run(setLoanSchedule(owner, loan, SCHEDULE));
  await visit(page, `/accounts/${loan}`);

  await expect(headlineLabel(page)).toHaveText("Capital owed");
  await expect(headline(page)).toContainText("€99,600.00");
  await expect(headline(page)).toContainText("€400.00 repaid");
  await expect(headline(page).getByRole("img", { name: /repaid$/u })).toBeVisible();

  const figures = page.locator('[data-slot="account-figure"]');

  await expect(figures.filter({ hasText: "Next instalment, Dec 10" })).toContainText("€612.40");
  await expect(figures.filter({ hasText: "Next instalment, Dec 10" })).toContainText(
    "€401.00 capital · €199.00 interest · €12.40 insurance",
  );
  await expect(figures.filter({ hasText: "Ends" })).toContainText("Jan 10, 2027");
  await expect(figures.filter({ hasText: "Ends" })).toContainText("2 instalments left");

  // Its curve to its end, today marked; its schedule; no balance check, no lines.
  await expect(page.locator('[data-slot="balance-chart-today"]')).toHaveCount(1);
  await expect(page.getByRole("region", { name: "Schedule", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Lines", exact: true })).toHaveCount(0);
  await expect(page.getByText("Balance check")).toHaveCount(0);
});

/** The same kind of loan, 150,000.00 borrowed, its table starting at its 38th instalment. */
const MID_LOAN_SCHEDULE = [
  "N°;date;instalment;interest;insurance;capital;capital left",
  "38;2026-11-10;720.00;376.56;42.00;301.44;132418.70",
  "39;2026-12-10;720.00;375.71;42.00;302.29;132116.41",
].join("\n");

test("4 · a loan whose table starts mid-loan repays what was borrowed less what is owed", async ({
  page,
  app,
  user,
}) => {
  const owner = await signedIn(page, app, user, "account-509-mid-loan");

  const loan = await made(owner, {
    name: "Mortgage",
    kind: "loan",
    mode: "balance",
    openingBalanceMinor: -13_272_014,
    openedOn: "2023-09-10",
    borrowedMinor: 15_000_000,
  });

  await run(setLoanSchedule(owner, loan, MID_LOAN_SCHEDULE, true));
  await visit(page, `/accounts/${loan}`);

  // Owed and repaid make what was borrowed, not the table's one row of capital (301.44).
  await expect(headlineLabel(page)).toHaveText("Capital owed");
  await expect(headline(page)).toContainText("€132,418.70");
  await expect(headline(page)).toContainText("of €150,000.00 borrowed · €17,581.30 repaid");
  await expect(headline(page).getByRole("img", { name: "11.7% repaid" })).toBeVisible();
});

test("an earlier statement that disagrees is said, though the latest agrees", async ({
  page,
  app,
  user,
}) => {
  const owner = await signedIn(page, app, user, "account-509-earlier");
  const current = await currentOf(owner);

  // November's statement said 500.00 where the lines make 60.00; December's agrees with them.
  await data.asUser(owner, async (each) => {
    const [done] = await each
      .insert(statementImport)
      .values({
        userId: owner,
        accountId: current,
        fileName: "e2e-account-509-earlier.csv",
        fileSha256: "e2e-account-509-earlier-sha256",
        format: "csv",
        status: "done",
        periodFrom: "2026-11-01",
        periodTo: "2026-12-06",
      })
      .returning({ id: statementImport.id });

    if (done === undefined) {
      throw new Error("The import was not written.");
    }

    await each.insert(accountBalance).values([
      {
        userId: owner,
        accountId: current,
        day: "2026-11-30",
        balanceMinor: 50_000,
        source: "statement" as const,
        importId: done.id,
      },
      {
        userId: owner,
        accountId: current,
        day: "2026-12-06",
        balanceMinor: 223_591,
        source: "statement" as const,
        importId: done.id,
      },
    ]);
  });

  await visit(page, `/accounts/${current}`);

  const check = page.locator('[data-slot="balance-check"]');

  await expect(check).toHaveAttribute("data-state", "agrees");
  await expect(check.locator('[data-slot="balance-check-earlier"]')).toContainText(
    "Also differs on these earlier statements:",
  );
  await expect(check.locator('[data-slot="balance-check-earlier"]')).toContainText("Nov 30");
});

test("5 · lines read as the Operations list reads them", async ({ page, app, user }) => {
  const owner = await signedIn(page, app, user, "account-509-lines");
  const current = await currentOf(owner);

  await visit(page, `/accounts/${current}`);

  const lines = page.getByRole("region", { name: "Lines", exact: true });
  const rows = lines.locator('[data-slot="account-month-line"]');

  // December's three lines, newest first, each its amount with its sign, money in in the green.
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("CB FUELSTOP 0412 RIVERTON");
  await expect(rows.nth(0)).toContainText("−€45.09");
  await expect(rows.nth(2)).toContainText("+€2,911.00");
  await expect(rows.nth(2).locator('[data-slot="amount"]')).toHaveAttribute("data-tone", "in");

  // The list leads to Operations, filtered on the account.
  await expect(lines.getByRole("link", { name: "All in Operations" })).toHaveAttribute(
    "href",
    new RegExp(`/operations\\?account=${current}`, "u"),
  );
});

test("6 · a benefit account says when its money expires, once", async ({ page, app, user }) => {
  const owner = await signedIn(page, app, user, "account-509-benefit");

  const benefit = await made(owner, {
    name: "MealCard",
    kind: "benefit",
    lines: [
      {
        bookedOn: "2026-11-01",
        amountMinor: 22_000,
        label: "MEALCARD CREDIT",
        expiresOn: "2027-02-28",
      },
      {
        bookedOn: "2026-12-01",
        amountMinor: 22_000,
        label: "MEALCARD CREDIT",
        expiresOn: "2027-02-28",
      },
      { bookedOn: "2026-12-03", amountMinor: -2234, label: "CB LITTLE BISTRO" },
    ],
  });

  await visit(page, `/accounts/${benefit}`);
  await expect(headlineLabel(page)).toHaveText("Usable");
  await expect(headline(page)).toContainText("restricted: not in your available money");

  const expires = page.locator('[data-slot="account-figure"]').filter({ hasText: "Expires" });

  await expect(expires).toContainText("€417.66 by Feb 28, 2027");
  await expect(expires).toContainText("all of what is left");

  // Its credits as dates and what is left of each, the oldest used first; no button per row.
  const credits = page.locator('[data-slot="benefit-credit"]');

  await expect(credits).toHaveCount(2);
  await expect(credits.nth(0)).toContainText("Nov 1, 2026");
  await expect(credits.nth(0)).toContainText("€197.66");
  await expect(page.locator('[data-slot="benefit-credits"]').getByRole("button")).toHaveCount(0);
});

test("7 · a tax envelope from its opening date; without one, it asks for it", async ({
  page,
  app,
  user,
}) => {
  const owner = await signedIn(page, app, user, "account-509-envelope");
  const livret = await livretOf(owner);

  await visit(page, `/accounts/${livret}`);

  const envelope = page.locator('[data-slot="account-envelope"]');

  await expect(envelope).toContainText("€18,250.00 of €22,950.00");
  await expect(envelope).toContainText("€4,700.00 left under its cap");
  await expect(envelope).toContainText("opened May 4, 2015");

  // A PEA with no opening date: no rule stated from nowhere, the date asked for.
  const pea = await made(owner, {
    name: "Northbank PEA",
    kind: "investment",
    envelope: "pea",
    openingBalanceMinor: 805_000,
  });

  await visit(page, `/accounts/${pea}`);
  await expect(page.locator('[data-slot="account-envelope"]')).toContainText(
    "Its key date counts from the day it opened.",
  );
  await expect(page.locator('[data-slot="account-envelope-key"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Set its opening date" }).click();
  await expect(page.getByRole("dialog", { name: "Edit the account" })).toBeVisible();
});

test("8 · the details fold to one row at the bottom", async ({ page, app, user }) => {
  const owner = await signedIn(page, app, user, "account-509-details");
  const current = await currentOf(owner);

  await visit(page, `/accounts/${current}`);

  const details = page.getByRole("region", { name: "Details", exact: true });
  const toggle = details.getByRole("button", { name: /^Details/u });

  // One row, its bank, currency, opening date and how it is kept; the last block of the page.
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toContainText(
    "Riverside Bank · EUR · opened Mar 3, 2019 · kept by its lines",
  );
  expect(
    await page.evaluate(() => {
      const lines = document.querySelector('section[aria-label="Lines"]');
      const folded = document.querySelector('[data-slot="account-details"]');

      return (
        lines !== null &&
        folded !== null &&
        (lines.compareDocumentPosition(folded) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      );
    }),
  ).toBe(true);
  await expect(details.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);

  await openDetails(page);
  await expect(details.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
});

test("9 · a closed account says where its money went", async ({ page, app, user }) => {
  const owner = await signedIn(page, app, user, "account-509-closed");

  const closed = await made(owner, {
    name: "Old savings",
    kind: "savings",
    openingBalanceMinor: 70_000,
    openedOn: "2021-03-02",
    closedOn: "2026-12-07",
    lines: [{ bookedOn: "2026-11-20", amountMinor: 50_000, label: "VIR DEPUIS COMPTE COURANT" }],
  });

  await visit(page, `/accounts/${closed}`);
  await expect(headlineLabel(page)).toHaveText("Closed on");
  await expect(headline(page)).toContainText(
    "out of every total since · opened Mar 2, 2021 · 1 line",
  );

  const question = page.locator('[data-slot="account-question"]');

  await expect(question).toContainText("€1,200.00 is still on it");
  await expect(question).toContainText("No transfer out of it was found.");
  // Its answer is the page's one primary action, to the account's lines in Operations.
  await expect(question.getByRole("link", { name: "Find its transfer" })).toHaveAttribute(
    "href",
    new RegExp(`/operations\\?account=${closed}`, "u"),
  );
});

test("9 · a closed account's transfer out booked after its closing day is found", async ({
  page,
  app,
  user,
}) => {
  const owner = await signedIn(page, app, user, "account-509-closed-late");
  const current = await currentOf(owner);

  // Closed on December 3, its money moved to the current account on December 4.
  const closed = await made(owner, {
    name: "Old savings",
    kind: "savings",
    openingBalanceMinor: 70_000,
    closedOn: "2026-12-03",
    lines: [{ bookedOn: "2026-11-20", amountMinor: 50_000, label: "VIR DEPUIS COMPTE COURANT" }],
  });

  await data.asUser(owner, async (each) => {
    const [out] = await each
      .insert(statementLine)
      .values({
        userId: owner,
        accountId: closed,
        source: "manual",
        bookedOn: "2026-12-04",
        amountMinor: -120_000,
        label: "CLOTURE LIVRET",
      })
      .returning({ id: statementLine.id });

    const [into] = await each
      .insert(statementLine)
      .values({
        userId: owner,
        accountId: current,
        source: "manual",
        bookedOn: "2026-12-04",
        amountMinor: 120_000,
        label: "VIR CLOTURE LIVRET",
      })
      .returning({ id: statementLine.id });

    if (out !== undefined && into !== undefined) {
      await each
        .insert(transfer)
        .values({ userId: owner, outLineId: out.id, inLineId: into.id, pairedBy: "user" });
    }
  });

  await visit(page, `/accounts/${closed}`);

  const moved = page.locator('[data-slot="account-figure"]').filter({ hasText: "Moved out" });

  await expect(moved).toContainText("−€1,200.00");
  await expect(moved).toContainText("Dec 4, to Current account");
  // Nothing is left on it: nothing to ask.
  await expect(page.locator('[data-slot="account-question"]')).toHaveCount(0);
});

test("9 · a closed account left owing says what is owed, not what is on it", async ({
  page,
  app,
  user,
}) => {
  const owner = await signedIn(page, app, user, "account-509-closed-owed");

  const closed = await made(owner, {
    name: "Old current",
    kind: "current",
    closedOn: "2026-12-03",
    lines: [{ bookedOn: "2026-11-20", amountMinor: -3000, label: "F COTISATION CARTE" }],
  });

  await visit(page, `/accounts/${closed}`);

  const question = page.locator('[data-slot="account-question"]');

  await expect(question).toContainText("€30.00 is owed on it");
  await expect(question).toContainText("No transfer paid it off.");
});

test("10 · short pages: older months folded, an investment's operations on Investments", async ({
  page,
  app,
  user,
}) => {
  const owner = await signedIn(page, app, user, "account-509-short");
  const current = await currentOf(owner);

  await visit(page, `/accounts/${current}`);

  const lines = page.getByRole("region", { name: "Lines", exact: true });
  const november = lines.getByRole("button", { name: /^November 2026/u });

  // December open; November one row saying what it holds, read when it opens.
  await expect(november).toHaveAttribute("aria-expanded", "false");
  await expect(november).toContainText("2 lines · −€940.00");
  await expect(lines.locator('[data-slot="account-month-line"]')).toHaveCount(3);
  await november.click();
  await expect(lines.locator('[data-slot="account-month-line"]')).toHaveCount(5);

  // An investment account's page: its value and positions, its chart and operations on Investments.
  const pea = await made(owner, {
    name: "Northbank PEA",
    kind: "investment",
    envelope: "pea",
    openingBalanceMinor: 805_000,
    openedOn: "2025-01-12",
  });

  await visit(page, `/accounts/${pea}`);
  await expect(page.getByRole("region", { name: "Positions", exact: true })).toBeVisible();
  await expect(page.locator('[data-slot="account-months"]')).toHaveCount(0);
  await expect(page.getByRole("link", { name: "On Investments" })).toHaveAttribute(
    "href",
    new RegExp(`/investments\\?account=${pea}`, "u"),
  );
});

test("10 · a month of more lines than a page shows them all, a page at a time", async ({
  page,
  app,
  user,
}) => {
  const owner = await signedIn(page, app, user, "account-509-busy");
  const busy = await made(owner, { name: "Busy account", kind: "current" });

  // 501 lines of December, past the 500 a fold reads at once.
  await data.asUser(owner, (each) =>
    each.insert(statementLine).values(
      Array.from({ length: 501 }, (_, index) => ({
        userId: owner,
        accountId: busy,
        source: "manual" as const,
        bookedOn: `2026-12-0${(index % 7) + 1}`,
        amountMinor: -100,
        label: `CB CORNER CAFE ${index + 1}`,
      })),
    ),
  );

  await visit(page, `/accounts/${busy}`);

  const lines = page.getByRole("region", { name: "Lines", exact: true });
  const rows = lines.locator('[data-slot="account-month-line"]');

  // Its heading counts all of them; the rows follow it once the next page is read.
  await expect(lines.getByText("501 lines · −€501.00")).toBeVisible();
  await expect(rows).toHaveCount(500);
  await lines.getByRole("button", { name: "Show older lines" }).click();
  await expect(rows).toHaveCount(501);
  await expect(lines.getByRole("button", { name: "Show older lines" })).toHaveCount(0);
});

test("an account just added says what will fill it", async ({ page, app, user }) => {
  const owner = await signedIn(page, app, user, "account-509-empty");
  const added = await made(owner, { name: "Everyday account", kind: "current" });

  await visit(page, `/accounts/${added}`);
  // The empty block's title, and the line under the account's name.
  await expect(page.getByText("No statement yet", { exact: true })).toBeVisible();
  await expect(page.getByText(/no statement yet$/u)).toBeVisible();
  await expect(page.getByRole("link", { name: "Import a statement" })).toHaveAttribute(
    "href",
    "/import",
  );
  await expect(page.getByRole("region", { name: "Lines", exact: true })).toHaveCount(0);
});

test("the details unfold in place in 250 ms, at once under reduced motion", async ({
  page,
  app,
  user,
}) => {
  const owner = await signedIn(page, app, user, "account-509-motion");
  const current = await currentOf(owner);

  /** The details' clip at each frame for 400 ms from the press: what the unfolding goes through. */
  const clipsWhileOpening = async () => {
    const seen = page.evaluate(
      () =>
        new Promise<Array<string>>((resolve) => {
          const clips: Array<string> = [];

          document.addEventListener(
            "click",
            () => {
              const start = performance.now();

              const sample = () => {
                const unfold = document.querySelector(
                  '[data-slot="account-details"] [data-slot="unfold"]',
                );

                clips.push(unfold === null ? "" : getComputedStyle(unfold).clipPath);

                if (performance.now() - start < 400) {
                  requestAnimationFrame(sample);
                } else {
                  resolve(clips);
                }
              };

              requestAnimationFrame(sample);
            },
            { once: true, capture: true },
          );
        }),
    );

    await openDetails(page);

    return seen;
  };

  await fullMotion(page);
  await visit(page, `/accounts/${current}`);

  const moving = await clipsWhileOpening();

  expect(new Set(moving).size).toBeGreaterThan(2);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await visit(page, `/accounts/${current}`);

  const still = await clipsWhileOpening();

  // Skipped: from folded straight to open, nothing between.
  expect(new Set(still.filter((clip) => clip !== "")).size).toBeLessThanOrEqual(2);
});
