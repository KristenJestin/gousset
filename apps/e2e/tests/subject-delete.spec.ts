import { createSubject } from "@gousset/core";
import {
  account,
  category,
  entry,
  entryPart,
  entrySubject,
  merchant,
  rule,
  statementLine,
  subject,
} from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import type { Page } from "@playwright/test";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { Effect } from "effect";

import type { TestUser } from "../src/auth";
import { onPhone, sheetAtRest } from "../src/frame";
import { addUser, expect, fixDay, fullMotion, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #301 in the browser: a subject with no subject within is deleted from its page; with no
// expense and no rule, in one click; otherwise after a confirmation that says how many expenses it
// detaches (they keep their category), names each rule it deletes or takes it off, and that
// archiving keeps them. One with a subject within is refused, naming it. The MCP scenarios are
// subject-delete-mcp.spec.ts. Rosalind is this file's own user; `fullyParallel` runs the tests in
// any order, so each one makes its own subjects, named uniquely but for "Spring trip 2024", which
// only the first test uses. Every name, label and amount is invented.

const TODAY = "2026-11-15";

let data: ReturnType<typeof openUserData>;
let rosalind: TestUser;
let owner = "";

test.beforeAll(async ({ app, user }) => {
  data = openUserData(app.database);
  rosalind = await addUser(app.baseURL, user, personOfItsOwn("rosalind"));
  owner = await data.ownerOf(rosalind.email);
});

test.afterAll(async () => {
  await data.close();
});

/** The issue's example: a dated subject tried, then given up, with nothing attached. */
const SPRING_TRIP = { name: "Spring trip 2024", startsOn: "2024-04-01", endsOn: "2024-04-15" };

/** A name no other test gives. */
const unique = (name: string) => `${name} ${crypto.randomUUID().slice(0, 6)}`;

/** TEMPORARY (#301): what each page did and said, to tell why one stays on a deleted subject. */
const seen = new WeakMap<Page, Array<string>>();

function watch(page: Page): void {
  const events: Array<string> = [];

  seen.set(page, events);

  page.on("pageerror", (error) => {
    events.push(`page error: ${error.message}`);
  });

  page.on("console", (message) => {
    events.push(`console ${message.type()}: ${message.text().slice(0, 300)}`);
  });

  page.on("framenavigated", (frame) => {
    events.push(`at: ${frame.url()}`);
  });

  page.on("response", (response) => {
    if (response.url().includes("_serverFn")) {
      events.push(`server fn: ${String(response.status())} ${response.url().slice(-80)}`);
    }
  });
}

/** The page, signed in as Rosalind, on the fixed day, once its buttons work (#97). */
async function asRosalind(page: Page, path: string) {
  watch(page);
  await page.context().addCookies([...rosalind.cookies]);
  await fixDay(page, TODAY);
  await visit(page, path);
  await expect(page.locator("button[data-hydrated]").first()).toBeAttached();
}

/** A subject of Rosalind's, made as the sheet makes one; its id. */
async function subjectOf(name: string, parentId: string | null = null): Promise<string> {
  const made = await Effect.runPromise(
    createSubject(owner, { name, parentId }).pipe(Effect.provide(data.layer)),
  );

  return made.id;
}

/** A top-level expense category of the defaults Rosalind was given. */
async function expenseCategory(transaction: UserTransaction, name: string): Promise<string> {
  const [found] = await transaction
    .select({ id: category.id })
    .from(category)
    .where(and(eq(category.kind, "expense"), eq(category.name, name), isNull(category.parentId)));

  if (found === undefined) {
    throw new Error(`No expense category named ${name}.`);
  }

  return found.id;
}

/**
 * Two expenses of Rosalind's, each of one line, classified by her (one in Groceries, one in
 * Other), attached to the subject; their ids.
 */
function twoExpensesOn(subjectId: string): Promise<ReadonlyArray<string>> {
  return data.asUser(owner, async (transaction) => {
    const [everyday] = await transaction
      .insert(account)
      .values({ userId: owner, name: unique("Everyday"), kind: "current", currency: "EUR" })
      .returning({ id: account.id });

    if (everyday === undefined) {
      throw new Error("The account was not made.");
    }

    const expense = async (categoryId: string, minor: number, label: string) => {
      const [line] = await transaction
        .insert(statementLine)
        .values({
          userId: owner,
          accountId: everyday.id,
          source: "manual",
          bookedOn: "2026-10-12",
          amountMinor: -minor,
          label,
        })
        .returning({ id: statementLine.id });

      const [made] = await transaction
        .insert(entry)
        .values({
          userId: owner,
          kind: "expense",
          happenedOn: "2026-10-12",
          categoryId,
          classifiedBy: "user",
        })
        .returning({ id: entry.id });

      if (line === undefined || made === undefined) {
        throw new Error("The expense was not made.");
      }

      await transaction.insert(entryPart).values({
        userId: owner,
        entryId: made.id,
        lineId: line.id,
        role: "payment",
        amountMinor: minor,
      });

      await transaction.insert(entrySubject).values({
        userId: owner,
        entryId: made.id,
        subjectId,
      });

      return made.id;
    };

    const groceries = await expenseCategory(transaction, "Groceries");
    const other = await expenseCategory(transaction, "Other");

    return [
      await expense(groceries, 4200, "CAMPSITE STORE"),
      await expense(other, 6800, "FERRY CROSSING"),
    ];
  });
}

/** Each expense's category and who classified it, by its id. */
function classified(entryIds: ReadonlyArray<string>) {
  return data.asUser(owner, (transaction) =>
    transaction
      .select({ id: entry.id, categoryId: entry.categoryId, classifiedBy: entry.classifiedBy })
      .from(entry)
      .where(inArray(entry.id, [...entryIds]))
      .orderBy(entry.id),
  );
}

/** Whether the subject is still Rosalind's. */
async function stillThere(subjectId: string): Promise<boolean> {
  const rows = await data.asUser(owner, (transaction) =>
    transaction.select({ id: subject.id }).from(subject).where(eq(subject.id, subjectId)),
  );

  return rows.length > 0;
}

const tree = (page: Page) => page.getByRole("navigation", { name: "Your subjects" });

const deleteButton = (page: Page) => page.getByRole("button", { name: "Delete", exact: true });

/** Whether the page leaves an address within 5 s. */
async function leaves(page: Page, gone: RegExp): Promise<boolean> {
  try {
    await page.waitForURL((url) => !gone.test(url.href), { timeout: 5000 });

    return true;
  } catch {
    return false;
  }
}

/** Deleted, and gone from its page: the screen opens on another subject, or says there is none. */
async function leftPageOf(page: Page, subjectId: string): Promise<void> {
  await expect.poll(() => stillThere(subjectId)).toBe(false);

  const left = await leaves(page, new RegExp(`/subjects/${subjectId}`));
  const alerts = await page.getByRole("alert").allInnerTexts();
  const events = (seen.get(page) ?? []).join("\n");

  expect(left, `Alerts: ${alerts.join(" | ")}\nEvents:\n${events}`).toBe(true);
  // The screen is loaded anew: its buttons work once hydrated (#97).
  await expect(page.locator("button[data-hydrated]").first()).toBeAttached();
}

test('"Spring trip 2024", with no expense, is deleted in one click and its name can be used again', async ({
  page,
}) => {
  const made = await Effect.runPromise(
    createSubject(owner, SPRING_TRIP).pipe(Effect.provide(data.layer)),
  );

  await asRosalind(page, `/subjects/${made.id}`);
  await deleteButton(page).click();

  // Nothing goes with it: no question, the subjects screen, where it is listed nowhere.
  await leftPageOf(page, made.id);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(tree(page).getByText("Spring trip 2024", { exact: true })).toHaveCount(0);
  expect(await stillThere(made.id)).toBe(false);

  // Its name is free: the sheet makes a new subject of it.
  await page.getByRole("button", { name: "New", exact: true }).first().click();

  const sheet = page.getByRole("dialog", { name: "New subject" });

  await sheetAtRest(sheet);
  await sheet.getByRole("textbox", { name: "Name" }).fill("Spring trip 2024");
  await sheet.getByRole("button", { name: "Create the subject" }).click();
  await expect(sheet).toBeHidden();
  await expect(tree(page).getByText("Spring trip 2024", { exact: true })).toBeVisible();

  const named = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: subject.id })
      .from(subject)
      .where(eq(subject.name, "Spring trip 2024")),
  );

  expect(named).toHaveLength(1);
});

