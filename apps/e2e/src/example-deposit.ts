import { Merchants, lineMerchant, merchantsLayer, rereadMerchants } from "@gousset/core";
import {
  category,
  entry,
  entryPart,
  merchant,
  merchantAlias,
  statementLine,
} from "@gousset/db/schema/ledger";
import type { UserData } from "@gousset/db/user-data";
import { expect } from "@playwright/test";
import { and, asc, eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { addUser, personOfItsOwn } from "./auth";
import type { TestUser } from "./auth";
import type { importsOn } from "./imports";
import type { openUserData } from "./user-data";

// Issue #333's merchant, for its browser and MCP scenarios: "Example Deposit", which an import
// before #290 made of PayPal's deposit type (`Dépôt sur carte standard`), with its three lines.
// Every amount and name is invented.

/** PayPal's French export of three card deposits, labelled by their type (`names_no_one`). */
const DEPOSITS = {
  fileName: "Download.CSV",
  bytes: new TextEncoder().encode(
    [
      `"Date","Nom","Type","État","Devise","Net","Numéro de transaction","Titre de l'objet","Numéro de la transaction de référence","Impact sur le solde"`,
      `"03/02/2026","","Dépôt sur carte standard","Terminé","EUR","12,50","9D0001","","9P0001","Crédit"`,
      `"10/02/2026","","Dépôt sur carte standard","Terminé","EUR","20,00","9D0002","","9P0002","Crédit"`,
      `"17/02/2026","","Dépôt sur carte standard","Terminé","EUR","7,25","9D0003","","9P0003","Crédit"`,
    ].join("\r\n"),
  ),
};

export const DEPOSIT_LABEL = "Dépôt sur carte standard";

/** The user, their PayPal account, and their merchant "Example Deposit" with its category. */
export type Depositor = {
  readonly person: TestUser;
  readonly owner: string;
  readonly paypal: string;
  readonly merchantId: string;
  readonly categoryId: string;
};

/** A deposit line as a test reads it: its merchant's name, if any, and its entry's category. */
export type Deposit = {
  readonly merchant: string | undefined;
  readonly categoryId: string | null;
};

/** The scenarios' merchant and what they read of it, on the worker's database. */
export function exampleDeposits(
  data: ReturnType<typeof openUserData>,
  imports: ReturnType<typeof importsOn>,
) {
  const run = <A, E>(effect: Effect.Effect<A, E, Merchants | UserData>) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provide(Layer.mergeAll(merchantsLayer, data.layer).pipe(Layer.provide(data.layer))),
      ),
    );

  /** The merchant and the category of each of the user's deposit lines, by day. */
  async function depositsOf(owner: string): Promise<Array<Deposit>> {
    const rows = await data.asUser(owner, (transaction) =>
      transaction
        .select({ id: statementLine.id, categoryId: entry.categoryId })
        .from(statementLine)
        .leftJoin(entryPart, eq(entryPart.lineId, statementLine.id))
        .leftJoin(entry, eq(entry.id, entryPart.entryId))
        .where(eq(statementLine.label, DEPOSIT_LABEL))
        .orderBy(asc(statementLine.bookedOn)),
    );

    return Promise.all(
      rows.map(async (row) => ({
        merchant: (await run(lineMerchant(owner, row.id))).merchant?.name,
        categoryId: row.categoryId,
      })),
    );
  }

  /** What the merchants' job does for the user at every boot (`recognise-merchants`). */
  const reboot = (owner: string) =>
    Effect.runPromise(rereadMerchants(owner).pipe(Effect.provide(data.layer)));

  /** The user's merchants, each with its cleaned labels, sorted. */
  async function merchantsOf(owner: string): Promise<Array<string>> {
    const rows = await data.asUser(owner, (transaction) =>
      transaction
        .select({ name: merchant.name, alias: merchantAlias.alias })
        .from(merchant)
        .leftJoin(merchantAlias, eq(merchantAlias.merchantId, merchant.id))
        .orderBy(asc(merchant.name), asc(merchantAlias.alias)),
    );

    return rows.map((row) => `${row.name}: ${row.alias ?? ""}`).toSorted();
  }

  /**
   * A user of the test's own whose PayPal account holds three deposits as an import before #290
   * left them (`names_no_one` false), and "Example Deposit", the merchant of their type, whose
   * default category, Expense claims, their entries went in. PayPal's profile is the library's
   * (#258): the user takes it, and it reads his exports.
   */
  async function depositor(baseURL: string, admin: TestUser, local: string): Promise<Depositor> {
    const person = await addUser(baseURL, admin, personOfItsOwn(local));
    const owner = await data.ownerOf(person.email);
    const paypal = await imports.createAccount(owner, "PayPal");

    await imports.withProfiles((profiles) => profiles.take(owner, "paypal-activity"));

    const imported = await imports.importFile(owner, paypal, DEPOSITS);

    expect(imported.status).toBe("done");
    expect(imported.linesAdded).toBe(3);

    const categoryId = await data.asUser(owner, async (transaction) => {
      await transaction
        .update(statementLine)
        .set({ namesNoOne: false })
        .where(eq(statementLine.accountId, paypal));

      const [claims] = await transaction
        .select({ id: category.id })
        .from(category)
        .where(and(eq(category.name, "Expense claims"), eq(category.kind, "income")));

      return claims?.id ?? "";
    });

    const made = await run(
      Effect.gen(function* () {
        const merchants = yield* Merchants;

        return yield* merchants.create(owner, {
          name: "Example Deposit",
          defaultCategoryId: categoryId,
          intermediary: false,
          color: null,
          aliases: [DEPOSIT_LABEL],
        });
      }),
    );

    // Its three lines are its own, their entries in its default category.
    expect(await depositsOf(owner)).toEqual([
      { merchant: "Example Deposit", categoryId },
      { merchant: "Example Deposit", categoryId },
      { merchant: "Example Deposit", categoryId },
    ]);

    return { person, owner, paypal, merchantId: made.id, categoryId };
  }

  return { depositor, depositsOf, merchantsOf, reboot, run };
}
