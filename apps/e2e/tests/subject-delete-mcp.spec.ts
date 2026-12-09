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
import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { Effect } from "effect";

import type { TestUser } from "../src/auth";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #301's MCP scenarios: `subjects delete` through the official MCP client and the real OAuth
// flow. A subject with no subject within is deleted, its expenses detached with their category
// kept; `show` says first what keeps it or what goes with it, each rule named; the answer names the
// rules it deleted or took it off; one with a subject within is refused with a valid call; a token
// that reads only is refused. Thaddeus is this file's own user; each test makes its own subjects,
// named uniquely but for "Spring trip 2024", which only the first test uses. Every name, label and
// amount is invented.

const ERROR_LIMIT = 2000;

let data: ReturnType<typeof openUserData>;
let thaddeus: TestUser;
let owner = "";

test.beforeAll(async ({ app, user }) => {
  data = openUserData(app.database);
  thaddeus = await addUser(app.baseURL, user, personOfItsOwn("thaddeus"));
  owner = await data.ownerOf(thaddeus.email);
});

test.afterAll(async () => {
  await data.close();
});

/** The issue's example: a dated subject tried, then given up, with nothing attached. */
const SPRING_TRIP = { name: "Spring trip 2024", startsOn: "2024-04-01", endsOn: "2024-04-15" };

/** A name no other test gives. */
const unique = (name: string) => `${name} ${crypto.randomUUID().slice(0, 6)}`;

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

/** An MCP client of Thaddeus's, allowed what `consent` chooses. */
async function thaddeusClient(
  page: Page,
  baseURL: string | undefined,
  clientId: string,
  consent: (page: Page) => Promise<void>,
) {
  await page.context().addCookies([...thaddeus.cookies]);

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent,
    scope: "read write",
    clientId,
  });

  return client;
}