test("a subject with two expenses is deleted after the confirmation names them, and both expenses keep their category", async ({
  page,
}) => {
  const name = unique("Coast weekend");
  const subjectId = await subjectOf(name);
  const expenses = await twoExpensesOn(subjectId);
  const before = await classified(expenses);

  await asRosalind(page, `/subjects/${subjectId}`);
  await deleteButton(page).click();

  // The question says how many expenses it detaches, that they keep their category, and that
  // archiving would keep them.
  const question = page.getByRole("alertdialog", { name: `Delete ${name}?` });

  await expect(question).toBeVisible();
  await expect(question).toContainText("deleted for good");
  await expect(question).toContainText("Its 2 expenses lose it and keep their category.");
  await expect(question).toContainText("Archive it instead to keep its expenses and rules.");
  await sheetAtRest(question);
  await question.getByRole("button", { name: "Delete the subject" }).click();
  await expect(question).toBeHidden();

  await leftPageOf(page, subjectId);
  await expect(tree(page).getByText(name, { exact: true })).toHaveCount(0);
  expect(await stillThere(subjectId)).toBe(false);

  // Both expenses are there, as they were classified, attached to nothing.
  expect(await classified(expenses)).toEqual(before);

  const attached = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: entrySubject.entryId })
      .from(entrySubject)
      .where(inArray(entrySubject.entryId, [...expenses])),
  );

  expect(attached).toEqual([]);
});

