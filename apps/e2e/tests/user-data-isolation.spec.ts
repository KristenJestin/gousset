import { randomInt } from "node:crypto";

import { fakePriceSource, fetchPrices, isinCheckDigit } from "@gousset/core";
import { security } from "@gousset/db/schema/investments";
import {
  account,
  merchant,
  merchantAlias,
  rule,
  statementImport,
  statementLine,
} from "@gousset/db/schema/ledger";
import { securityManualPrice, securityPrice, securitySymbol } from "@gousset/db/schema/prices";
import { eq, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { expect, test } from "../src/test";
import {
  ACCOUNTS,
  APP_COLUMNS,
  JOBS_SCHEMA,
  PRICE_TABLES,
  SHARED_TABLES,
  USER_TABLES,
  keyArray,
  keysOf,
  openUserData,
  touchedKeys,
} from "../src/user-data";

// Issue #13, "How to verify": a user never reads, changes or deletes another user's row. Each rule
// is tried on every table holding a user's rows, through `UserData`, the transaction every server
// function, MCP tool and job opens for a user (docs/data-model.md, "Ownership and isolation"). The
// two users are the worker's, signed up through the app; each gets the shared made-up data.

let data: ReturnType<typeof openUserData>;
let alex = "";
let sam = "";

test.beforeAll(async ({ app, user, secondUser }) => {
  data = openUserData(app.database);
  alex = await data.ownerOf(user.email);
  sam = await data.ownerOf(secondUser.email);

  // A user who already has the rows (a worker that runs this file again) is left as they are.
  await data.seed(alex);
  await data.seed(sam);
  // A file upload belongs to an MCP grant: each user gets one for these tests alone.
  await data.seedFileUpload(alex);
  await data.seedFileUpload(sam);
});

test.afterAll(async () => {
  try {
    await data.forgetFileUploads(alex);
    await data.forgetFileUploads(sam);
  } finally {
    await data.close();
  }
});

test("every table holding a user's rows is kept apart by row-level security", async () => {
  expect(await data.tablesWithOwner()).toEqual(USER_TABLES.map((table) => table.name).toSorted());

  // The role a user's transaction acts as is restricted by row-level security, and logs in never.
  expect(await data.userRole()).toEqual([
    { superuser: false, bypassesRowSecurity: false, logsIn: false },
  ]);

  for (const table of USER_TABLES) {
    expect(await data.isolationOf(table.name), table.name).toEqual([
      { rowSecurity: true, forced: true, ownerPolicy: true, granted: true },
    ]);
  }
});

// Issue #66: the app's own role cannot step past row-level security either. It is no superuser,
// does not bypass row-level security and owns no table, so that SQL run outside `UserData`, or
// that undoes its role, meets the policies or no grant at all.
test("the app logs in as a role that row-level security binds", async () => {
  expect(await data.appRole()).toEqual([
    { role: "gousset_app", superuser: false, bypassesRowSecurity: false, ownsTables: false },
  ]);
});

test("every table the app reaches is a user's, kept apart, or shared on purpose", async () => {
  // A user's transaction reaches the users' tables, each kept apart above, and the installation's
  // prices, kept below to the ISINs they hold; nothing else.
  expect(await data.reachableTables("gousset_user")).toEqual(
    [...USER_TABLES.map((table) => table.name), ...PRICE_TABLES]
      .map((table) => `public.${table}`)
      .toSorted(),
  );

  // The app's own role reaches what is no user's data, pg-boss's schema, which it owns (its
  // tables, made as the app starts, are pg-boss's own), and of the users' tables, one column.
  const reached = await data.reachableTables("gousset_app");

  expect(reached.filter((table) => !table.startsWith(`${JOBS_SCHEMA}.`))).toEqual(
    [...SHARED_TABLES, "security"].map((table) => `public.${table}`).toSorted(),
  );

  // That column is the ISINs of the securities, read only: no right on any user's table as a
  // whole, and no other column.
  expect(await data.columnPrivileges("gousset_app")).toEqual(APP_COLUMNS);

  for (const table of USER_TABLES) {
    expect(await data.privilegesOn("gousset_app", table.name), table.name).toEqual([]);
  }
});

// Issue #251: the prices are the installation's, without an owner. Row-level security is on and
// forced; a user only reads them (one policy, for select), and only the app's role writes them.
// A price entered by hand is one user's own, as every user's table is (above).
test("the installation's prices are read only by users, kept to what they hold", async () => {
  for (const table of PRICE_TABLES) {
    expect(await data.rowSecurityOf(table), table).toEqual(["on forced"]);
    expect(await data.privilegesOn("gousset_user", table), table).toEqual(["SELECT"]);
    expect(await data.privilegesOn("gousset_app", table), table).toEqual([
      "INSERT",
      "SELECT",
      "UPDATE",
    ]);
    expect(await data.policiesOf(table), table).toEqual([
      `${table}_held_isins_only SELECT gousset_user`,
      `${table}_written_by_app ALL gousset_app`,
    ]);
  }

  expect(await data.policiesOf("security_manual_price")).toEqual([
    "security_manual_price_own_rows_only ALL public",
  ]);

  // The app's own read of the ISINs, beside the users' own policy.
  expect(await data.policiesOf("security")).toEqual([
    "security_isins_for_prices SELECT gousset_app",
    "security_own_rows_only ALL public",
  ]);

  // A user writes no price of the installation's, even of an ISIN they hold.
  expect(
    await data.refusal(alex, (transaction) =>
      transaction.insert(securityPrice).values({
        isin: "XX0000000002",
        day: "2026-10-30",
        price: "1",
        currency: "EUR",
        source: "yahoo",
      }),
    ),
  ).toBe("42501");
});

/** An ISIN of this run's own, invented (country code XX), its check digit valid. */
function inventedIsin(): string {
  const rest = `XX${String(randomInt(1_000_000_000)).padStart(9, "0")}`;

  return `${rest}${isinCheckDigit(rest)}`;
}

/** The prices and mappings of `isin` that `owner`'s transaction sees, as `<table> <day or symbol>`. */
const seenOf = (owner: string, isin: string) =>
  data.asUser(owner, async (transaction) => {
    const prices = await transaction
      .select({ day: securityPrice.day })
      .from(securityPrice)
      .where(eq(securityPrice.isin, isin));

    const symbols = await transaction
      .select({ symbol: securitySymbol.symbol })
      .from(securitySymbol)
      .where(eq(securitySymbol.isin, isin));

    return [
      ...prices.map((row) => `security_price ${row.day}`),
      ...symbols.map((row) => `security_symbol ${row.symbol ?? "none"}`),
    ];
  });

/** A security of `owner`'s for `isin`, as the first operation naming it makes. */
const hold = (owner: string, isin: string) =>
  data.asUser(owner, (transaction) =>
    transaction
      .insert(security)
      .values({ userId: owner, isin, name: "Invented Fund", currency: "EUR" }),
  );

/**
 * The price job's fetch, as the app's role, on a fake source that knows `isin` alone and is down
 * for every other ISIN of the worker's database, so that it keeps nothing of theirs.
 */
const runPriceJob = (isin: string) =>
  Effect.runPromise(
    fetchPrices.pipe(
      Effect.provide(
        Layer.mergeAll(
          data.prices,
          fakePriceSource({
            symbols: new Map([[isin, `${isin}.XX`]]),
            quotes: new Map([
              [`${isin}.XX`, { day: "2026-10-30", price: "101.5", currency: "EUR" }],
            ]),
            others: "down",
          }),
        ),
      ),
    ),
  );

test("a user never learns from the prices that another user holds an ISIN", async () => {
  const isin = inventedIsin();
  const nobodys = inventedIsin();

  // Alex holds it, and the job has run: Alex sees its price and its symbol.
  await hold(alex, isin);
  await runPriceJob(isin);

  const priced = ["security_price 2026-10-30", `security_symbol ${isin}.XX`];

  expect(await seenOf(alex, isin)).toEqual(priced);

  // Sam enters an operation on it after the run, and reads before the next one: no price and no
  // symbol, exactly as for an ISIN nobody holds.
  await hold(sam, isin);
  await hold(sam, nobodys);

  expect(await seenOf(sam, isin)).toEqual([]);
  expect(await seenOf(sam, nobodys)).toEqual([]);

  // Once the job has run again, Sam sees them too.
  await runPriceJob(isin);

  expect(await seenOf(sam, isin)).toEqual(priced);
});

test("a user never reads the prices of an ISIN they do not hold", async () => {
  const isin = inventedIsin();

  await hold(alex, isin);
  await runPriceJob(isin);

  expect(await seenOf(alex, isin)).toHaveLength(2);
  expect(await seenOf(sam, isin)).toEqual([]);
});

test("a query outside UserData fails closed", async () => {
  for (const table of USER_TABLES) {
    // On the app's own handle, the query has no grant to run on.
    expect(await data.outside((app) => keysOf(app, table)), table.name).toBe("42501");

    // Naming a user without `UserData` reaches nothing more.
    expect(
      await data.outside((app) =>
        app.transaction(async (transaction) => {
          await transaction.execute(sql`select set_config('gousset.user_id', ${sam}, true)`);

          return keysOf(transaction, table);
        }),
      ),
      table.name,
    ).toBe("42501");
  }
});

test("RESET ROLE inside a user's transaction gains nothing", async () => {
  for (const table of USER_TABLES) {
    expect(
      await data.refusal(alex, async (transaction) => {
        await transaction.execute(sql`reset role`);

        return keysOf(transaction, table);
      }),
      table.name,
    ).toBe("42501");
  }

  // Nor does the role taken again by hand: the app's own role is all a session can return to.
  expect(
    await data.refusal(alex, async (transaction) => {
      await transaction.execute(sql`set role none`);
      await transaction.execute(sql`set session authorization default`);

      return keysOf(transaction, ACCOUNTS);
    }),
  ).toBe("42501");
});

for (const table of USER_TABLES) {
  test(`a user never reads another user's ${table.rows}`, async () => {
    const theirs = await data.asUser(sam, (transaction) => keysOf(transaction, table));
    const mine = await data.asUser(alex, (transaction) => keysOf(transaction, table));

    expect(theirs.length).toBeGreaterThan(0);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.filter((key) => theirs.includes(key))).toEqual([]);
    // Named by their keys, they are not found either.
    expect(await data.asUser(alex, (transaction) => keysOf(transaction, table, theirs))).toEqual(
      [],
    );
  });

  test(`a user never changes another user's ${table.rows}`, async () => {
    const theirs = await data.asUser(sam, (transaction) => keysOf(transaction, table));
    const key = sql.identifier(table.key);

    // Taking them over: the update meets none of them.
    const taken = await data.asUser(alex, (transaction) =>
      touchedKeys(
        transaction,
        sql`update ${sql.identifier(table.name)} set user_id = ${alex}
            where ${key}::text = any(${keyArray(theirs)}) returning ${key}::text as key`,
      ),
    );

    expect(taken).toEqual([]);
    expect(await data.asUser(sam, (transaction) => keysOf(transaction, table))).toEqual(theirs);
  });

  test(`a user never deletes another user's ${table.rows}`, async () => {
    const theirs = await data.asUser(sam, (transaction) => keysOf(transaction, table));
    const key = sql.identifier(table.key);

    const deleted = await data.asUser(alex, (transaction) =>
      touchedKeys(
        transaction,
        sql`delete from ${sql.identifier(table.name)}
            where ${key}::text = any(${keyArray(theirs)}) returning ${key}::text as key`,
      ),
    );

    expect(deleted).toEqual([]);
    expect(await data.asUser(sam, (transaction) => keysOf(transaction, table))).toEqual(theirs);
  });

  test(`a user never hands their ${table.rows} to another user`, async () => {
    const mine = await data.asUser(alex, (transaction) => keysOf(transaction, table));
    const key = sql.identifier(table.key);

    // Row-level security refuses the new owner: 42501, whatever the foreign keys would say.
    expect(
      await data.refusal(alex, (transaction) =>
        transaction.execute(
          sql`update ${sql.identifier(table.name)} set user_id = ${sam}
              where ${key}::text = any(${keyArray(mine)})`,
        ),
      ),
    ).toBe("42501");

    expect(await data.asUser(alex, (transaction) => keysOf(transaction, table))).toEqual(mine);
  });
}

