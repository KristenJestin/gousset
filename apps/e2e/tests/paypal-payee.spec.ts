import { Merchants, lineMerchant, merchantsLayer } from "@gousset/core";
import { merchant, merchantAlias, statementLine } from "@gousset/db/schema/ledger";
import type { UserData } from "@gousset/db/user-data";
import { paypalSubscription } from "@gousset/fixture";
import { asc, eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { importsOn } from "../src/imports";
import { addUser, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #290, "How to verify": a subscription paid in dollars from a PayPal account in euros,
// funded by a card, as a French export names its columns (`@gousset/fixture`,
// `paypalSubscription`, invented). The import job reads it, saves its lines and recognises their
// merchants, on a real database. And a user whose earlier import made a merchant of the deposit's
// type, which they merged into another: the new deposit line joins the merchant kept, and none is
// made of the type again (deleting such a merchant is merchant-delete.spec.ts, #333). Each test has
// a user of its own, who takes PayPal's profile from the library (#258) before importing.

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

/** The user's merchants, each with its cleaned labels, sorted by code unit. */
async function merchantsOf(owner: string) {
  const rows = await data.asUser(owner, (transaction) =>
    transaction
      .select({ name: merchant.name, alias: merchantAlias.alias })
      .from(merchant)
      .leftJoin(merchantAlias, eq(merchantAlias.merchantId, merchant.id))
      .orderBy(asc(merchant.name), asc(merchantAlias.alias)),
  );

  return rows.map((row) => `${row.name}: ${row.alias ?? ""}`).toSorted();
}

/** The name of the merchant of the user's line of this label, if it has one. */
async function merchantOfLine(owner: string, label: string) {
  const [line] = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: statementLine.id })
      .from(statementLine)
      .where(eq(statementLine.label, label)),
  );

  return (await run(lineMerchant(owner, line?.id ?? ""))).merchant?.name;
}

test("on the invented file: one line -9.31 EUR labelled Streamio, merchant Streamio, memo Streamio Plus - Monthly; the deposit line has no merchant", async ({
  app,
  user,
}) => {
  const person = await addUser(app.baseURL, user, personOfItsOwn("solveig"));
  const owner = await data.ownerOf(person.email);
  const paypal = await imports.createAccount(owner, "PayPal");

  await imports.withProfiles((profiles) => profiles.take(owner, "paypal-activity"));

  const imported = await imports.importFile(owner, paypal, paypalSubscription);

  expect(imported.status).toBe("done");
  expect(imported.linesAdded).toBe(2);

  const lines = await data.asUser(owner, (transaction) =>
    transaction
      .select({
        amountMinor: statementLine.amountMinor,
        label: statementLine.label,
        memo: statementLine.memo,
        originalAmountMinor: statementLine.originalAmountMinor,
        originalCurrency: statementLine.originalCurrency,
        namesNoOne: statementLine.namesNoOne,
      })
      .from(statementLine)
      .where(eq(statementLine.accountId, paypal))
      .orderBy(asc(statementLine.amountMinor)),
  );

  // The payment in dollars is the euros its conversion took, named by who was paid and what it
  // bought; the card's deposit is labelled with what it is.
  expect(lines).toEqual([
    {
      amountMinor: -931,
      label: "Streamio",
      memo: "Streamio Plus - Monthly",
      originalAmountMinor: -999,
      originalCurrency: "USD",
      namesNoOne: false,
    },
    {
      amountMinor: 931,
      label: "Dépôt sur carte standard",
      memo: null,
      originalAmountMinor: null,
      originalCurrency: null,
      namesNoOne: true,
    },
  ]);

  // Streamio is the user's one merchant: the deposit's type made none.
  expect(await merchantsOf(owner)).toEqual(["Streamio: STREAMIO"]);
  expect(await merchantOfLine(owner, "Streamio")).toBe("Streamio");
  expect(await merchantOfLine(owner, "Dépôt sur carte standard")).toBeUndefined();
});

test("a merchant an earlier import made of PayPal's deposit type, merged into another, takes the new deposit line, and none is made of the type again", async ({
  app,
  user,
}) => {
  const person = await addUser(app.baseURL, user, personOfItsOwn("ysolde"));
  const owner = await data.ownerOf(person.email);
  const paypal = await imports.createAccount(owner, "PayPal");

  await imports.withProfiles((profiles) => profiles.take(owner, "paypal-activity"));

  // As an import before #290 left them: a merchant of the deposit's type, and one of the user's.
  const made = await data.asUser(owner, async (transaction) => {
    const rows = await transaction
      .insert(merchant)
      .values([
        { userId: owner, name: "Depot Sur Carte Standard" },
        { userId: owner, name: "Card Top-Ups" },
      ])
      .returning({ id: merchant.id, name: merchant.name });

    const id = (name: string) => rows.find((each) => each.name === name)?.id ?? "";

    await transaction.insert(merchantAlias).values({
      userId: owner,
      merchantId: id("Depot Sur Carte Standard"),
      alias: "DEPOT SUR CARTE STANDARD",
    });

    return { deposit: id("Depot Sur Carte Standard"), topUps: id("Card Top-Ups") };
  });

  await run(
    Effect.gen(function* () {
      const merchants = yield* Merchants;

      return yield* merchants.merge(owner, made.deposit, made.topUps);
    }),
  );

  const imported = await imports.importFile(owner, paypal, paypalSubscription);

  expect(imported.status).toBe("done");

  // The merged merchant is not made again: the deposit line joins the merchant kept, through the
  // cleaned label the merge moved.
  expect(await merchantsOf(owner)).toEqual([
    "Card Top-Ups: DEPOT SUR CARTE STANDARD",
    "Streamio: STREAMIO",
  ]);

  expect(await merchantOfLine(owner, "Dépôt sur carte standard")).toBe("Card Top-Ups");
  expect(await merchantOfLine(owner, "Streamio")).toBe("Streamio");
});