test("the confirmation names the rule deleted with the subject and the rule that only loses it", async ({
  page,
}) => {
  const name = unique("Harbour moorings");
  const merchantName = unique("Quayside Fuel");
  const subjectId = await subjectOf(name);

  const rules = await data.asUser(owner, async (transaction) => {
    const groceries = await expenseCategory(transaction, "Groceries");

    const [station] = await transaction
      .insert(merchant)
      .values({ userId: owner, name: merchantName })
      .returning({ id: merchant.id });

    if (station === undefined) {
      throw new Error("The merchant was not made.");
    }

    // "Merchant is" it, attaching the subject and nothing else: gone with it.
    const [only] = await transaction
      .insert(rule)
      .values({
        userId: owner,
        createdFrom: "user",
        attachSubjectId: subjectId,
        conditions: {
          kind: "group",
          combinator: "and",
          children: [{ kind: "rule", field: "merchant", operator: "eq", value: station.id }],
        },
      })
      .returning({ id: rule.id });

    // A category and the subject: it keeps its category.
    const [kept] = await transaction
      .insert(rule)
      .values({
        userId: owner,
        createdFrom: "user",
        attachSubjectId: subjectId,
        setCategoryId: groceries,
        conditions: {
          kind: "group",
          combinator: "and",
          children: [{ kind: "rule", field: "label", operator: "contains", value: "MOORING FEE" }],
        },
      })
      .returning({ id: rule.id });

    if (only === undefined || kept === undefined) {
      throw new Error("The rules were not made.");
    }

    return { only: only.id, kept: kept.id, groceries };
  });

  await asRosalind(page, `/subjects/${subjectId}`);
  await deleteButton(page).click();

  // No expense, but rules: the question names each one, and what becomes of it.
  const question = page.getByRole("alertdialog", { name: `Delete ${name}?` });

  await expect(question).toBeVisible();
  await expect(question).toContainText(merchantName);
  await expect(question).toContainText("is deleted: it attaches only this subject.");
  await expect(question).toContainText("MOORING FEE");
  await expect(question).toContainText("no longer attaches it, and still sets Groceries.");
  await expect(question).toContainText("Archive it instead to keep its expenses and rules.");
  await sheetAtRest(question);
  await question.getByRole("button", { name: "Delete the subject" }).click();
  await leftPageOf(page, subjectId);

  const left = await data.asUser(owner, (transaction) =>
    transaction
      .select({
        id: rule.id,
        attachSubjectId: rule.attachSubjectId,
        setCategoryId: rule.setCategoryId,
      })
      .from(rule)
      .where(inArray(rule.id, [rules.only, rules.kept])),
  );

  expect(left).toEqual([{ id: rules.kept, attachSubjectId: null, setCategoryId: rules.groceries }]);
});

test("a subject with a subject within is refused, naming it", async ({ page }) => {
  const name = unique("Allotment");
  const within = unique("Greenhouse");
  const subjectId = await subjectOf(name);

  await subjectOf(within, subjectId);
  await asRosalind(page, `/subjects/${subjectId}`);
  await deleteButton(page).click();

  // No question: the page says what keeps it, and how to go on.
  const refusal = page.getByRole("alert").filter({ hasText: "cannot be deleted" });

  await expect(refusal).toContainText(name);
  await expect(refusal).toContainText(within);
  await expect(refusal).toContainText("Delete or move it first");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect(await stillThere(subjectId)).toBe(true);
});

test("the deletion's question grows in 200 ms, and not under reduced motion; cancelled, it keeps the subject", async ({
  page,
}) => {
  const name = unique("Kept rowing club");
  const subjectId = await subjectOf(name);

  await twoExpensesOn(subjectId);
  await fullMotion(page);
  await asRosalind(page, `/subjects/${subjectId}`);
  await deleteButton(page).click();

  const question = page.getByRole("alertdialog", { name: `Delete ${name}?` });

  // As every question of the app: it grows in 200 ms, rises in 300 ms on a phone.
  await expect(question).toHaveCSS("transition-duration", onPhone(page) ? "0.3s" : "0.2s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(question).toHaveCSS("transition-duration", "0s");
  await sheetAtRest(question);
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toBeHidden();
  expect(await stillThere(subjectId)).toBe(true);
});
