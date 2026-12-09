import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { merchantKey } from "@gousset/core";
import {
  account,
  category,
  entry,
  entryPart,
  loanInstalment,
  merchant,
  merchantAlias,
  statementImport,
  statementLine,
} from "@gousset/db/schema/ledger";
import { plannedPayment, plannedPaymentMatch } from "@gousset/db/schema/planned";
import { transfer } from "@gousset/db/schema/transfers";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, eq, isNull } from "drizzle-orm";

import { onPhone } from "./frame";
import type { openUserData } from "./user-data";

/** A block of the monthly review, by its title. */
export const block = (page: Page, title: string) => page.getByRole("region", { name: title });

/**
 * The month switcher beside the review's title. The recurring payments' calendar, on the planned
 * payments' page since #508, has one of its own, named apart ("Recurring payments month").
 */
export const monthSwitcher = (page: Page) =>
  page.getByRole("group", { name: "Month", exact: true });

/**
 * The month's block (#508): titled after the month ("November so far", "October"), found by the
 * month bar it holds.
 */
export const monthBlock = (page: Page) =>
  page.getByRole("region").filter({ has: page.locator('[data-slot="month-bar"]') });

/**
 * A figure of the month, by its role (received, spent, saved, left, or the fifth, after-planned):
 * its name above its amount (#508).
 */
export const monthFigure = (
  page: Page,
  role: "received" | "spent" | "saved" | "left" | "after-planned",
) => monthBlock(page).locator(`[data-slot="month-figure"][data-role="${role}"]`);

/**
 * A secondary block's content: in its block on a wide screen; on a phone the block is one line,
 * which opens it in a sheet. `closeBlock` closes it.
 */
export async function openBlock(page: Page, title: string): Promise<Locator> {
  if (!onPhone(page)) {
    return block(page, title);
  }

  await block(page, title)
    .getByRole("button", { name: new RegExp(`^${title}`) })
    .click();

  const sheet = page.getByRole("dialog", { name: title });

  await expect(sheet).toBeVisible();

  return sheet;
}

