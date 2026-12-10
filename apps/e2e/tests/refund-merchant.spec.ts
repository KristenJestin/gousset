import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import {
  DatabaseCategoryStore,
  Today,
  applyRuleToPast,
  createRule,
  expensesLayer,
  linkLine,
  unlinkLine,
} from "@gousset/core";
import type { CategoryStore, Expenses } from "@gousset/core";
import { category, entry, entryPart, merchant, statementLine } from "@gousset/db/schema/ledger";
import type { UserData } from "@gousset/db/user-data";
import { exampleStatement } from "@gousset/fixture";
import type { StatementLine } from "@gousset/fixture";
import { and, eq, ne } from "drizzle-orm";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #560, "How to verify": a works council pays back part of a gym's direct debit. A rule
// names its transfers' merchant, Perksclub, which the transfer's label never names; one of its two
// lines is linked as a refund of the gym's debit. Both lines still read as Perksclub's, the gym's
// expense as the gym's; Perksclub's lines count both; unlinked, the refund is Perksclub's income
// again, in the rule's category; `lines` `show` names Perksclub over MCP. Each test has a user of
// its own. Motion: none, the rows are drawn as the others. Every name, label and amount is
// invented.

const TODAY = "2026-11-15";

const GYM_LABEL = "PRLV SEPA IRONFORGE GYM";
const GYM_NAME = "Ironforge Gym";
const PERKS_LABEL = "VIR PERKSCLUB";
const PERKS_NAME = "Perksclub";

/** The gym's debit, Perksclub's own income, and Perksclub's refund of part of the debit. */
const LINES: ReadonlyArray<StatementLine> = [
  { bookedOn: "2026-11-02", amountMinor: -2999, label: GYM_LABEL, reference: "GY0211" },
  { bookedOn: "2026-11-05", amountMinor: 1800, label: PERKS_LABEL, reference: "PK0511" },
  { bookedOn: "2026-11-06", amountMinor: 2499, label: PERKS_LABEL, reference: "PK0611" },
];

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

type Services = UserData | Expenses | CategoryStore;

const run = <A, E>(effect: Effect.Effect<A, E, Services>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(expensesLayer, DatabaseCategoryStore).pipe(Layer.provideMerge(data.layer)),
      ),
      Effect.provideService(Today, { day: Effect.succeed(TODAY) }),
    ),
  );

/** The ids a works council's user is set up with. */
type Perks = {
  readonly owner: string;
  readonly perksclub: string;
  readonly reimbursements: string;
  readonly gymLine: string;
  readonly wholeLine: string;
  readonly linkedLine: string;
};

/** The line of the user's of this amount. */
async function lineOf(owner: string, amountMinor: number): Promise<string> {
  const [found] = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: statementLine.id })
      .from(statementLine)
      .where(eq(statementLine.amountMinor, amountMinor)),
  );

  if (found === undefined) {
    throw new Error(`No line of ${amountMinor}.`);
  }

  return found.id;
}

/**
 * A user of the test's own, signed in on the fixed day: the gym's debit and Perksclub's two lines
 * imported, the gym's merchant named, a rule giving Perksclub's lines their merchant and category
 * applied to them, and the 24.99 linked as a refund of the gym's debit.
 */
