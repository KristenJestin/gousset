import { DatabaseAccountStore, createAccount, noteBalance } from "@gousset/core";
import type { AccountStore } from "@gousset/core";
import { Effect, Layer, Schema } from "effect";

import { downloadExport, readArchive } from "../src/export";
import { addUser, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #253, "How to verify": the export keeps the envelopes and their values, an account's own
// cap and key date (null where they are the rule's), the name of an envelope of the user's own,
// and the value of a life insurance contract's cash noted by hand. (The upgrade keeps them too: they are columns that the migration
// adds with no value, and that `tools/check-upgrade.sh` expects by name.) Every amount and name is
// invented.

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** Runs the accounts' logic on the worker's database. */
const run = <A, E>(effect: Effect.Effect<A, E, AccountStore>) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(DatabaseAccountStore.pipe(Layer.provide(data.layer)))),
  );

const ExportedAccounts = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    envelope: Schema.NullOr(Schema.String),
    contribution_cap_minor: Schema.NullOr(Schema.Number),
    envelope_key_date: Schema.NullOr(Schema.String),
    envelope_name: Schema.NullOr(Schema.String),
  }),
);

const ExportedBalances = Schema.Array(
  Schema.Struct({ balance_minor: Schema.Number, cash_only: Schema.Boolean }),
);

test("upgrade and export keep envelopes and their values", async ({ app, user }) => {
  const person = await addUser(app.baseURL, user, personOfItsOwn("envelope-export"));
  const owner = await data.ownerOf(person.email);

  await run(
    createAccount(owner, {
      institution: "Northbank",
      currency: "EUR",
      mode: "lines",
      name: "Exported PEA",
      choice: "pea",
      openingBalanceMinor: 0,
      openedOn: "2026-02-03",
      contributionCapMinor: 16_000_000,
    }),
  );

  await run(
    createAccount(owner, {
      institution: "Northbank",
      currency: "EUR",
      mode: "lines",
      name: "Exported LDDS",
      choice: "savings",
      openingBalanceMinor: 0,
      ownEnvelope: "LDDS",
      contributionCapMinor: 1_200_000,
    }),
  );

  const contract = await run(
    createAccount(owner, {
      institution: "Northbank",
      currency: "EUR",
      mode: "lines",
      name: "Exported contract",
      choice: "life_insurance",
      openingBalanceMinor: 0,
      openedOn: "2019-06-30",
    }),
  );

  await run(noteBalance(owner, contract.id, "2026-10-31", 61_200));

  const archive = readArchive(await downloadExport(app.baseURL, person));

  const accounts = Schema.decodeUnknownSync(ExportedAccounts)(
    JSON.parse(archive.text("accounts.json")),
  );

  expect(accounts).toEqual(
    expect.arrayContaining([
      {
        name: "Exported PEA",
        envelope: "pea",
        contribution_cap_minor: 16_000_000,
        // Null is the rule's, read as five years after the opening.
        envelope_key_date: null,
        envelope_name: null,
      },
      {
        name: "Exported LDDS",
        envelope: "other",
        contribution_cap_minor: 1_200_000,
        envelope_key_date: null,
        envelope_name: "LDDS",
      },
      {
        name: "Exported contract",
        envelope: "life_insurance",
        contribution_cap_minor: null,
        envelope_key_date: null,
        envelope_name: null,
      },
    ]),
  );

  const balances = Schema.decodeUnknownSync(ExportedBalances)(
    JSON.parse(archive.text("account-balances.json")),
  );

  expect(balances).toContainEqual({ balance_minor: 61_200, cash_only: true });
});