test("a user never writes a row in another user's name", async () => {
  expect(
    await data.refusal(alex, (transaction) =>
      transaction
        .insert(account)
        .values({ userId: sam, name: "Not theirs", kind: "current", currency: "EUR" }),
    ),
  ).toBe("42501");

  const [samsAccount] = await data.asUser(sam, (transaction) =>
    transaction.select({ id: account.id }).from(account).limit(1),
  );

  expect(samsAccount).toBeDefined();

  expect(
    await data.refusal(alex, (transaction) =>
      transaction.insert(statementLine).values({
        userId: sam,
        accountId: samsAccount?.id ?? "",
        source: "manual",
        bookedOn: "2026-10-15",
        amountMinor: -1000,
        label: "NOT THEIRS",
      }),
    ),
  ).toBe("42501");
});

test("a user never attaches a row to another user's row", async () => {
  const [samsAccount] = await data.asUser(sam, (transaction) =>
    transaction.select({ id: account.id }).from(account).limit(1),
  );

  expect(samsAccount).toBeDefined();

  const theirAccount = samsAccount?.id ?? "";

  // In their own name, on the other user's account: the composite foreign key refuses it, 23503.
  expect(
    await data.refusal(alex, (transaction) =>
      transaction.insert(statementLine).values({
        userId: alex,
        accountId: theirAccount,
        source: "manual",
        bookedOn: "2026-10-15",
        amountMinor: -1000,
        label: "ON THEIR ACCOUNT",
      }),
    ),
  ).toBe("23503");

  expect(
    await data.refusal(alex, (transaction) =>
      transaction.insert(statementImport).values({
        userId: alex,
        accountId: theirAccount,
        fileName: "theirs.ofx",
        fileSha256: "0".repeat(64),
        format: "ofx",
      }),
    ),
  ).toBe("23503");

  const [samsMerchant] = await data.asUser(sam, (transaction) =>
    transaction.select({ id: merchant.id }).from(merchant).limit(1),
  );

  expect(samsMerchant).toBeDefined();

  // A cleaned label of one's own, naming the other user's merchant.
  expect(
    await data.refusal(alex, (transaction) =>
      transaction.insert(merchantAlias).values({
        userId: alex,
        merchantId: samsMerchant?.id ?? "",
        alias: "NOT THEIR SHOP",
      }),
    ),
  ).toBe("23503");

  // A price entered by hand for the other user's security (#251), on the very day they priced it:
  // the unique day is keyed by its owner, so only the foreign key answers, never whether the other
  // user has a price that day.
  const [samsPrice] = await data.asUser(sam, (transaction) =>
    transaction
      .select({ securityId: securityManualPrice.securityId, day: securityManualPrice.day })
      .from(securityManualPrice)
      .limit(1),
  );

  expect(samsPrice).toBeDefined();

  expect(
    await data.refusal(alex, (transaction) =>
      transaction.insert(securityManualPrice).values({
        userId: alex,
        securityId: samsPrice?.securityId ?? "",
        day: samsPrice?.day ?? "",
        price: "1",
      }),
    ),
  ).toBe("23503");

  // A rule of one's own that sets the other user's merchant (#25).
  expect(
    await data.refusal(alex, (transaction) =>
      transaction.insert(rule).values({
        userId: alex,
        conditions: {
          kind: "group",
          combinator: "and",
          children: [{ kind: "rule", field: "label", operator: "contains", value: "THEIRS" }],
        },
        setMerchantId: samsMerchant?.id ?? "",
        createdFrom: "user",
      }),
    ),
  ).toBe("23503");
});

test("a transaction opened for no user sees no row", async () => {
  for (const table of USER_TABLES) {
    expect(await data.asUser("", (transaction) => keysOf(transaction, table)), table.name).toEqual(
      [],
    );
  }
});

test("a user's transaction leaves neither its role nor its user on the connection", async () => {
  await data.asUser(alex, (transaction) => keysOf(transaction, ACCOUNTS));

  const [session] = await data.session();

  expect(session?.role).toBe("gousset_app");
  expect(session?.owner).toBe("");
});