/** The text of the subjects tool's answer, and whether it is an error. */
async function callSubjects(client: Client, args: { readonly [key: string]: string | number }) {
  const result = await client.callTool({ name: "subjects", arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

/** A subject of Thaddeus's, made as the sheet makes one; its id. */
async function subjectOf(name: string, parentId: string | null = null): Promise<string> {
  const made = await Effect.runPromise(
    createSubject(owner, { name, parentId }).pipe(Effect.provide(data.layer)),
  );

  return made.id;
}

/** A top-level expense category of the defaults Thaddeus was given. */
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
 * Two expenses of Thaddeus's, each of one line, classified by him (one in Groceries, one in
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

/** Whether the subject is still Thaddeus's. */
async function stillThere(subjectId: string): Promise<boolean> {
  const rows = await data.asUser(owner, (transaction) =>
    transaction.select({ id: subject.id }).from(subject).where(eq(subject.id, subjectId)),
  );

  return rows.length > 0;
}

test('an MCP client deletes "Spring trip 2024", with no expense, and its name can be used again', async ({
  page,
  baseURL,
  mcpClientId,
}) => {
  const made = await Effect.runPromise(
    createSubject(owner, SPRING_TRIP).pipe(Effect.provide(data.layer)),
  );

  const client = await thaddeusClient(page, baseURL, mcpClientId, allowReadAndWrite);

  // The client reads delete among the actions, and what it does in its help, before any call.
  const { tools } = await client.listTools();
  const schema = JSON.stringify(tools.find((tool) => tool.name === "subjects")?.inputSchema);

  expect(schema).toContain('"delete"');

  // What it does moved to its help (#388).
  const help = await callSubjects(client, { action: "help", about: "delete" });

  expect(help.isError, help.text).toBe(false);
  expect(help.text).toContain("delete (a write): deletes a subject for good");

  // Asked first, show says it may go, with the call that deletes it.
  const shown = await callSubjects(client, { action: "show", subject: "Spring trip 2024" });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain('subjects {"action":"delete","subject":"Spring trip 2024"}');
  expect(shown.text).toContain("No expense is attached to it.");

  const deleted = await callSubjects(client, { action: "delete", subject: "Spring trip 2024" });

  expect(deleted.isError, deleted.text).toBe(false);
  expect(deleted.text).toContain("Deleted the subject Spring trip 2024 for good");
  expect(await stillThere(made.id)).toBe(false);

  const listed = await callSubjects(client, { action: "list" });

  expect(listed.isError, listed.text).toBe(false);
  expect(listed.text).not.toContain("Spring trip 2024");

  // Its name is free: a new subject takes it.
  const again = await callSubjects(client, { action: "create", name: "Spring trip 2024" });

  expect(again.isError, again.text).toBe(false);
});

test("an MCP client deletes a subject with two expenses, which keep their category", async ({
  page,
  baseURL,
  mcpClientId,
}) => {
  const name = unique("Coast weekend");
  const subjectId = await subjectOf(name);
  const expenses = await twoExpensesOn(subjectId);
  const before = await classified(expenses);
  const client = await thaddeusClient(page, baseURL, mcpClientId, allowReadAndWrite);
  const shown = await callSubjects(client, { action: "show", subject: name });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain("Its 2 expenses lose it and keep their category.");
  expect(shown.text).toContain("Archive it instead to keep its expenses and rules");

  const deleted = await callSubjects(client, { action: "delete", subject: name });

  expect(deleted.isError, deleted.text).toBe(false);
  expect(deleted.text).toContain(`Deleted the subject ${name} for good`);
  expect(deleted.text).toContain("Its 2 expenses lost it and keep their category.");
  expect(await stillThere(subjectId)).toBe(false);
  expect(await classified(expenses)).toEqual(before);
});

test("show and the deletion name the rule deleted with the subject and the rule that only loses it", async ({
  page,
  baseURL,
  mcpClientId,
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

  const client = await thaddeusClient(page, baseURL, mcpClientId, allowReadAndWrite);
  const shown = await callSubjects(client, { action: "show", subject: name });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain("Its deletion would delete 1 rule that attaches only it:");
  expect(shown.text).toContain(`If merchant is ${merchantName}`);
  expect(shown.text).toContain(`Id: ${rules.only}`);
  expect(shown.text).toContain("and take it off 1 rule, which keeps the rest:");
  expect(shown.text).toContain('If label contains "MOORING FEE"');
  expect(shown.text).toContain(`Id: ${rules.kept}`);

  const deleted = await callSubjects(client, { action: "delete", subject: name });

  expect(deleted.isError, deleted.text).toBe(false);
  expect(deleted.text).toContain("Deleted 1 rule that attached only it:");
  expect(deleted.text).toContain(`Id: ${rules.only}`);
  expect(deleted.text).toContain("Took it off 1 rule, which keeps the rest:");
  expect(deleted.text).toContain(`Id: ${rules.kept}`);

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

test("an MCP client is refused the deletion of a subject with a subject within, with a valid call", async ({
  page,
  baseURL,
  mcpClientId,
}) => {
  const name = unique("Allotment");
  const within = unique("Greenhouse");
  const subjectId = await subjectOf(name);

  await subjectOf(within, subjectId);

  const client = await thaddeusClient(page, baseURL, mcpClientId, allowReadAndWrite);
  const shown = await callSubjects(client, { action: "show", subject: name });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain(`Deleting it is refused: ${within} is within it`);

  const refused = await callSubjects(client, { action: "delete", subject: name });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain(`${name} cannot be deleted: ${within} is within it.`);
  expect(refused.text).toContain(
    `A valid call: subjects {"action":"edit","subject":"${name} > ${within}","parent":null}`,
  );
  expect(refused.text.length).toBeLessThan(ERROR_LIMIT);
  expect(await stillThere(subjectId)).toBe(true);
});

test("a token that reads only is refused a subject's deletion, and told how to allow writes", async ({
  page,
  baseURL,
  mcpClientId,
}) => {
  const name = unique("Read-only rowing");
  const subjectId = await subjectOf(name);
  const client = await thaddeusClient(page, baseURL, mcpClientId, allowReadOnly);
  const refused = await callSubjects(client, { action: "delete", subject: name });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("this connection was allowed to read only");
  expect(refused.text).toContain("choose Read and write on Gousset's consent page");
  expect(await stillThere(subjectId)).toBe(true);
});
