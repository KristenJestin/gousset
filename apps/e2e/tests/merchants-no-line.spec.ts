import { Merchants, merchantsLayer, rereadMerchants } from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";
import { merchant, merchantAlias } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";
import { asc, eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { addUser, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #403, "How to verify": merchants left without a line go. Alex Martin's statement holds his
// own transfers between his accounts (`VIR ALEX MARTIN LIVRET A`), a savings account's closure
// (`CLOTURE LIVRET`), a relative's transfer (`VIR Rose Martin COMPTE CHEQUE`) and one shop. The
// merchants an earlier cleaning made of such labels, which the user never touched, go at the import
// and at the boot; a merchant made by hand, or one the user renamed, stays, and the merchants page
// says it has no line. A bank that writes the user's own name with no prefix (`ALEX MARTIN LIVRET
// A`) makes no merchant either. Each test has a user of its own. Every name, label and amount is
// invented.

const TODAY = "2026-11-15";

const SHOP = { bookedOn: "2026-10-10", amountMinor: -2340, label: "CB PIZZA NOVA 10/10" };

/** The issue's statement: a transfer's free text names no one (#194), nor does a closure. */
const LINES: ReadonlyArray<Omit<StatementLine, "reference">> = [
  { bookedOn: "2026-10-02", amountMinor: -20_000, label: "VIR ALEX MARTIN LIVRET A" },
  { bookedOn: "2026-10-03", amountMinor: 5000, label: "VIR MARTIN ALEX" },
  { bookedOn: "2026-10-04", amountMinor: -3000, label: "VIR ALEX MARTIN LIVRET JEUNE" },
  { bookedOn: "2026-10-05", amountMinor: 120_000, label: "CLOTURE LIVRET" },
  { bookedOn: "2026-10-06", amountMinor: 8000, label: "VIR Rose Martin COMPTE CHEQUE" },
  SHOP,
];

/** A bank that writes the user's own name with no prefix. */
const OWN_LINES: ReadonlyArray<Omit<StatementLine, "reference">> = [
  { bookedOn: "2026-10-02", amountMinor: -20_000, label: "ALEX MARTIN LIVRET A" },
  { bookedOn: "2026-10-03", amountMinor: 5000, label: "MARTIN ALEX" },
  { bookedOn: "2026-10-04", amountMinor: -3000, label: "Alex Martin Livret Jeune" },
  { bookedOn: "2026-10-05", amountMinor: -1000, label: "ALEX MARTIN COMPTE CHEQUE 05/10" },
  SHOP,
];

/** What an earlier cleaning made of Alex's labels, as recognition made them: no line names them now. */
const LEFT = [
  {
    name: "Alex Martin",
    aliases: [
      "ALEX MARTIN",
      "MARTIN ALEX",
      "ALEX MARTIN COMPTE CHEQUE",
      "ALEX MARTIN LIVRET A",
      "ALEX MARTIN LIVRET JEUNE",
    ],
  },
  { name: "Cloture Livret", aliases: ["CLOTURE LIVRET"] },
  { name: "Rose Martin Compte Cheque", aliases: ["ROSE MARTIN COMPTE CHEQUE"] },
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

/** Alex Martin, a user of the test's own, with his three accounts. */
async function alexMartin(baseURL: string, admin: TestUser, local: string) {
  const person = await addUser(baseURL, admin, { ...personOfItsOwn(local), name: "Alex Martin" });
  const owner = await data.ownerOf(person.email);
  const checking = await imports.createAccount(owner, "Compte chèque");

  await imports.createAccount(owner, "Livret A");
  await imports.createAccount(owner, "Livret Jeune");

  return { person, owner, checking };
}

/** The statement of `lines` imported into Alex's checking account. */
async function importStatement(
  owner: string,
  checking: string,
  lines: ReadonlyArray<Omit<StatementLine, "reference">> = LINES,
) {
  const statement: Statement = {
    ...exampleStatement,
    lines: lines.map((line, index) => ({ ...line, reference: `NOLINE-${index + 1}` })),
  };

  const done = await imports.importFile(
    owner,
    checking,
    statementFile("ofx", statement, "alex-2026-10.ofx"),
  );

  expect(done.status).toBe("done");
}

/**
 * The merchants an earlier cleaning left, as recognition wrote them (each with its cleaned labels,
 * in one transaction, named after the first), and one of them the user renamed since.
 */
async function leaveMerchants(owner: string) {
  await data.asUser(owner, async (transaction) => {
    for (const left of [...LEFT, { name: "Family", aliases: ["VIREMENT FAMILLE"] }]) {
      const [made] = await transaction
        .insert(merchant)
        .values({ userId: owner, name: left.name })
        .returning({ id: merchant.id });

      await transaction
        .insert(merchantAlias)
        .values(
          left.aliases.map((alias) => ({ userId: owner, merchantId: made?.id ?? "", alias })),
        );
    }
  });

  // "Family", of `VIREMENT FAMILLE`, which the user renamed: theirs.
  await data.asUser(owner, (transaction) =>
    transaction
      .update(merchant)
      .set({ name: "Family Transfers" })
      .where(eq(merchant.name, "Family")),
  );
}

/** A merchant the user made by hand, whose label names no line. */
async function makeByHand(owner: string) {
  await run(
    Effect.gen(function* () {
      const merchants = yield* Merchants;

      return yield* merchants.create(owner, {
        name: "Riverside Bakery",
        defaultCategoryId: null,
        intermediary: false,
        color: null,
        aliases: ["CB RIVERSIDE BAKERY"],
      });
    }),
  );
}

/** The user's merchants, by name, each with its cleaned labels. */
async function merchantsOf(owner: string) {
  const rows = await data.asUser(owner, (transaction) =>
    transaction
      .select({ name: merchant.name, alias: merchantAlias.alias })
      .from(merchant)
      .leftJoin(merchantAlias, eq(merchantAlias.merchantId, merchant.id))
      .orderBy(asc(merchant.name), asc(merchantAlias.alias)),
  );

  return rows.map((row) => `${row.name}: ${row.alias ?? ""}`);
}

const KEPT = [
  "Family Transfers: VIREMENT FAMILLE",
  "Pizza Nova: PIZZA NOVA",
  "Riverside Bakery: RIVERSIDE BAKERY",
];

test("core test: the invented statements above leave no merchant without a line after import; a merchant made by hand with no line stays", async ({
  app,
  user,
}) => {
  const { owner, checking } = await alexMartin(app.baseURL, user, "alex.noline");

  await leaveMerchants(owner);
  await makeByHand(owner);
  await importStatement(owner, checking);

  // Alex's own name and accounts, the closure and the relative's transfer make none, and the
  // merchants an earlier cleaning left of them are gone; the shop has its merchant, and the
  // user's own merchants stay.
  expect(await merchantsOf(owner)).toEqual(KEPT);

  // The boot finds nothing more to forget.
  expect((await run(rereadMerchants(owner))).forgotten).toBe(0);
  expect(await merchantsOf(owner)).toEqual(KEPT);
});

test("the boot forgets the merchants an earlier cleaning left without a line, and the merchants page lists those that stay as having no line", async ({
  page,
  app,
  user,
}) => {
  const { person, owner, checking } = await alexMartin(app.baseURL, user, "alix.noline");

  await importStatement(owner, checking);
  await makeByHand(owner);
  // As an earlier release left them, after its import.
  await leaveMerchants(owner);

  expect((await run(rereadMerchants(owner))).forgotten).toBe(LEFT.length);
  expect(await merchantsOf(owner)).toEqual(KEPT);

  // Run again, it finds none.
  expect((await run(rereadMerchants(owner))).forgotten).toBe(0);

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
  await visit(page, "/settings/merchants");

  const merchants = page.getByRole("list", { name: "Merchants" }).getByRole("link");

  await expect(merchants).toHaveCount(3);
  await expect(merchants.filter({ hasText: "Pizza Nova" })).toHaveAccessibleName(
    /^Pizza Nova 1 label/,
  );
  await expect(merchants.filter({ hasText: "Pizza Nova" })).not.toHaveAccessibleName(/no line/);
  await expect(merchants.filter({ hasText: "Riverside Bakery" })).toHaveAccessibleName(
    /^Riverside Bakery 1 label · no line/,
  );

  // Only those no line names.
  await page.getByRole("radio", { name: "No line" }).click();
  await expect(merchants).toHaveCount(2);
  await expect(merchants.first()).toHaveAccessibleName(/^Family Transfers 1 label · no line/);
  await expect(merchants.last()).toHaveAccessibleName(/^Riverside Bakery 1 label · no line/);
});

test("a cleaned label of the user's own name or accounts makes no merchant at import", async ({
  app,
  user,
}) => {
  const { owner, checking } = await alexMartin(app.baseURL, user, "alexis.noline");

  await importStatement(owner, checking, OWN_LINES);

  expect(await merchantsOf(owner)).toEqual(["Pizza Nova: PIZZA NOVA"]);
});