/** Closes what `openBlock` opened: the sheet on a phone; nothing on a wide screen. */
export async function closeBlock(page: Page): Promise<void> {
  if (!onPhone(page)) {
    return;
  }

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** A top-level category of the user's, of the defaults they were given. */
async function categoryNamed(
  transaction: UserTransaction,
  kind: "expense" | "income",
  name: string,
) {
  const [found] = await transaction
    .select({ id: category.id })
    .from(category)
    .where(and(eq(category.kind, kind), eq(category.name, name), isNull(category.parentId)));

  if (found === undefined) {
    throw new Error(`No ${kind} category named ${name}.`);
  }

  return found.id;
}

/**
 * September and October 2026 of a user's, as the app writes them: each line counted with its
 * entry, the transfer's two sides with none. A salary each month; groceries at a market (€120 in
 * September, €80 in October); a game paid through an intermediary, Payflow, in Leisure, whose
 * benchmark the user set at €40 (€60); a payment still in "Other", waiting to be reviewed (€15);
 * €500 moved to savings; and $25 spent on a dollar account. The lines are written by hand; the
 * everyday account had September's statement imported, so that it expects October's, which the two
 * others, kept by hand and never imported, do not (#235). Every name and amount is invented.
 */
export function seedReviewMonths(data: ReturnType<typeof openUserData>, owner: string) {
  return data.asUser(owner, async (transaction) => {
    const [everyday, savings, dollars] = await transaction
      .insert(account)
      .values([
        { userId: owner, name: "Everyday account", kind: "current", currency: "EUR" },
        { userId: owner, name: "Rainy-day savings", kind: "savings", currency: "EUR" },
        { userId: owner, name: "Travel card", kind: "current", currency: "USD" },
      ])
      .returning({ id: account.id });

    if (everyday === undefined || savings === undefined || dollars === undefined) {
      throw new Error("The accounts were not made.");
    }

    await transaction.insert(statementImport).values({
      userId: owner,
      accountId: everyday.id,
      fileName: "everyday-september.ofx",
      fileSha256: "e2e-review-everyday-september-sha256",
      format: "ofx",
      status: "done",
      periodFrom: "2026-09-01",
      periodTo: "2026-09-30",
    });

    const groceries = await categoryNamed(transaction, "expense", "Groceries");
    const leisure = await categoryNamed(transaction, "expense", "Leisure");
    const other = await categoryNamed(transaction, "expense", "Other");
    const salary = await categoryNamed(transaction, "income", "Salary");

    await transaction
      .update(category)
      .set({ benchmarkMode: "fixed", benchmarkMinor: 4000 })
      .where(eq(category.id, leisure));

    const merchants = await transaction
      .insert(merchant)
      .values([
        { userId: owner, name: "Greenmarket" },
        { userId: owner, name: "Payflow", isIntermediary: true },
      ])
      .returning({ id: merchant.id, name: merchant.name });

    for (const each of merchants) {
      const label = each.name.toUpperCase();

      await transaction.insert(merchantAlias).values({
        userId: owner,
        merchantId: each.id,
        alias: merchantKey(label, null) ?? label,
      });
    }

    const payflow = merchants.find((each) => each.name === "Payflow")?.id ?? null;

    const line = async (
      accountId: string,
      bookedOn: string,
      amountMinor: number,
      label: string,
    ) => {
      const [made] = await transaction
        .insert(statementLine)
        .values({ userId: owner, accountId, source: "manual", bookedOn, amountMinor, label })
        .returning({ id: statementLine.id });

      if (made === undefined) {
        throw new Error("The line was not made.");
      }

      return made.id;
    };

    /** A line and its one entry; classified by the user unless said otherwise. */
    const classified = async (
      entryOf: {
        kind: "expense" | "income";
        categoryId: string;
        merchantId?: string | null;
        classifiedBy?: "default" | "user";
      },
      bookedOn: string,
      amountMinor: number,
      label: string,
      accountId = everyday.id,
    ) => {
      const lineId = await line(accountId, bookedOn, amountMinor, label);

      const [made] = await transaction
        .insert(entry)
        .values({
          userId: owner,
          kind: entryOf.kind,
          happenedOn: bookedOn,
          categoryId: entryOf.categoryId,
          merchantId: entryOf.merchantId ?? null,
          classifiedBy: entryOf.classifiedBy ?? "user",
        })
        .returning({ id: entry.id });

      if (made === undefined) {
        throw new Error("The entry was not made.");
      }

      await transaction.insert(entryPart).values({
        userId: owner,
        entryId: made.id,
        lineId,
        role: "payment",
        amountMinor: Math.abs(amountMinor),
      });
    };

    const income = { kind: "income", categoryId: salary } as const;

    // September: the month before, €120 spent.
    await classified(income, "2026-09-01", 200_000, "ACME PAYROLL");
    await classified(
      { kind: "expense", categoryId: groceries },
      "2026-09-10",
      -12_000,
      "GREENMARKET",
    );

    // October: €155 spent, €500 set aside, $25 spent on the dollar account.
    await classified(income, "2026-10-01", 200_000, "ACME PAYROLL");
    await classified(
      { kind: "expense", categoryId: groceries },
      "2026-10-12",
      -8000,
      "GREENMARKET",
    );
    await classified(
      { kind: "expense", categoryId: leisure, merchantId: payflow },
      "2026-10-14",
      -6000,
      "PAYFLOW",
    );
    await classified(
      { kind: "expense", categoryId: other, classifiedBy: "default" },
      "2026-10-18",
      -1500,
      "CARD 4417 KIOSK",
    );
    await classified(
      { kind: "expense", categoryId: groceries },
      "2026-10-20",
      -2500,
      "CORNER DELI",
      dollars.id,
    );

    await transaction.insert(transfer).values({
      userId: owner,
      outLineId: await line(everyday.id, "2026-10-05", -50_000, "TO SAVINGS"),
      inLineId: await line(savings.id, "2026-10-05", 50_000, "FROM EVERYDAY"),
      pairedBy: "user",
    });
  });
}

/**
 * A tax paid once a year to one merchant, City tax office, a little higher each year, its last
 * payment three weeks before the day the one before leads to (issue #266): €610.00 on 24 October
 * 2024, €625.00 on 27 October 2025, €640.00 on 6 October 2026. Every name and amount is invented.
 */
export function seedYearlyTax(data: ReturnType<typeof openUserData>, owner: string) {
  return data.asUser(owner, async (transaction) => {
    const [everyday] = await transaction
      .insert(account)
      .values({ userId: owner, name: "Everyday account", kind: "current", currency: "EUR" })
      .returning({ id: account.id });

    const [taxOffice] = await transaction
      .insert(merchant)
      .values({ userId: owner, name: "City tax office" })
      .returning({ id: merchant.id });

    if (everyday === undefined || taxOffice === undefined) {
      throw new Error("The account or the merchant was not made.");
    }

    const taxes = await categoryNamed(transaction, "expense", "Fees and taxes");

    const payments = [
      { bookedOn: "2024-10-24", amountMinor: 61_000 },
      { bookedOn: "2025-10-27", amountMinor: 62_500 },
      { bookedOn: "2026-10-06", amountMinor: 64_000 },
    ];

    for (const { bookedOn, amountMinor } of payments) {
      const [line] = await transaction
        .insert(statementLine)
        .values({
          userId: owner,
          accountId: everyday.id,
          source: "manual",
          bookedOn,
          amountMinor: -amountMinor,
          label: "PRLV SEPA CITY TAX OFFICE",
        })
        .returning({ id: statementLine.id });

      const [made] = await transaction
        .insert(entry)
        .values({
          userId: owner,
          kind: "expense",
          happenedOn: bookedOn,
          categoryId: taxes,
          merchantId: taxOffice.id,
          classifiedBy: "user",
        })
        .returning({ id: entry.id });

      if (line === undefined || made === undefined) {
        throw new Error("The line or its entry was not made.");
      }

      await transaction.insert(entryPart).values({
        userId: owner,
        entryId: made.id,
        lineId: line.id,
        role: "payment",
        amountMinor,
      });
    }
  });
}

/**
 * Groceries paid from one everyday account, one line and entry per `[day, amount in minor units]`,
 * as the app writes them. Every name and amount is invented.
 */
export function seedGroceries(
  data: ReturnType<typeof openUserData>,
  owner: string,
  payments: ReadonlyArray<readonly [string, number]>,
) {
  return data.asUser(owner, async (transaction) => {
    const [everyday] = await transaction
      .insert(account)
      .values({ userId: owner, name: "Everyday account", kind: "current", currency: "EUR" })
      .returning({ id: account.id });

    if (everyday === undefined) {
      throw new Error("The account was not made.");
    }

    const groceries = await categoryNamed(transaction, "expense", "Groceries");

    for (const [bookedOn, amountMinor] of payments) {
      const [line] = await transaction
        .insert(statementLine)
        .values({
          userId: owner,
          accountId: everyday.id,
          source: "manual",
          bookedOn,
          amountMinor: -amountMinor,
          label: "GREENMARKET",
        })
        .returning({ id: statementLine.id });

      const [made] = await transaction
        .insert(entry)
        .values({
          userId: owner,
          kind: "expense",
          happenedOn: bookedOn,
          categoryId: groceries,
          classifiedBy: "user",
        })
        .returning({ id: entry.id });

      if (line === undefined || made === undefined) {
        throw new Error("The line or its entry was not made.");
      }

      await transaction.insert(entryPart).values({
        userId: owner,
        entryId: made.id,
        lineId: line.id,
        role: "payment",
        amountMinor,
      });
    }
  });
}

/**
 * A December a week in, read on Monday 2026-12-07 (#508, the 1.0 Overview's situation). Six
 * accounts: the current account imported to Dec 7, a card to Dec 6, savings to Nov 30; an old
 * savings account closed on Nov 20, a meal card kept by hand and a mortgage kept by its schedule,
 * which expect no statement. December: the salary (€2,911.00) on the 2nd, the employer's €220.00
 * to the meal card on the 1st (restricted), groceries €177.00, the rent €690.00 and a line to
 * review (€45.09) spent. Still to come: the mortgage's instalment on Dec 10 (€1,023.28, of which
 * €596.86 capital), Streamly planned on Dec 15 (€9.49), the gym detected on Dec 17 (€35.00, paid
 * the 17th of the three months before, never planned). The first seven days of October and
 * November spent €100.00 and €200.00 on groceries. The lines are written by hand, as the app
 * writes them. Every name and amount is invented.
 */
export function seedDecemberWeekIn(data: ReturnType<typeof openUserData>, owner: string) {
  return data.asUser(owner, async (transaction) => {
    const made = await transaction
      .insert(account)
      .values([
        { userId: owner, name: "Current account", kind: "current", currency: "EUR" },
        { userId: owner, name: "Card", kind: "current", currency: "EUR" },
        { userId: owner, name: "Savings", kind: "savings", currency: "EUR" },
        {
          userId: owner,
          name: "Old savings",
          kind: "savings",
          currency: "EUR",
          closedOn: "2026-11-20",
        },
        { userId: owner, name: "MealCard", kind: "benefit", currency: "EUR" },
        { userId: owner, name: "Mortgage", kind: "loan", currency: "EUR" },
      ])
      .returning({ id: account.id, name: account.name });

    const idOf = (name: string) => {
      const found = made.find((each) => each.name === name);

      if (found === undefined) {
        throw new Error(`The account ${name} was not made.`);
      }

      return found.id;
    };

    const current = idOf("Current account");
    const card = idOf("Card");
    const meals = idOf("MealCard");

    for (const [name, periodTo] of [
      ["Current account", "2026-12-07"],
      ["Card", "2026-12-06"],
      ["Savings", "2026-11-30"],
      ["Old savings", "2026-11-20"],
    ] as const) {
      await transaction.insert(statementImport).values({
        userId: owner,
        accountId: idOf(name),
        fileName: `${name.toLowerCase().replaceAll(" ", "-")}.ofx`,
        fileSha256: `e2e-overview-${name.toLowerCase().replaceAll(" ", "-")}-sha256`,
        format: "ofx",
        status: "done",
        periodFrom: "2026-11-01",
        periodTo,
      });
    }

    const [gym] = await transaction
      .insert(merchant)
      .values({ userId: owner, name: "Riverside Gym" })
      .returning({ id: merchant.id });

    if (gym === undefined) {
      throw new Error("The merchant was not made.");
    }

    await transaction.insert(merchantAlias).values({
      userId: owner,
      merchantId: gym.id,
      alias: merchantKey("RIVERSIDE GYM", null) ?? "",
    });

    const categories = {
      groceries: await categoryNamed(transaction, "expense", "Groceries"),
      housing: await categoryNamed(transaction, "expense", "Housing"),
      leisure: await categoryNamed(transaction, "expense", "Leisure"),
      other: await categoryNamed(transaction, "expense", "Other"),
      salary: await categoryNamed(transaction, "income", "Salary"),
      benefits: await categoryNamed(transaction, "income", "Benefits"),
    };

    /** A line and its one entry, classified by the user unless said otherwise. */
    const classified = async (
      line: { accountId: string; bookedOn: string; amountMinor: number; label: string },
      entryOf: { categoryId: string; merchantId?: string; classifiedBy?: "default" | "user" },
    ) => {
      const [written] = await transaction
        .insert(statementLine)
        .values({ userId: owner, source: "manual", ...line })
        .returning({ id: statementLine.id });

      const [counted] = await transaction
        .insert(entry)
        .values({
          userId: owner,
          kind: line.amountMinor < 0 ? "expense" : "income",
          happenedOn: line.bookedOn,
          categoryId: entryOf.categoryId,
          merchantId: entryOf.merchantId ?? null,
          classifiedBy: entryOf.classifiedBy ?? "user",
        })
        .returning({ id: entry.id });

      if (written === undefined || counted === undefined) {
        throw new Error("The line or its entry was not made.");
      }

      await transaction.insert(entryPart).values({
        userId: owner,
        entryId: counted.id,
        lineId: written.id,
        role: "payment",
        amountMinor: Math.abs(line.amountMinor),
      });
    };

    // The gym, the 17th of each month: a subscription detected, never planned.
    for (const bookedOn of ["2026-09-17", "2026-10-17", "2026-11-17"]) {
      await classified(
        { accountId: card, bookedOn, amountMinor: -3500, label: "RIVERSIDE GYM" },
        { categoryId: categories.leisure, merchantId: gym.id },
      );
    }

    // The first seven days of October and November.
    await classified(
      { accountId: card, bookedOn: "2026-10-03", amountMinor: -10_000, label: "GREENMARKET" },
      { categoryId: categories.groceries },
    );
    await classified(
      { accountId: card, bookedOn: "2026-11-04", amountMinor: -20_000, label: "GREENMARKET" },
      { categoryId: categories.groceries },
    );

    // December, a week in.
    await classified(
      {
        accountId: meals,
        bookedOn: "2026-12-01",
        amountMinor: 22_000,
        label: "EMPLOYER MEAL CREDIT",
      },
      { categoryId: categories.benefits },
    );
    await classified(
      { accountId: current, bookedOn: "2026-12-02", amountMinor: 291_100, label: "ACME PAYROLL" },
      { categoryId: categories.salary },
    );
    await classified(
      { accountId: card, bookedOn: "2026-12-03", amountMinor: -17_700, label: "GREENMARKET" },
      { categoryId: categories.groceries },
    );
    await classified(
      {
        accountId: current,
        bookedOn: "2026-12-05",
        amountMinor: -69_000,
        label: "RENT GLYCINE HOMES",
      },
      { categoryId: categories.housing },
    );
    await classified(
      { accountId: card, bookedOn: "2026-12-06", amountMinor: -4509, label: "CB FUELSTOP 0412" },
      { categoryId: categories.other, classifiedBy: "default" },
    );

    // The mortgage's instalment on Dec 10, read from its schedule.
    await transaction.insert(loanInstalment).values({
      userId: owner,
      accountId: idOf("Mortgage"),
      dueOn: "2026-12-10",
      interestMinor: 40_000,
      insuranceMinor: 2642,
      capitalMinor: 59_686,
      capitalLeftMinor: 15_000_000,
    });

    // Streamly, planned on the 15th from December on.
    await transaction.insert(plannedPayment).values({
      userId: owner,
      name: "Streamly",
      accountId: current,
      kind: "expense",
      amountMinor: 949,
      rhythm: "monthly",
      startsOn: "2026-12-15",
    });
  });
}

/**
 * A lunch of €200.00 at a restaurant paid with the meal card on Dec 4, in Eating out >
 * Restaurants (#508, the maintainer's decision): on top of `seedDecemberWeekIn`. Invented.
 */
export function seedMealCardLunch(data: ReturnType<typeof openUserData>, owner: string) {
  return data.asUser(owner, async (transaction) => {
    const [meals] = await transaction
      .select({ id: account.id })
      .from(account)
      .where(eq(account.name, "MealCard"));

    const [restaurants] = await transaction
      .select({ id: category.id })
      .from(category)
      .where(and(eq(category.kind, "expense"), eq(category.name, "Restaurants")));

    if (meals === undefined || restaurants === undefined) {
      throw new Error("The meal card or the restaurants' category was not found.");
    }

    const [line] = await transaction
      .insert(statementLine)
      .values({
        userId: owner,
        source: "manual",
        accountId: meals.id,
        bookedOn: "2026-12-04",
        amountMinor: -20_000,
        label: "CB BISTRO VERDE",
      })
      .returning({ id: statementLine.id });

    const [lunch] = await transaction
      .insert(entry)
      .values({
        userId: owner,
        kind: "expense",
        happenedOn: "2026-12-04",
        categoryId: restaurants.id,
        classifiedBy: "user",
      })
      .returning({ id: entry.id });

    if (line === undefined || lunch === undefined) {
      throw new Error("The lunch was not made.");
    }

    await transaction.insert(entryPart).values({
      userId: owner,
      entryId: lunch.id,
      lineId: line.id,
      role: "payment",
      amountMinor: 20_000,
    });
  });
}

/**
 * A user's December 2026 with the five things the review warns of (#515), read on Dec 12 or later:
 * a phone planned on the 1st that no line paid (late); a car insurance planned at €640.00, paid
 * €652.10 on the 4th; Cloudbox, €9.99 a month from September, €11.99 on Dec 3 (a price rise);
 * Newsdaily, €4.99 on the 1st from September to November, nothing on Dec 1 (stopped); and €42.00
 * of meal credit that expires on Dec 31. Every name and amount is invented.
 */
export function seedWarnedDecember(data: ReturnType<typeof openUserData>, owner: string) {
  return data.asUser(owner, async (transaction) => {
    const [current, meals] = await transaction
      .insert(account)
      .values([
        { userId: owner, name: "Current account", kind: "current", currency: "EUR" },
        { userId: owner, name: "MealCard", kind: "benefit", currency: "EUR" },
      ])
      .returning({ id: account.id });

    const [cloudbox, newsdaily] = await transaction
      .insert(merchant)
      .values([
        { userId: owner, name: "Cloudbox" },
        { userId: owner, name: "Newsdaily" },
      ])
      .returning({ id: merchant.id });

    if (
      current === undefined ||
      meals === undefined ||
      cloudbox === undefined ||
      newsdaily === undefined
    ) {
      throw new Error("The accounts or the merchants were not made.");
    }

    const leisure = await categoryNamed(transaction, "expense", "Leisure");

    const charges = [
      { merchantId: cloudbox.id, label: "CLOUDBOX", bookedOn: "2026-09-03", minor: 999 },
      { merchantId: cloudbox.id, label: "CLOUDBOX", bookedOn: "2026-10-03", minor: 999 },
      { merchantId: cloudbox.id, label: "CLOUDBOX", bookedOn: "2026-11-03", minor: 999 },
      { merchantId: cloudbox.id, label: "CLOUDBOX", bookedOn: "2026-12-03", minor: 1199 },
      { merchantId: newsdaily.id, label: "NEWSDAILY", bookedOn: "2026-09-01", minor: 499 },
      { merchantId: newsdaily.id, label: "NEWSDAILY", bookedOn: "2026-10-01", minor: 499 },
      { merchantId: newsdaily.id, label: "NEWSDAILY", bookedOn: "2026-11-01", minor: 499 },
    ];

    for (const { merchantId, label, bookedOn, minor } of charges) {
      const [line] = await transaction
        .insert(statementLine)
        .values({
          userId: owner,
          accountId: current.id,
          source: "manual",
          bookedOn,
          amountMinor: -minor,
          label,
        })
        .returning({ id: statementLine.id });

      const [made] = await transaction
        .insert(entry)
        .values({
          userId: owner,
          kind: "expense",
          happenedOn: bookedOn,
          categoryId: leisure,
          merchantId,
          classifiedBy: "user",
        })
        .returning({ id: entry.id });

      if (line === undefined || made === undefined) {
        throw new Error("The line or its entry was not made.");
      }

      await transaction.insert(entryPart).values({
        userId: owner,
        entryId: made.id,
        lineId: line.id,
        role: "payment",
        amountMinor: minor,
      });
    }

    const [, insurance] = await transaction
      .insert(plannedPayment)
      .values([
        {
          userId: owner,
          name: "Phone - Mobileco",
          accountId: current.id,
          kind: "expense",
          amountMinor: 1499,
          rhythm: "monthly",
          startsOn: "2026-12-01",
        },
        {
          userId: owner,
          name: "Car insurance",
          accountId: current.id,
          kind: "expense",
          amountMinor: 64_000,
          rhythm: "monthly",
          startsOn: "2026-12-04",
        },
      ])
      .returning({ id: plannedPayment.id });

    const [paid] = await transaction
      .insert(statementLine)
      .values({
        userId: owner,
        accountId: current.id,
        source: "manual",
        bookedOn: "2026-12-04",
        amountMinor: -65_210,
        label: "PRLV CAR INSURANCE",
      })
      .returning({ id: statementLine.id });

    if (insurance === undefined || paid === undefined) {
      throw new Error("The planned payment or its line was not made.");
    }

    await transaction.insert(plannedPaymentMatch).values({
      userId: owner,
      plannedPaymentId: insurance.id,
      occursOn: "2026-12-04",
      lineId: paid.id,
    });

    await transaction.insert(statementLine).values({
      userId: owner,
      accountId: meals.id,
      source: "manual",
      bookedOn: "2026-11-02",
      amountMinor: 4200,
      label: "EMPLOYER MEAL CREDIT",
      expiresOn: "2026-12-31",
    });
  });
}

/**
 * Two monthly plans of one merchant that both stop in October 2026 (#234, #515): Streamly, €9.99
 * on the 5th and €4.99 on the 20th from June to September, neither paid in October. Every name and
 * amount is invented.
 */
export function seedTwoStoppedPlans(data: ReturnType<typeof openUserData>, owner: string) {
  return data.asUser(owner, async (transaction) => {
    const [everyday] = await transaction
      .insert(account)
      .values({ userId: owner, name: "Everyday account", kind: "current", currency: "EUR" })
      .returning({ id: account.id });

    const [streamly] = await transaction
      .insert(merchant)
      .values({ userId: owner, name: "Streamly" })
      .returning({ id: merchant.id });

    if (everyday === undefined || streamly === undefined) {
      throw new Error("The account or the merchant was not made.");
    }

    const leisure = await categoryNamed(transaction, "expense", "Leisure");

    const plans = [
      { day: "05", minor: 999 },
      { day: "20", minor: 499 },
    ];

    for (const month of ["06", "07", "08", "09"]) {
      for (const plan of plans) {
        const bookedOn = `2026-${month}-${plan.day}`;

        const [line] = await transaction
          .insert(statementLine)
          .values({
            userId: owner,
            accountId: everyday.id,
            source: "manual",
            bookedOn,
            amountMinor: -plan.minor,
            label: "STREAMLY",
          })
          .returning({ id: statementLine.id });

        const [made] = await transaction
          .insert(entry)
          .values({
            userId: owner,
            kind: "expense",
            happenedOn: bookedOn,
            categoryId: leisure,
            merchantId: streamly.id,
            classifiedBy: "user",
          })
          .returning({ id: entry.id });

        if (line === undefined || made === undefined) {
          throw new Error("The line or its entry was not made.");
        }

        await transaction.insert(entryPart).values({
          userId: owner,
          entryId: made.id,
          lineId: line.id,
          role: "payment",
          amountMinor: plan.minor,
        });
      }
    }
  });
}
