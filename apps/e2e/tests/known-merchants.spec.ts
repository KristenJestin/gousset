import type { Page } from "@playwright/test";
import { Merchants, merchantsLayer, rereadMerchants } from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";
import { category, entry, entryPart, merchant, statementLine } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";
import { and, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #196, "How to verify": a well-known merchant comes with a default category. An invented
// statement paying two large public chains (a supermarket, a streaming service) and an invented
// bakery: the chains' merchants get the default set's category, their entries go in it, still
// classified by default and so still to review, in the browser and through the MCP door; the
// bakery gets none. The user's own default on a listed merchant is never overwritten. And the boot
// job, once per user made before: their untouched merchants of a listed name get their category,
// and only entries still classified by default move; an entry the user classified stays. Each test
// has a user of its own. Every label and amount is invented.

const TODAY = "2026-11-15";

const CARREFOUR = ["CB CARREFOUR 2110 RIVERTON", "CB CARREFOUR 2410 RIVERTON"] as const;
const NETFLIX = "PRLV SEPA NETFLIX.COM";
const BAKERY = "CB QUILLMERE BAKERY 2210";
const LATER = "CB CARREFOUR 0311 RIVERTON";

const LINES: ReadonlyArray<Omit<StatementLine, "reference">> = [
  { bookedOn: "2026-10-21", amountMinor: -4230, label: CARREFOUR[0] },
  { bookedOn: "2026-10-24", amountMinor: -1875, label: CARREFOUR[1] },
  { bookedOn: "2026-10-05", amountMinor: -1399, label: NETFLIX },
  { bookedOn: "2026-10-22", amountMinor: -450, label: BAKERY },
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

const run = <A, E>(effect: Effect.Effect<A, E, Merchants | UserData>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(Layer.mergeAll(merchantsLayer, data.layer).pipe(Layer.provide(data.layer))),
    ),
  );

/** A user of the test's own, with the statement imported into an account of theirs. */
async function withStatement(baseURL: string, admin: TestUser, local: string) {
  const person = await addUser(baseURL, admin, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, "Everyday");

  const statement: Statement = {
    ...exampleStatement,
    lines: LINES.map((line, index) => ({ ...line, reference: `KNOWN-${index + 1}` })),
  };

  const done = await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", statement, "known-2026-10.ofx"),
  );

  expect(done.status).toBe("done");

  return { person, owner, accountId };
}

const parent = alias(category, "parent");

/** A category as "Parent > Child", or its name alone at the top. */
const pathOf = (parentName: string | null, name: string) =>
  parentName === null ? name : `${parentName} > ${name}`;

/** Each merchant of the user's, with its default category as "Parent > Child", or "none". */
async function defaultsOf(owner: string) {
  const rows = await data.asUser(owner, (transaction) =>
    transaction
      .select({ name: merchant.name, child: category.name, parent: parent.name })
      .from(merchant)
      .leftJoin(category, eq(category.id, merchant.defaultCategoryId))
      .leftJoin(parent, eq(parent.id, category.parentId)),
  );

  return rows
    .map((row) => `${row.name}: ${row.child === null ? "none" : pathOf(row.parent, row.child)}`)
    .toSorted();
}

/** The category of the entry of the user's line of this label, and who classified it. */
async function entryOf(owner: string, label: string) {
  const [row] = await data.asUser(owner, (transaction) =>
    transaction
      .select({
        child: category.name,
        parent: parent.name,
        classifiedBy: entry.classifiedBy,
      })
      .from(statementLine)
      .innerJoin(
        entryPart,
        and(eq(entryPart.lineId, statementLine.id), eq(entryPart.role, "payment")),
      )
      .innerJoin(entry, eq(entry.id, entryPart.entryId))
      .innerJoin(category, eq(category.id, entry.categoryId))
      .leftJoin(parent, eq(parent.id, category.parentId))
      .where(eq(statementLine.label, label)),
  );

  if (row === undefined) {
    throw new Error(`No entry for ${label}.`);
  }

  return `${pathOf(row.parent, row.child)}, by ${row.classifiedBy}`;
}

