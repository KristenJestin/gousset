import { account, statementLine } from "@gousset/db/schema/ledger";
import {
  plannedPayment,
  plannedPaymentAmount,
  plannedPaymentMatch,
  plannedPaymentRefusal,
  plannedPaymentSkip,
} from "@gousset/db/schema/planned";
import type { Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";

import type { TestUser } from "../src/auth";
import { onPhone, sheetAtRest } from "../src/frame";
import { addUser, expect, fixDay, fullMotion, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #531 in the browser: a planned payment is deleted from its page, active, paused or ended,
// after a confirmation that names the lines it frees; they stay, with no planned mark. The MCP
// scenarios are delete-planned-mcp.spec.ts. Each test has a user of its own, so that the lists'
// counts are its own, and its own account and payments. Every name, label and amount is invented.
// The browser reads a fixed day (`fixDay`), 20 March 2026.

const TODAY = "2026-03-20";

/** The three days the phone bill was paid, and the one of a line it never paid. */
const PAID_DAYS = ["2026-01-01", "2026-02-01", "2026-03-01"] as const;

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** A name no other test gives. */
const unique = (name: string) => `${name} ${crypto.randomUUID().slice(0, 6)}`;

/** A user of the test's own, signed in on `page` on the fixed day. */
async function signedIn(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
): Promise<string> {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);

  return data.ownerOf(person.email);
}

type Declared = {
  readonly paymentId: string;
  readonly name: string;
  readonly lineIds: ReadonlyArray<string>;
  /** A line the user unlinked from it. */
  readonly refusedLineId: string;
};

/**
 * A current account of the user's with one planned payment, monthly from 1 January, 9.99, and a
 * label to match, as the app keeps it: three lines that paid its first three occurrences, an
 * occurrence skipped, an earlier amount and a line refused. Another payment, apart, keeps the list.
 * `ended`: it is ended on 10 March.
 */
async function declared(
  owner: string,
  label: string,
  state: { readonly ended?: boolean; readonly paused?: boolean } = {},
): Promise<Declared & { readonly otherName: string }> {
  const name = unique(`Phone - ${label}`);
  const otherName = unique("Rent - Glycine Homes");
  const tag = label.toUpperCase();

  return data.asUser(owner, async (transaction) => {
    const [current] = await transaction
      .insert(account)
      .values({ userId: owner, name: unique("Everyday account"), kind: "current", currency: "EUR" })
      .returning({ id: account.id });

    if (current === undefined) {
      throw new Error("The account was not made.");
    }

    const [made] = await transaction
      .insert(plannedPayment)
      .values({
        userId: owner,
        name,
        accountId: current.id,
        kind: "expense",
        amountMinor: 999,
        labelPattern: tag,
        rhythm: "monthly",
        startsOn: "2026-01-01",
        endedOn: state.ended === true ? "2026-03-10" : null,
        pausedSince: state.paused === true ? "2026-03-15" : null,
      })
      .returning({ id: plannedPayment.id });

    await transaction.insert(plannedPayment).values({
      userId: owner,
      name: otherName,
      accountId: current.id,
      kind: "expense",
      amountMinor: 69_000,
      rhythm: "monthly",
      startsOn: "2026-01-05",
    });

    const lines = await transaction
      .insert(statementLine)
      .values(
        [...PAID_DAYS, "2026-03-02"].map((bookedOn) => ({
          userId: owner,
          accountId: current.id,
          source: "manual" as const,
          bookedOn,
          amountMinor: -999,
          label: `PRLV ${tag}`,
        })),
      )
      .returning({ id: statementLine.id, bookedOn: statementLine.bookedOn });

    if (made === undefined) {
      throw new Error("The planned payment was not made.");
    }

    const paid = lines.filter((line) => PAID_DAYS.some((day) => day === line.bookedOn));
    const [refused] = lines.filter((line) => !PAID_DAYS.some((day) => day === line.bookedOn));

    if (paid.length !== 3 || refused === undefined) {
      throw new Error("The lines were not made.");
    }

    await transaction.insert(plannedPaymentMatch).values(
      paid.map((line) => ({
        userId: owner,
        plannedPaymentId: made.id,
        occursOn: line.bookedOn,
        lineId: line.id,
      })),
    );
    await transaction
      .insert(plannedPaymentSkip)
      .values({ userId: owner, plannedPaymentId: made.id, occursOn: "2026-02-15" });
    await transaction.insert(plannedPaymentAmount).values({
      userId: owner,
      plannedPaymentId: made.id,
      replacedOn: "2026-02-01",
      amountMinor: 799,
    });
    await transaction
      .insert(plannedPaymentRefusal)
      .values({ userId: owner, plannedPaymentId: made.id, lineId: refused.id });

    return {
      paymentId: made.id,
      name,
      otherName,
      lineIds: paid.map((line) => line.id),
      refusedLineId: refused.id,
    };
  });
}

/** What of a planned payment is still kept: the payment, and the rows that hung on it. */
async function kept(owner: string, paymentId: string) {
  return data.asUser(owner, async (transaction) => ({
    payments: (
      await transaction
        .select({ id: plannedPayment.id })
        .from(plannedPayment)
        .where(eq(plannedPayment.id, paymentId))
    ).length,
    matches: (
      await transaction
        .select({ id: plannedPaymentMatch.lineId })
        .from(plannedPaymentMatch)
        .where(eq(plannedPaymentMatch.plannedPaymentId, paymentId))
    ).length,
    skips: (
      await transaction
        .select({ id: plannedPaymentSkip.occursOn })
        .from(plannedPaymentSkip)
        .where(eq(plannedPaymentSkip.plannedPaymentId, paymentId))
    ).length,
    amounts: (
      await transaction
        .select({ id: plannedPaymentAmount.replacedOn })
        .from(plannedPaymentAmount)
        .where(eq(plannedPaymentAmount.plannedPaymentId, paymentId))
    ).length,
    refusals: (
      await transaction
        .select({ id: plannedPaymentRefusal.lineId })
        .from(plannedPaymentRefusal)
        .where(eq(plannedPaymentRefusal.plannedPaymentId, paymentId))
    ).length,
  }));
}

/** How many of these lines are still the user's. */
async function linesKept(owner: string, lineIds: ReadonlyArray<string>): Promise<number> {
  const rows = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: statementLine.id })
      .from(statementLine)
      .where(inArray(statementLine.id, [...lineIds])),
  );

  return rows.length;
}

