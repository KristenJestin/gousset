import {
  DatabaseCategoryStore,
  createCategory,
  editInstitution,
  institutionsLayer,
  mergeInstitutions,
} from "@gousset/core";
import type { CategoryStore, Institutions } from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";
import { account, entry, entryPart, institution, statementLine } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";
import { asc, eq, inArray } from "drizzle-orm";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { addUser, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// #209 with #215: a bank's name is the issuer of each benefit card at it, which its top-ups are
// told by. What that sorts is stored (a top-up in its card's category, an expense matched of two
// lines), so a rename of the bank, or its merge into another, sorts them again in its transaction,
// as an edit of the card's account does. A card kept by its balance at "Voucherly": once its bank
// is named "MealPass", the VOUCHERLY lines leave its category and the MEALPASS lines enter it; a
// card kept by its lines has its MEALPASS top-up matched. Each test has a user of its own;
// statements are imported as the import job runs them, through `@gousset/core`. Every issuer,
// amount and label is invented.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;
let owner = "";

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** The bank lines naming the issuer by its old name, then by its new one. */
const OLD_LABEL = "CB VOUCHERLY*TOPUP 0310";
const NEW_LABEL = "CB MEALPASS*TOPUP 0312";

type Services = CategoryStore | Institutions | UserData;

const run = <A, E>(effect: Effect.Effect<A, E, Services>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(DatabaseCategoryStore, institutionsLayer, data.layer).pipe(
          Layer.provide(data.layer),
        ),
      ),
    ),
  );

/** A user of the test's own, with nothing yet. */
async function newcomer(app: { baseURL: string }, admin: TestUser, local: string) {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(local));

  owner = await data.ownerOf(person.email);
}

/** A bank of the user's, as the app writes it; its id. */
async function newBank(name: string): Promise<string> {
  const [made] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(institution)
      .values({ userId: owner, name })
      .returning({ id: institution.id }),
  );

  if (made === undefined) {
    throw new Error("The bank was not made.");
  }

  return made.id;
}

type NewAccount = {
  readonly name: string;
  readonly kind: "current" | "benefit";
  readonly institutionId?: string;
  readonly mode?: "lines" | "balance";
  readonly balanceCategoryId?: string;
};

async function newAccount(values: NewAccount): Promise<string> {
  const [created] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(account)
      .values({ userId: owner, currency: "EUR", ...values })
      .returning({ id: account.id }),
  );

  if (created === undefined) {
    throw new Error("The account was not created.");
  }

  return created.id;
}

/** Imports these lines into the account, each with a reference of its own. */
async function importInto(
  accountId: string,
  name: string,
  lines: ReadonlyArray<Omit<StatementLine, "reference">>,
) {
  const statement: Statement = {
    ...exampleStatement,
    lines: lines.map((line, index) => ({ ...line, reference: `${name}-${index + 1}` })),
  };

  const done = await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", statement, `${name}.ofx`),
  );

  expect(done.status, name).toBe("done");
}

/** The account's line of this amount. */
async function lineOf(accountId: string, amountMinor: number): Promise<string> {
  const lines = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: statementLine.id, amountMinor: statementLine.amountMinor })
      .from(statementLine)
      .where(eq(statementLine.accountId, accountId))
      .orderBy(asc(statementLine.bookedOn), asc(statementLine.id)),
  );

  const found = lines.find((line) => line.amountMinor === amountMinor);

  if (found === undefined) {
    throw new Error(`No line of ${String(amountMinor)} on the account.`);
  }

  return found.id;
}

/** The category of the line's one entry. */
async function categoryOf(lineId: string) {
  const [part] = await data.asUser(owner, (transaction) =>
    transaction
      .select({ categoryId: entry.categoryId })
      .from(entryPart)
      .innerJoin(entry, eq(entry.id, entryPart.entryId))
      .where(eq(entryPart.lineId, lineId)),
  );

  return part?.categoryId;
}

/** Whether the two lines are one expense. */
async function oneExpense(first: string, second: string): Promise<boolean> {
  const parts = await data.asUser(owner, (transaction) =>
    transaction
      .select({ entryId: entryPart.entryId })
      .from(entryPart)
      .where(inArray(entryPart.lineId, [first, second])),
  );

  return parts.length === 2 && new Set(parts.map((part) => part.entryId)).size === 1;
}

/** How the bank "Voucherly" comes to be named "MealPass": renamed, or merged into "MealPass". */
const CHANGES = [
  {
    change: "renamed",
    local: "renamed",
    apply: async (voucherly: string) => {
      await run(editInstitution(owner, voucherly, { name: "MealPass" }));
    },
  },
  {
    change: "merged into",
    local: "merged",
    apply: async (voucherly: string) => {
      const mealPass = await newBank("MealPass");

      await run(mergeInstitutions(owner, voucherly, mealPass));
    },
  },
] as const;

for (const { change, local, apply } of CHANGES) {
  test(`its bank ${change} MealPass, a balance card's top-ups named VOUCHERLY leave its category and those named MEALPASS enter it`, async ({
    app,
    user,
  }) => {
    await newcomer(app, user, `jo-${local}`);

    const meals = (await run(createCategory(owner, { kind: "expense", name: "Meal card" }))).id;
    const voucherly = await newBank("Voucherly");

    await newAccount({
      name: "MealCard",
      kind: "benefit",
      institutionId: voucherly,
      mode: "balance",
      balanceCategoryId: meals,
    });

    const current = await newAccount({ name: "Everyday account", kind: "current" });

    await importInto(current, "everyday", [
      { bookedOn: "2026-03-10", amountMinor: -1240, label: OLD_LABEL },
      { bookedOn: "2026-03-12", amountMinor: -860, label: NEW_LABEL },
    ]);

    const old = await lineOf(current, -1240);
    const renamed = await lineOf(current, -860);

    // Named by its issuer's name then, the VOUCHERLY line is the card's top-up.
    expect(await categoryOf(old)).toBe(meals);
    expect(await categoryOf(renamed)).not.toBe(meals);

    await apply(voucherly);

    expect(await categoryOf(old)).not.toBe(meals);
    expect(await categoryOf(renamed)).toBe(meals);
  });

  test(`its bank ${change} MealPass, a card kept by its lines has its MEALPASS top-up matched`, async ({
    app,
    user,
  }) => {
    await newcomer(app, user, `ida-${local}`);

    const voucherly = await newBank("Voucherly");

    const card = await newAccount({
      name: "MealCard",
      kind: "benefit",
      institutionId: voucherly,
    });

    // The purchase empties the card: the issuer charged the rest to the bank card.
    await importInto(card, "mealcard", [
      { bookedOn: "2026-03-01", amountMinor: 4321, label: "VOUCHERLY CREDIT" },
      { bookedOn: "2026-03-11", amountMinor: -4321, label: "CB GREENMARKET RIVERTON" },
    ]);

    const current = await newAccount({ name: "Everyday account", kind: "current" });

    await importInto(current, "everyday", [
      { bookedOn: "2026-03-12", amountMinor: -1679, label: NEW_LABEL },
    ]);

    const purchase = await lineOf(card, -4321);
    const rest = await lineOf(current, -1679);

    // The bank line names MealPass, not Voucherly: no top-up yet.
    expect(await oneExpense(purchase, rest)).toBe(false);

    await apply(voucherly);

    expect(await oneExpense(purchase, rest)).toBe(true);
  });
}