/** The id of the user's category of this name. */
async function categoryNamed(owner: string, name: string): Promise<string> {
  const [row] = await data.asUser(owner, (transaction) =>
    transaction.select({ id: category.id }).from(category).where(eq(category.name, name)),
  );

  if (row === undefined) {
    throw new Error(`No category ${name}.`);
  }

  return row.id;
}

/** The id of the user's merchant of this name. */
async function merchantNamed(owner: string, name: string): Promise<string> {
  const [row] = await data.asUser(owner, (transaction) =>
    transaction.select({ id: merchant.id }).from(merchant).where(eq(merchant.name, name)),
  );

  if (row === undefined) {
    throw new Error(`No merchant ${name}.`);
  }

  return row.id;
}

/** Sets, or clears, a merchant's default category as the user does. */
const setDefault = (owner: string, merchantId: string, defaultCategoryId: string | null) =>
  run(
    Effect.gen(function* () {
      const merchants = yield* Merchants;

      return yield* merchants.edit(owner, merchantId, { defaultCategoryId });
    }),
  );

/** A block of the merchant's page, by its heading. */
const block = (page: Page, title: string) =>
  page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: title }) });

/** The merchant's page, from the settings' Merchants section. */
async function openMerchant(page: Page, name: string) {
  await visit(page, "/settings");
  await page
    .getByRole("navigation", { name: "Settings" })
    .getByRole("link", { name: "Merchants" })
    .click();
  await page
    .getByRole("list", { name: "Merchants" })
    .getByRole("link", { name: new RegExp(`^${name} \\d+ labels?`) })
    .click();
  await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
}

test("an invented label of a listed merchant gets its category", async ({ page, app, user }) => {
  const { person, owner } = await withStatement(app.baseURL, user, "abe.known");

  expect(await defaultsOf(owner)).toEqual([
    "Carrefour: Groceries > Supermarket",
    "Netflix: Subscriptions > Streaming",
    "Quillmere Bakery: none",
  ]);

  // Its entries are in it, still classified by default: a guess the review still lists.
  expect(await entryOf(owner, CARREFOUR[0])).toBe("Groceries > Supermarket, by default");
  expect(await entryOf(owner, CARREFOUR[1])).toBe("Groceries > Supermarket, by default");
  expect(await entryOf(owner, NETFLIX)).toBe("Subscriptions > Streaming, by default");
  expect(await entryOf(owner, BAKERY)).toBe("Other, by default");

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
  await openMerchant(page, "Carrefour");
  await expect(block(page, "Default category").getByRole("listitem")).toContainText(
    "Groceries › Supermarket",
  );
});

test("the user's own default on it is never overwritten", async ({ app, user }) => {
  const { owner, accountId } = await withStatement(app.baseURL, user, "bea.known");
  const carrefour = await merchantNamed(owner, "Carrefour");

  await setDefault(owner, carrefour, await categoryNamed(owner, "Bakery"));

  // A later import of the chain, and a boot of a user made before, leave the user's choice.
  const again: Statement = {
    ...exampleStatement,
    lines: [{ bookedOn: "2026-11-03", amountMinor: -2210, label: LATER, reference: "LATER" }],
  };

  const done = await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", again, "known-2026-11.ofx"),
  );

  expect(done.status).toBe("done");

  await data.madeBeforeKnownMerchants(owner);
  await run(rereadMerchants(owner));

  expect(await defaultsOf(owner)).toContain("Carrefour: Groceries > Bakery");
  expect(await entryOf(owner, CARREFOUR[0])).toBe("Groceries > Bakery, by default");
  expect(await entryOf(owner, LATER)).toBe("Groceries > Bakery, by default");
});

const allowRead = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