/** Opens the header's menu and picks Delete. */
async function fromMenu(page: Page) {
  await page.getByRole("button", { name: "More: delete" }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
}

test("a planned payment with 3 linked lines is deleted from its page: the confirmation names the 3 lines, which stay with no planned mark", async ({
  page,
  app,
  user,
}) => {
  const owner = await signedIn(page, app, user, "perrine");
  const phone = await declared(owner, "Mobileco");

  // The lines say they pay it, before.
  await visit(page, "/operations");

  const paying = page
    .getByRole("list", { name: "Operations" })
    .getByRole("listitem")
    .filter({ hasText: "PRLV MOBILECO" });

  await expect(paying.getByRole("img", { name: /^Planned:/ })).toHaveCount(3);

  await visit(page, `/planned/${phone.paymentId}`);
  await fromMenu(page);

  const question = page.getByRole("alertdialog", { name: `Delete ${phone.name}?` });

  await expect(question).toBeVisible();
  await expect(question).toContainText("Its 3 linked lines are freed");
  await expect(question).toContainText("they stay as they are");
  await expect(question).toContainText("skips, earlier amounts and refused lines");
  await sheetAtRest(question);
  await question.getByRole("button", { name: "Delete the planned payment" }).click();
  await expect(question).toBeHidden();

  // Back on the list, where it is in no tab; the other payment stays.
  await expect(page).toHaveURL(/\/planned$/);
  await expect(page.getByRole("radio", { name: "Active (1)" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Paused (0)" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Ended (0)" })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(phone.name) })).toHaveCount(0);
  await expect(page.getByRole("link", { name: new RegExp(phone.otherName) })).toBeVisible();

  // The payment and what hung on it are gone, the lines are not.
  expect(await kept(owner, phone.paymentId)).toStrictEqual({
    payments: 0,
    matches: 0,
    skips: 0,
    amounts: 0,
    refusals: 0,
  });
  expect(await linesKept(owner, [...phone.lineIds, phone.refusedLineId])).toBe(4);

  // They are still listed, with no planned mark.
  await visit(page, "/operations");

  const freed = page
    .getByRole("list", { name: "Operations" })
    .getByRole("listitem")
    .filter({ hasText: "PRLV MOBILECO" });

  await expect(freed).toHaveCount(4);
  await expect(freed.getByRole("img", { name: /^Planned:/ })).toHaveCount(0);
});