async function perksUser(
  page: Page,
  app: { baseURL: string },
  admin: TestUser,
  local: string,
): Promise<Perks> {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, "Everyday");

  const imported = await imports.importFile(
    owner,
    accountId,
    statementFile(
      "ofx",
      { ...exampleStatement, from: "2026-11-01", to: "2026-11-14", lines: [...LINES] },
      "everyday-2026-11.ofx",
    ),
  );

  expect(imported.status).toBe("done");

  const { perksclub, reimbursements } = await data.asUser(owner, async (transaction) => {
    // The one merchant the import recognised is the gym's: a transfer's free text names no one.
    await transaction.update(merchant).set({ name: GYM_NAME }).where(eq(merchant.userId, owner));

    const [made] = await transaction
      .insert(merchant)
      .values({ userId: owner, name: PERKS_NAME, madeByHand: true })
      .returning({ id: merchant.id });

    const [refunds] = await transaction
      .select({ id: category.id })
      .from(category)
      .where(and(eq(category.name, "Reimbursements"), eq(category.kind, "income")));

    return { perksclub: made?.id ?? "", reimbursements: refunds?.id ?? "" };
  });

  const made = await run(
    createRule(owner, {
      conditions: {
        kind: "group",
        combinator: "and",
        children: [
          { kind: "rule", field: "label", operator: "contains", value: "PERKSCLUB" },
          { kind: "rule", field: "direction", operator: "eq", value: "in" },
        ],
      },
      merchantId: perksclub,
      categoryId: reimbursements,
      subjectId: null,
      createdFrom: "user",
    }),
  );

  expect(await run(applyRuleToPast(owner, made.id, false))).toEqual({ changed: 2, byHand: 0 });

  const gymLine = await lineOf(owner, -2999);
  const wholeLine = await lineOf(owner, 1800);
  const linkedLine = await lineOf(owner, 2499);
  const linked = await run(linkLine(owner, linkedLine, gymLine));

  expect(linked.role).toBe("refund");

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);

  return { owner, perksclub, reimbursements, gymLine, wholeLine, linkedLine };
}

const operations = (page: Page) => page.getByRole("list", { name: "Operations" });

/** The rows (list items) whose button is named like `name` (#415): the texts are in the row. */
const rowsNamed = (page: Page, name: RegExp) =>
  operations(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name }) });

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

async function callTool(
  client: Client,
  name: string,
  args: { readonly [key: string]: string },
): Promise<string> {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return first?.type === "text" ? first.text : "";
}

test("both Perksclub lines show Perksclub in the lines list, the linked one with the bank label beneath", async ({
  page,
  app,
  user,
}) => {
  await perksUser(page, app, user, "perks.list");
  await visit(page, "/operations");

  const rows = rowsNamed(page, new RegExp(PERKS_NAME));

  await expect(rows).toHaveCount(2);

  for (const row of await rows.all()) {
    await expect(row.getByText(PERKS_NAME, { exact: true })).toBeVisible();
    await expect(row.locator('[data-slot="operation-bank-label"]')).toHaveText(PERKS_LABEL);
  }

  // The linked one's detail is titled by Perksclub too, the bank's label under the title.
  await rowsNamed(page, /24[.,]99/)
    .getByRole("button")
    .click();

  const detail = page.getByRole("dialog", { name: PERKS_NAME });

  await expect(detail).toBeVisible();
  await expect(detail.locator('[data-slot="line-bank-label"]')).toHaveText(PERKS_LABEL);
});

test("the gym's expense still reads as the gym's", async ({ page, app, user }) => {
  const perks = await perksUser(page, app, user, "perks.gym");

  // The expense the refund joined keeps its own merchant: none set, its label's.
  const [gym] = await data.asUser(perks.owner, (transaction) =>
    transaction
      .select({ merchantId: entry.merchantId, role: entryPart.role })
      .from(entryPart)
      .innerJoin(entry, eq(entry.id, entryPart.entryId))
      .where(eq(entryPart.lineId, perks.gymLine)),
  );

  expect(gym).toEqual({ merchantId: null, role: "payment" });

  await visit(page, "/operations");

  const row = rowsNamed(page, new RegExp(GYM_NAME));

  await expect(row).toHaveCount(1);
  await expect(row.getByText(GYM_NAME, { exact: true })).toBeVisible();
  await expect(row.locator('[data-slot="operation-bank-label"]')).toHaveText(GYM_LABEL);
  await expect(row.getByText(PERKS_NAME, { exact: true })).toHaveCount(0);
});

test("Perksclub's page counts both lines, and merchants show for Perksclub too", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  const perks = await perksUser(page, app, user, "perks.page");

  await visit(page, `/settings/merchants/${perks.perksclub}`);
  await page.getByRole("link", { name: "Show its lines" }).click();

  // The operations page, filtered by Perksclub: both of its lines, and the gym's debit not.
  await expect(rowsNamed(page, new RegExp(PERKS_NAME))).toHaveCount(2);
  await expect(rowsNamed(page, new RegExp(GYM_NAME))).toHaveCount(0);

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const shown = await callTool(client, "merchants", { action: "show", merchant: PERKS_NAME });

  expect(shown).toContain("2 line(s) in all are its own.");

  const found = await callTool(client, "lines", { action: "search", merchant: PERKS_NAME });

  expect(found).toContain(`line: ${perks.wholeLine}`);
  expect(found).toContain(`line: ${perks.linkedLine}`);
  expect(found).not.toContain(`line: ${perks.gymLine}`);
});