test("an MCP client reads a listed merchant's default category", async ({
  app,
  user,
  page,
  baseURL,
  mcpClientId,
}) => {
  const { person } = await withStatement(app.baseURL, user, "cal.known");

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowRead,
    scope: "read",
    clientId: mcpClientId,
  });

  const result = await client.callTool({
    name: "merchants",
    arguments: { action: "show", merchant: "Carrefour" },
  });

  const [first] = result.content ?? [];
  const shown = first?.type === "text" ? first.text : "";

  expect(result.isError, shown).not.toBe(true);
  expect(shown).toContain("Default category: Groceries > Supermarket (expense).");
});

/**
 * The user's merchants and entries as a release before #196 left them: no default category on
 * any merchant, which recognition wrote untouched, and the entries still classified by default in
 * their kind's fallback; the user classified one Carrefour line by hand, in Restaurants.
 */
async function asBeforeKnownMerchants(owner: string) {
  const restaurants = await categoryNamed(owner, "Restaurants");

  await data.asUser(owner, async (transaction) => {
    await transaction
      .update(merchant)
      .set({ defaultCategoryId: null, updatedAt: sql`${merchant.createdAt}` });

    const [other] = await transaction
      .select({ id: category.id })
      .from(category)
      .where(and(eq(category.isFallback, true), eq(category.kind, "expense")));

    await transaction
      .update(entry)
      .set({ categoryId: other?.id ?? "" })
      .where(eq(entry.classifiedBy, "default"));

    const [line] = await transaction
      .select({ entryId: entryPart.entryId })
      .from(entryPart)
      .innerJoin(statementLine, eq(statementLine.id, entryPart.lineId))
      .where(eq(statementLine.label, CARREFOUR[1]));

    await transaction
      .update(entry)
      .set({ categoryId: restaurants, classifiedBy: "user" })
      .where(eq(entry.id, line?.entryId ?? ""));
  });

  await data.madeBeforeKnownMerchants(owner);
}

test("the boot gives a listed merchant its category once; an entry classified by hand stays", async ({
  app,
  user,
}) => {
  const { owner } = await withStatement(app.baseURL, user, "dee.known");

  await asBeforeKnownMerchants(owner);

  expect(await defaultsOf(owner)).toEqual([
    "Carrefour: none",
    "Netflix: none",
    "Quillmere Bakery: none",
  ]);

  await run(rereadMerchants(owner));

  expect(await defaultsOf(owner)).toEqual([
    "Carrefour: Groceries > Supermarket",
    "Netflix: Subscriptions > Streaming",
    "Quillmere Bakery: none",
  ]);

  // Only the entries still classified by default moved, and they still are: to review.
  expect(await entryOf(owner, CARREFOUR[0])).toBe("Groceries > Supermarket, by default");
  expect(await entryOf(owner, CARREFOUR[1])).toBe("Eating out > Restaurants, by user");
  expect(await entryOf(owner, NETFLIX)).toBe("Subscriptions > Streaming, by default");
  expect(await entryOf(owner, BAKERY)).toBe("Other, by default");

  // A default the user cleared stays cleared at the next boot.
  await setDefault(owner, await merchantNamed(owner, "Netflix"), null);
  await run(rereadMerchants(owner));

  expect(await defaultsOf(owner)).toContain("Netflix: none");
  expect(await entryOf(owner, NETFLIX)).toBe("Other, by default");

  // Once per user: Carrefour put back as recognition left it, untouched with no default, gets
  // none at the next boot, the user being marked.
  await data.asUser(owner, (transaction) =>
    transaction
      .update(merchant)
      .set({ defaultCategoryId: null, updatedAt: sql`${merchant.createdAt}` })
      .where(eq(merchant.name, "Carrefour")),
  );
  await run(rereadMerchants(owner));

  expect(await defaultsOf(owner)).toContain("Carrefour: none");
  expect(await entryOf(owner, CARREFOUR[0])).toBe("Other, by default");
  expect(await entryOf(owner, CARREFOUR[1])).toBe("Eating out > Restaurants, by user");
});