test("an ended planned payment can be deleted too, and a paused one", async ({
  page,
  app,
  user,
}) => {
  const owner = await signedIn(page, app, user, "quitterie");
  const ended = await declared(owner, "Netco", { ended: true });

  await visit(page, `/planned/${ended.paymentId}`);
  await expect(page.getByText("Ended on Mar 10.")).toBeVisible();
  await fromMenu(page);

  const question = page.getByRole("alertdialog", { name: `Delete ${ended.name}?` });

  await expect(question).toContainText("Its 3 linked lines are freed");
  await question.getByRole("button", { name: "Delete the planned payment" }).click();
  await expect(page).toHaveURL(/\/planned$/);

  // It was the only ended one: none is left among them.
  await expect(page.getByRole("radio", { name: "Ended (0)" })).toBeVisible();
  expect((await kept(owner, ended.paymentId)).payments).toBe(0);
  expect(await linesKept(owner, ended.lineIds)).toBe(3);

  const paused = await declared(owner, "Sportco", { paused: true });

  await visit(page, `/planned/${paused.paymentId}`);
  await expect(page.getByText("Paused since Mar 15")).toBeVisible();
  await fromMenu(page);
  await page
    .getByRole("alertdialog", { name: `Delete ${paused.name}?` })
    .getByRole("button", { name: "Delete the planned payment" })
    .click();
  await expect(page).toHaveURL(/\/planned$/);
  expect((await kept(owner, paused.paymentId)).payments).toBe(0);
});

test("cancelled, the deletion keeps the payment; its question grows in 200 ms, and not under reduced motion", async ({
  page,
  app,
  user,
}) => {
  const owner = await signedIn(page, app, user, "romane");
  const phone = await declared(owner, "Cancelco");

  await fullMotion(page);
  await visit(page, `/planned/${phone.paymentId}`);
  await fromMenu(page);

  const question = page.getByRole("alertdialog", { name: `Delete ${phone.name}?` });

  // As every question of the app: it grows in 200 ms, rises in 300 ms on a phone.
  await expect(question).toHaveCSS("transition-duration", onPhone(page) ? "0.3s" : "0.2s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(question).toHaveCSS("transition-duration", "0s");
  await sheetAtRest(question);
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/planned/${phone.paymentId}$`));
  expect((await kept(owner, phone.paymentId)).payments).toBe(1);
  expect(await linesKept(owner, phone.lineIds)).toBe(3);
});

test("a payment with no linked line says so in its question", async ({ page, app, user }) => {
  const owner = await signedIn(page, app, user, "solenn");
  const phone = await declared(owner, "Emptyco");

  await data.asUser(owner, (transaction) =>
    transaction
      .delete(plannedPaymentMatch)
      .where(eq(plannedPaymentMatch.plannedPaymentId, phone.paymentId)),
  );

  await visit(page, `/planned/${phone.paymentId}`);
  await fromMenu(page);

  const question = page.getByRole("alertdialog", { name: `Delete ${phone.name}?` });

  await expect(question).toContainText("No line is linked to it");
  await question.getByRole("button", { name: "Cancel" }).click();
});