test("a gym's expense with a merchant of its own counts its debit alone, and Perksclub both", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  const perks = await perksUser(page, app, user, "perks.counts");

  // The gym's expense is named by a rule or by hand: the merchant the import recognised.
  const gym = await data.asUser(perks.owner, async (transaction) => {
    const [named] = await transaction
      .select({ id: merchant.id })
      .from(merchant)
      .where(and(eq(merchant.userId, perks.owner), eq(merchant.name, GYM_NAME)));

    const [gymEntry] = await transaction
      .select({ id: entry.id })
      .from(entryPart)
      .innerJoin(entry, eq(entry.id, entryPart.entryId))
      .where(eq(entryPart.lineId, perks.gymLine));

    if (named === undefined || gymEntry === undefined) {
      throw new Error("No gym merchant or entry.");
    }

    await transaction.update(entry).set({ merchantId: named.id }).where(eq(entry.id, gymEntry.id));

    return named.id;
  });

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  // The refund counts for Perksclub alone: the count agrees with the list of its lines.
  const shown = await callTool(client, "merchants", { action: "show", merchant: GYM_NAME });

  expect(shown).toContain("1 line(s) in all are its own.");

  await visit(page, `/settings/merchants/${gym}`);
  await page.getByRole("link", { name: "Show its lines" }).click();

  await expect(rowsNamed(page, new RegExp(GYM_NAME))).toHaveCount(1);
  await expect(rowsNamed(page, new RegExp(PERKS_NAME))).toHaveCount(0);

  const perksShown = await callTool(client, "merchants", { action: "show", merchant: PERKS_NAME });

  expect(perksShown).toContain("2 line(s) in all are its own.");
});

test("unlinking the refund makes it Perksclub's income again, in the rule's category", async ({
  page,
  app,
  user,
}) => {
  const perks = await perksUser(page, app, user, "perks.unlink");

  await run(unlinkLine(perks.owner, perks.linkedLine));

  const own = await data.asUser(perks.owner, (transaction) =>
    transaction
      .select({
        kind: entry.kind,
        merchantId: entry.merchantId,
        categoryId: entry.categoryId,
        lines: entryPart.lineId,
      })
      .from(entryPart)
      .innerJoin(entry, eq(entry.id, entryPart.entryId))
      .where(eq(entryPart.lineId, perks.linkedLine)),
  );

  expect(own).toEqual([
    {
      kind: "income",
      merchantId: perks.perksclub,
      categoryId: perks.reimbursements,
      lines: perks.linkedLine,
    },
  ]);

  // Its own again: the gym's expense has its debit alone.
  const gymParts = await data.asUser(perks.owner, (transaction) =>
    transaction
      .select({ lineId: entryPart.lineId })
      .from(entryPart)
      .innerJoin(entry, eq(entry.id, entryPart.entryId))
      .where(and(ne(entryPart.lineId, perks.linkedLine), eq(entry.kind, "expense"))),
  );

  expect(gymParts).toEqual([{ lineId: perks.gymLine }]);

  await visit(page, "/operations");
  await expect(rowsNamed(page, new RegExp(PERKS_NAME))).toHaveCount(2);
});

test("over MCP, lines show on the linked line writes Merchant: Perksclub", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  const perks = await perksUser(page, app, user, "perks.mcp");

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const shown = await callTool(client, "lines", { action: "show", line: perks.linkedLine });

  expect(shown).toContain(`Merchant: ${PERKS_NAME}.`);
  expect(shown).toContain("This line is one of its refunds.");

  // The gym's debit names the gym, not Perksclub.
  const gym = await callTool(client, "lines", { action: "show", line: perks.gymLine });

  expect(gym).not.toContain(`Merchant: ${PERKS_NAME}`);
});
