import { createPlannedPayment, plannedPayments } from "@gousset/core";
import type { PlannedDeclaration } from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";
import { Effect, Schema } from "effect";

import { downloadExport, readArchive } from "../src/export";
import { importsOn } from "../src/imports";
import { addUser, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #278, "How to verify": a planned payment created through core is in the export, and another
// user never sees it. The four invented payments of #277, each user of the test's own; the
// occurrences are computed on read, so the export holds the declarations alone.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** Runs core on the worker's database, as the app's server functions do. */
const run = <A, E>(effect: Effect.Effect<A, E, UserData>) =>
  Effect.runPromise(Effect.provide(effect, data.layer));

/** #277's invented four, on one account. */
function fourOn(accountId: string): ReadonlyArray<PlannedDeclaration> {
  const monthly = {
    accountId,
    kind: "expense",
    tolerance: { kind: "exact" },
    categoryId: null,
    merchantId: null,
    labelPattern: null,
    rhythm: "monthly",
    every: 1,
    dayRule: "start_day",
    shift: "none",
    endsOn: null,
    count: null,
  } as const;

  return [
    {
      ...monthly,
      name: "Salary - Example Corp",
      kind: "income",
      amountMinor: 215_000,
      tolerance: { kind: "percent", percent: 5 },
      dayRule: "last_business_day",
      startsOn: "2026-01-31",
    },
    { ...monthly, name: "Phone - Mobileco", amountMinor: 999, startsOn: "2026-01-01" },
    {
      ...monthly,
      name: "Home loan",
      amountMinor: 61_240,
      startsOn: "2025-07-10",
      endsOn: "2045-06-10",
    },
    {
      ...monthly,
      name: "Car insurance",
      amountMinor: 64_000,
      tolerance: { kind: "percent", percent: 5 },
      rhythm: "yearly",
      startsOn: "2024-03-15",
    },
  ];
}

const ExportedPlanned = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    kind: Schema.String,
    amount_minor: Schema.Number,
    tolerance_percent: Schema.NullOr(Schema.Number),
    rhythm: Schema.String,
    day_rule: Schema.String,
    starts_on: Schema.String,
    ends_on: Schema.NullOr(Schema.String),
  }),
);

test("a planned payment created through core is in the export; another user never sees it", async ({
  app,
  user,
}) => {
  const ada = await addUser(app.baseURL, user, personOfItsOwn("planned-export"));
  const sam = await addUser(app.baseURL, user, personOfItsOwn("planned-other"));
  const adaId = await data.ownerOf(ada.email);
  const samId = await data.ownerOf(sam.email);
  const everyday = await imports.createAccount(adaId, "Everyday account");

  for (const declared of fourOn(everyday)) {
    await run(createPlannedPayment(adaId, declared));
  }

  const archive = readArchive(await downloadExport(app.baseURL, ada));

  const exported = Schema.decodeUnknownSync(ExportedPlanned)(
    JSON.parse(archive.text("planned-payments.json")),
  );

  expect(exported.map((each) => each.name).toSorted()).toEqual([
    "Car insurance",
    "Home loan",
    "Phone - Mobileco",
    "Salary - Example Corp",
  ]);
  expect(exported.find((each) => each.name === "Salary - Example Corp")).toEqual({
    name: "Salary - Example Corp",
    kind: "income",
    amount_minor: 215_000,
    tolerance_percent: 5,
    rhythm: "monthly",
    day_rule: "last_business_day",
    starts_on: "2026-01-31",
    ends_on: null,
  });
  expect(archive.text("planned-payments.csv")).toContain("Home loan");

  // Ada sees her four; Sam, another user, none of them, neither read nor in his export.
  expect((await run(plannedPayments(adaId))).payments).toHaveLength(4);
  expect((await run(plannedPayments(samId))).payments).toEqual([]);

  const theirs = readArchive(await downloadExport(app.baseURL, sam));

  expect(JSON.parse(theirs.text("planned-payments.json"))).toEqual([]);
});
