import { appConnection } from "@gousset/db/app-role";
import type { APP_ROLE } from "@gousset/db/app-role";
import { relations } from "@gousset/db/relations";
import { createHash, randomUUID } from "node:crypto";

import { authOauthClient, authOauthConsent, authUser } from "@gousset/db/schema/auth";
import { security, securityName } from "@gousset/db/schema/investments";
import {
  account,
  entry,
  entryPart,
  entrySubject,
  importProfile,
  importUpload,
  instalmentPlan,
  institution,
  institutionLogo,
  lineAttachment,
  loanInstalment,
  merchant,
  merchantLogo,
  rule,
  subject,
  subjectAccount,
  statementLine,
  subjectEntryRefused,
  subjectLoan,
  subjectPayback,
} from "@gousset/db/schema/ledger";
import {
  plannedPayment,
  plannedPaymentAmount,
  plannedPaymentMatch,
  plannedPaymentRefusal,
  plannedPaymentSkip,
} from "@gousset/db/schema/planned";
import { securityManualPrice } from "@gousset/db/schema/prices";
import { databasePriceStore, recogniseMerchants } from "@gousset/core";
import { seedMadeUpData } from "@gousset/db/seed";
import type { SeedSummary } from "@gousset/db/seed";
import { UserData, userDataLayer } from "@gousset/db/user-data";
import type { QueryFailed, USER_ROLE, UserTransaction } from "@gousset/db/user-data";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Effect, Option, Schema } from "effect";

import { databaseUrl } from "./database";

/** A table holding a user's rows, the column that names a row, and what the rows are called. */
export type UserTable = { name: string; key: string; rows: string };

/**
 * Every table holding a user's rows (docs/data-model.md, v0.2 to v0.7). A table added later must be listed
 * here: the isolation spec fails until it is, then tries every rule on it.
 */
export const ACCOUNTS: UserTable = { name: "account", key: "id", rows: "accounts" };

export const USER_TABLES: ReadonlyArray<UserTable> = [
  ACCOUNTS,
  { name: "account_balance", key: "id", rows: "account balances" },
  { name: "statement_line", key: "id", rows: "statement lines" },
  { name: "import", key: "id", rows: "imports" },
  { name: "import_file", key: "import_id", rows: "imported files" },
  { name: "import_profile", key: "id", rows: "import profiles" },
  { name: "import_upload", key: "id", rows: "file uploads" },
  { name: "category", key: "id", rows: "categories" },
  { name: "entry", key: "id", rows: "entries" },
  { name: "entry_part", key: "id", rows: "entry parts" },
  { name: "transfer", key: "id", rows: "transfers" },
  { name: "merchant", key: "id", rows: "merchants" },
  { name: "merchant_alias", key: "id", rows: "merchants' cleaned labels" },
  { name: "merchant_logo", key: "merchant_id", rows: "merchants' logos" },
  { name: "rule", key: "id", rows: "rules" },
  { name: "subject", key: "id", rows: "subjects" },
  { name: "entry_subject", key: "entry_id", rows: "expenses' subjects" },
  { name: "subject_account", key: "account_id", rows: "subjects' accounts" },
  { name: "subject_loan", key: "account_id", rows: "subjects' loans" },
  { name: "subject_entry_refused", key: "entry_id", rows: "proposals refused for a subject" },
  { name: "subject_payback", key: "line_id", rows: "subjects' payback lines" },
  { name: "line_attachment", key: "id", rows: "lines' receipts" },
  { name: "instalment_plan", key: "first_entry_id", rows: "instalment plans" },
  { name: "institution", key: "id", rows: "banks" },
  { name: "institution_logo", key: "institution_id", rows: "banks' logos" },
  { name: "loan_instalment", key: "id", rows: "loans' instalments" },
  { name: "security", key: "id", rows: "securities" },
  { name: "investment_operation", key: "id", rows: "investment operations" },
  { name: "security_manual_price", key: "id", rows: "prices entered by hand" },
  { name: "security_name", key: "id", rows: "ISINs given for securities' names" },
  { name: "planned_payment", key: "id", rows: "planned payments" },
  { name: "planned_payment_skip", key: "planned_payment_id", rows: "planned payments' skips" },
  { name: "planned_payment_match", key: "line_id", rows: "planned occurrences' lines" },
  { name: "planned_payment_refusal", key: "line_id", rows: "lines unlinked from planned payments" },
  {
    name: "planned_payment_amount",
    key: "planned_payment_id",
    rows: "planned payments' earlier amounts",
  },
];

/**
 * The installation's prices (v0.6, #251): no user's, so without a `user_id`, yet granted to
 * `gousset_user`, who reads them (select only) for the ISINs they hold, through a policy of their
 * own; only the app's role writes them.
 */
export const PRICE_TABLES: ReadonlyArray<string> = ["security_price", "security_symbol"];

/**
 * The one column of a user's table the app's own role reaches, outside a user's transaction: the
 * ISINs of every user's securities, which the price job prices (#251). Nothing else of a user's
 * table, nor any other right on it.
 */
export const APP_COLUMNS: ReadonlyArray<string> = ["security.isin SELECT"];

/**
 * The user tables an export leaves out, and why: a file upload is a file on its way in, deleted
 * once imported and within minutes otherwise (#129); its import, once made, is exported.
 */
export const NOT_EXPORTED: ReadonlySet<string> = new Set(["import_upload"]);

/**
 * A merchant's logo (#204) and a bank's (#209) for the seed: a PNG's first bytes, made here, no
 * real picture.
 */
export const SEED_LOGO = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

/** The client the seeded file uploads' grant is for: no test authorizes it, none revokes it. */
const SEED_CLIENT_ID = "gousset-e2e-seed";

/**
 * Every table of the `public` schema the app's own role reaches, outside a user's transaction: what
 * is not one user's data. better-auth's tables (the users, their sessions, the MCP door's clients
 * and tokens), read and written by better-auth for every user, and the installation's settings. A
 * table added later that the app's role reaches must be listed here, or the isolation spec fails.
 * pg-boss's tables, in a schema of their own (`pgboss`), belong to the app's role.
 */
export const SHARED_TABLES: ReadonlyArray<string> = [
  "auth_account",
  "auth_jwks",
  "auth_oauth_access_token",
  "auth_oauth_client",
  "auth_oauth_client_assertion",
  "auth_oauth_client_resource",
  "auth_oauth_consent",
  "auth_oauth_refresh_token",
  "auth_oauth_resource",
  "auth_session",
  "auth_user",
  "auth_verification",
  "installation_settings",
  ...PRICE_TABLES,
];

/** The schema pg-boss keeps its tables in (apps/web/src/jobs/queue.server.ts). */
export const JOBS_SCHEMA = "pgboss";

// A raw query's result, decoded: Drizzle types it as one result or several.
const Keys = Schema.Struct({ rows: Schema.Array(Schema.Struct({ key: Schema.String })) });
const decodeKeys = Schema.decodeUnknownSync(Keys);

/**
 * Keys as one Postgres array, for `= any(…)`: Drizzle would spread a JavaScript array into a list
 * of parameters. Keys are uuids, with no comma.
 */
export function keyArray(keys: ReadonlyArray<string>) {
  return sql`string_to_array(${keys.join(",")}, ',')`;
}

/**
 * The keys of the rows of `table` a transaction sees, among `among` when given, in order; on the
 * app's own handle too, which a user's tables refuse.
 */
export async function keysOf(
  transaction: Pick<UserTransaction, "execute">,
  table: UserTable,
  among?: ReadonlyArray<string>,
): Promise<ReadonlyArray<string>> {
  const where =
    among === undefined
      ? sql``
      : sql` where ${sql.identifier(table.key)}::text = any(${keyArray(among)})`;

  const result = await transaction.execute(
    sql`select ${sql.identifier(table.key)}::text as key from ${sql.identifier(table.name)}${where} order by 1`,
  );

  return decodeKeys(result).rows.map((row) => row.key);
}

/** Runs a statement that returns the keys of the rows it touched. */
export async function touchedKeys(
  transaction: UserTransaction,
  statement: ReturnType<typeof sql>,
): Promise<ReadonlyArray<string>> {
  const result = await transaction.execute(statement);

  return decodeKeys(result).rows.map((row) => row.key);
}

/** The code `attempt` raises to undo a write that Postgres accepted. */
const ROLLED_BACK = "GSRBK";

// Drizzle wraps the driver's error, keeping it as the cause.
const SqlState = Schema.Struct({ code: Schema.String });

const sqlState = Schema.decodeUnknownOption(
  Schema.Union([SqlState, Schema.Struct({ cause: SqlState })]),
);

/** Postgres's code for a failed query, or `UNKNOWN`. */
function codeOf(error: Error): string {
  return Option.match(sqlState(error), {
    onNone: () => "UNKNOWN",
    onSome: (state) => ("cause" in state ? state.cause.code : state.code),
  });
}

const Session = Schema.Struct({
  rows: Schema.Array(Schema.Struct({ role: Schema.String, owner: Schema.String })),
});

const UserRole = Schema.Struct({
  rows: Schema.Array(
    Schema.Struct({
      superuser: Schema.Boolean,
      bypassesRowSecurity: Schema.Boolean,
      logsIn: Schema.Boolean,
    }),
  ),
});

const AppRole = Schema.Struct({
  rows: Schema.Array(
    Schema.Struct({
      role: Schema.String,
      superuser: Schema.Boolean,
      bypassesRowSecurity: Schema.Boolean,
      ownsTables: Schema.Boolean,
    }),
  ),
});

const Isolation = Schema.Struct({
  rows: Schema.Array(
    Schema.Struct({
      rowSecurity: Schema.Boolean,
      forced: Schema.Boolean,
      ownerPolicy: Schema.Boolean,
      granted: Schema.Boolean,
    }),
  ),
});

/**
 * A worker's database reached as the app reaches it: the role it logs in with, and `UserData` for a
 * user's rows. One connection, so that what a transaction leaves on it is what the next one meets.
 * The catalog is read apart, as the harness's own role, which sees every table.
 */
export function openUserData(database: string) {
  const db = drizzle({
    connection: { ...appConnection(databaseUrl(database)), max: 1 },
    relations,
  });

  const catalog = drizzle({ connection: { connectionString: databaseUrl(database), max: 1 } });

  const layer = userDataLayer(db);

  /** The rows of `query` (one `key` each), read as the harness's own role. */
  const keysFromCatalog = async (query: ReturnType<typeof sql>) =>
    decodeKeys(await catalog.execute(query)).rows.map((row) => row.key);

  const transaction = <A>(owner: string, work: (transaction: UserTransaction) => Promise<A>) =>
    Effect.gen(function* () {
      const userData = yield* UserData;

      return yield* userData.transaction(owner, work);
    }).pipe(Effect.provide(layer));

  return {
    /** `UserData` on this database, for the packages' own logic (`@gousset/core`) to run on. */
    layer,

    /** `PriceStore` on the app's own handle, as the price job reaches the prices (#251). */
    prices: databasePriceStore(db),

    /** Runs `work` in a transaction of `owner`'s, as every server function does. */
    asUser: <A>(owner: string, work: (transaction: UserTransaction) => Promise<A>): Promise<A> =>
      Effect.runPromise(transaction(owner, work)),

    /** Postgres's code when it refuses `work` (`42501`, `23503`…), or `accepted`. */
    refusal: <A>(owner: string, work: (transaction: UserTransaction) => Promise<A>) =>
      Effect.runPromise(
        transaction(owner, work).pipe(
          Effect.match({
            onSuccess: () => "accepted",
            onFailure: (failure: QueryFailed) => failure.code,
          }),
        ),
      ),

    /**
     * Postgres's code when it refuses `work`, or `accepted`; either way the transaction is rolled
     * back, so that a rule is tried again and again on the same rows.
     */
    attempt: <A>(owner: string, work: (transaction: UserTransaction) => Promise<A>) =>
      Effect.runPromise(
        transaction(owner, async (each) => {
          await work(each);
          await each.execute(
            sql`do $$ begin raise exception 'rolled back' using errcode = 'GSRBK'; end $$`,
          );
        }).pipe(
          Effect.match({
            onSuccess: () => "accepted",
            onFailure: (failure: QueryFailed) =>
              failure.code === ROLLED_BACK ? "accepted" : failure.code,
          }),
        ),
      ),

    /** The id of the user signed up with this e-mail. */
    async ownerOf(email: string): Promise<string> {
      const [found] = await db
        .select({ id: authUser.id })
        .from(authUser)
        .where(eq(authUser.email, email));

      if (found === undefined) {
        throw new Error(`No user signed up as ${email}.`);
      }

      return found.id;
    },

    /**
     * The id of `owner`'s institution named `name` (#209), made in their own transaction when they
     * have none yet, as `packages/core`'s `institutionIdIn` does for an account's bank: unique
     * `(user_id, name)`, the name compared exactly.
     */
    async institutionId(owner: string, name: string): Promise<string> {
      return Effect.runPromise(
        transaction(owner, async (each) => {
          const [existing] = await each
            .select({ id: institution.id })
            .from(institution)
            .where(eq(institution.name, name));

          if (existing !== undefined) {
            return existing.id;
          }

          const [made] = await each
            .insert(institution)
            .values({ userId: owner, name })
            .returning({ id: institution.id });

          if (made === undefined) {
            throw new Error(`The institution ${name} was not made.`);
          }

          return made.id;
        }),
      );
    },

    /** Whether the default categories of the user of this e-mail are marked as in their language. */
    async defaultsSettled(email: string): Promise<boolean | undefined> {
      const [found] = await db
        .select({ settled: authUser.defaultCategoriesSettled })
        .from(authUser)
        .where(eq(authUser.email, email));

      return found?.settled;
    },

    /**
     * Marks `owner` as a user made before #193, whose merchants made one per town the next boot's
     * merchants job merges, once (`auth_user.merchant_towns_merged`).
     */
    async madeBeforeTowns(owner: string): Promise<void> {
      await db.update(authUser).set({ merchantTownsMerged: false }).where(eq(authUser.id, owner));
    },

    /**
     * Marks `owner` as a user made before #243, whose merchants made from the start of an English
     * card label the next boot's merchants job reads again, once
     * (`auth_user.merchant_card_labels_reread`).
     */
    async madeBeforeCardLabels(owner: string): Promise<void> {
      await db
        .update(authUser)
        .set({ merchantCardLabelsReread: false })
        .where(eq(authUser.id, owner));
    },

    /**
     * Marks `owner` as a user made before #196, whose untouched merchants of a well-known name the
     * next boot's merchants job gives their default category, once
     * (`auth_user.known_merchant_defaults_given`).
     */
    async madeBeforeKnownMerchants(owner: string): Promise<void> {
      await db
        .update(authUser)
        .set({ knownMerchantDefaultsGiven: false })
        .where(eq(authUser.id, owner));
    },

    /**
     * The made-up data of two months, and a CSV profile, as `owner`'s rows, with the merchants of its
     * lines recognised as the app does at boot (the seed writes lines, not merchants). A user who
     * already has accounts is left as they are, profile included.
     */
    seed: (owner: string): Promise<SeedSummary> =>
      Effect.runPromise(
        seedMadeUpData(owner, ["2026-09", "2026-10"], "2026-10-31").pipe(
          Effect.tap((seeded) =>
            Effect.gen(function* () {
              if (seeded.accounts === 0) {
                return;
              }

              const userData = yield* UserData;

              yield* userData.transaction(owner, (each) =>
                each.insert(importProfile).values({
                  userId: owner,
                  name: "Riverside Bank CSV",
                  institution: "Riverside Bank",
                  definition: { version: 1 },
                }),
              );

              yield* recogniseMerchants(owner);

              // A rule of the user's (#25), naming one of their merchants, and that merchant's
              // colour and logo (#204), so that every table holds a row of theirs.
              yield* userData.transaction(owner, async (each) => {
                const [shop] = await each.select({ id: merchant.id }).from(merchant).limit(1);

                if (shop !== undefined) {
                  await each
                    .update(merchant)
                    .set({ color: "teal" })
                    .where(eq(merchant.id, shop.id));
                  await each.insert(merchantLogo).values({
                    merchantId: shop.id,
                    userId: owner,
                    mediaType: "image/png",
                    content: Buffer.from(SEED_LOGO),
                    sha256: createHash("sha256").update(SEED_LOGO).digest("hex"),
                  });
                }

                await each.insert(rule).values({
                  userId: owner,
                  conditions: {
                    kind: "group",
                    combinator: "and",
                    children: [
                      { kind: "rule", field: "label", operator: "contains", value: "MADE-UP" },
                    ],
                  },
                  setMerchantId: shop?.id ?? null,
                  createdFrom: "user",
                });
              });

              // A price entered by hand for one of their securities (#251).
              yield* userData.transaction(owner, async (each) => {
                const [held] = await each.select({ id: security.id }).from(security).limit(1);

                if (held !== undefined) {
                  await each.insert(securityManualPrice).values({
                    userId: owner,
                    securityId: held.id,
                    day: "2026-10-30",
                    price: "101.25",
                  });
                }

                // The ISIN they gave for a security a broker's file names without one (#453).
                await each
                  .insert(securityName)
                  .values({ userId: owner, name: "NORTHWIND WORLD ETF", isin: "XX0000000002" });
              });

              // A bank of the user's (#209), its colour and its logo, so that its tables hold a row
              // of theirs: the made-up accounts are each at their bank already (packages/db's seed),
              // the first by name given its look.
              yield* userData.transaction(owner, async (each) => {
                const [bank] = await each
                  .select({ id: institution.id })
                  .from(institution)
                  .orderBy(institution.name)
                  .limit(1);

                if (bank === undefined) {
                  throw new Error("The seed wrote no bank.");
                }

                await each
                  .update(institution)
                  .set({ color: "teal" })
                  .where(eq(institution.id, bank.id));
                await each.insert(institutionLogo).values({
                  institutionId: bank.id,
                  userId: owner,
                  mediaType: "image/png",
                  content: Buffer.from(SEED_LOGO),
                  sha256: createHash("sha256").update(SEED_LOGO).digest("hex"),
                });
              });

              // A subject of the user's (#37), linked to an account, with an expense attached and
              // another refused as a proposal, paid back by someone (#217) with a line of its own,
              // so that its tables hold rows of theirs too.
              yield* userData.transaction(owner, async (each) => {
                const [van] = await each
                  .insert(subject)
                  .values({ userId: owner, name: "Van", startsOn: "2026-09-01" })
                  .returning({ id: subject.id });

                const [linked] = await each.select({ id: account.id }).from(account).limit(1);

                const expenses = await each
                  .select({ id: entry.id })
                  .from(entry)
                  .where(eq(entry.kind, "expense"))
                  .orderBy(entry.id)
                  .limit(2);

                const [attached, refused] = expenses;

                if (
                  van === undefined ||
                  linked === undefined ||
                  attached === undefined ||
                  refused === undefined
                ) {
                  throw new Error("The seed wrote no account, or fewer than two expenses.");
                }

                await each
                  .insert(subjectAccount)
                  .values({ userId: owner, subjectId: van.id, accountId: linked.id });

                await each
                  .insert(entrySubject)
                  .values({ userId: owner, subjectId: van.id, entryId: attached.id });

                await each
                  .insert(subjectEntryRefused)
                  .values({ userId: owner, subjectId: van.id, entryId: refused.id });

                // A subject of its own, with no expense, and a line of no entry, as a payback line
                // is: discarded, so that it changes no balance nor figure the seed's specs read.
                const [trip] = await each
                  .insert(subject)
                  .values({ userId: owner, name: "Work trip", paybackFrom: "Example Fleet Ltd" })
                  .returning({ id: subject.id });

                const [payback] = await each
                  .insert(statementLine)
                  .values({
                    userId: owner,
                    accountId: linked.id,
                    source: "manual",
                    state: "discarded",
                    bookedOn: "2026-10-20",
                    amountMinor: 4200,
                    label: "VIR EXAMPLE FLEET LTD EXPENSES",
                  })
                  .returning({ id: statementLine.id });

                if (trip === undefined || payback === undefined) {
                  throw new Error("The paid-back subject or its line was not made.");
                }

                await each
                  .insert(subjectPayback)
                  .values({ userId: owner, subjectId: trip.id, lineId: payback.id });

                // A loan's row (#295), on the subject of its own: its row alone, which the
                // isolation spec tries every rule on; the database leaves the account's kind to
                // packages/core.
                await each
                  .insert(subjectLoan)
                  .values({ userId: owner, subjectId: trip.id, accountId: linked.id });
              });

              // A receipt's row on a line (#217): its row alone, no file on disk; the receipts'
              // spec attaches real files through the app.
              yield* userData.transaction(owner, async (each) => {
                const [line] = await each
                  .select({ id: statementLine.id })
                  .from(statementLine)
                  .orderBy(statementLine.id)
                  .limit(1);

                if (line === undefined) {
                  throw new Error("The seed wrote no line.");
                }

                await each.insert(lineAttachment).values({
                  userId: owner,
                  lineId: line.id,
                  fileName: "seeded-receipt.pdf",
                  mediaType: "application/pdf",
                  size: 1024,
                  storedName: randomUUID(),
                });
              });

              // An instalment plan the user marked (#269), on a fuel expense: its amounts vary, so
              // that no series the seed's specs read starts or ends with it.
              yield* userData.transaction(owner, async (each) => {
                const [fuel] = await each
                  .select({ id: entry.id })
                  .from(entry)
                  .innerJoin(entryPart, eq(entryPart.entryId, entry.id))
                  .innerJoin(statementLine, eq(statementLine.id, entryPart.lineId))
                  .where(
                    and(
                      eq(entry.kind, "expense"),
                      eq(statementLine.label, "CB FUELSTOP 0412 RIVERTON"),
                    ),
                  )
                  .orderBy(entry.id)
                  .limit(1);

                if (fuel === undefined) {
                  throw new Error("The seed wrote no fuel expense.");
                }

                await each
                  .insert(instalmentPlan)
                  .values({ userId: owner, firstEntryId: fuel.id, count: 2 });
              });

              // An instalment of a loan's schedule (#286), on an account that is no loan, so that
              // no balance reads it and no line is matched to it: its odd amounts pay nothing.
              yield* userData.transaction(owner, async (each) => {
                const [first] = await each
                  .select({ id: account.id })
                  .from(account)
                  .orderBy(account.id)
                  .limit(1);

                if (first === undefined) {
                  throw new Error("The seed wrote no account.");
                }

                await each.insert(loanInstalment).values({
                  userId: owner,
                  accountId: first.id,
                  dueOn: "2026-10-10",
                  interestMinor: 1234,
                  insuranceMinor: 0,
                  capitalMinor: 5678,
                  capitalLeftMinor: 94_322,
                });
              });

              // A planned payment (#278), one of #277's invented four, an occurrence of it the user
              // skipped, the line that paid another and a line unlinked from it (#279), and an
              // earlier amount (#449): rows alone, which no figure reads. The lists of lines do read
              // the link (#454): the first line, September's salary, says it paid the phone.
              yield* userData.transaction(owner, async (each) => {
                const [first] = await each
                  .select({ id: account.id })
                  .from(account)
                  .orderBy(account.id)
                  .limit(1);

                if (first === undefined) {
                  throw new Error("The seed wrote no account.");
                }

                const [phone] = await each
                  .insert(plannedPayment)
                  .values({
                    userId: owner,
                    name: "Phone - Mobileco",
                    accountId: first.id,
                    kind: "expense",
                    amountMinor: 999,
                    rhythm: "monthly",
                    startsOn: "2026-01-01",
                  })
                  .returning({ id: plannedPayment.id });

                if (phone === undefined) {
                  throw new Error("The planned payment was not made.");
                }

                await each
                  .insert(plannedPaymentSkip)
                  .values({ userId: owner, plannedPaymentId: phone.id, occursOn: "2026-08-01" });

                // Its earlier amount (#449): 7.99 until 2026-02-01.
                await each.insert(plannedPaymentAmount).values({
                  userId: owner,
                  plannedPaymentId: phone.id,
                  replacedOn: "2026-02-01",
                  amountMinor: 799,
                });

                const [paid, unlinked] = await each
                  .select({ id: statementLine.id })
                  .from(statementLine)
                  .orderBy(statementLine.id)
                  .limit(2);

                if (paid === undefined || unlinked === undefined) {
                  throw new Error("The seed wrote fewer than two lines.");
                }

                await each.insert(plannedPaymentMatch).values({
                  userId: owner,
                  plannedPaymentId: phone.id,
                  occursOn: "2026-03-01",
                  lineId: paid.id,
                });

                await each.insert(plannedPaymentRefusal).values({
                  userId: owner,
                  plannedPaymentId: phone.id,
                  lineId: unlinked.id,
                });
              });
            }),
          ),
          Effect.provide(layer),
        ),
      ),

    /**
     * A file upload of `owner`'s, far from its expiry, for a grant of a client of its own, unless
     * they have one already. The grant is listed among the user's connected clients: a spec that
     * seeds it forgets it when it ends (`forgetFileUploads`), so that other specs of the worker
     * see the user's clients as they left them.
     */
    seedFileUpload: async (owner: string): Promise<void> => {
      const uploads = await Effect.runPromise(
        transaction(owner, (each) => each.select({ id: importUpload.id }).from(importUpload)),
      );

      if (uploads.length > 0) {
        return;
      }

      const now = new Date();
      const grantId = randomUUID();

      await db
        .insert(authOauthClient)
        .values({
          id: randomUUID(),
          clientId: SEED_CLIENT_ID,
          name: "Seeded uploads",
          redirectUris: ["http://127.0.0.1:47213/seed/callback"],
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: authOauthClient.clientId });

      await db.insert(authOauthConsent).values({
        id: grantId,
        clientId: SEED_CLIENT_ID,
        userId: owner,
        scopes: ["read", "write"],
        createdAt: now,
        updatedAt: now,
      });

      await Effect.runPromise(
        transaction(owner, (each) =>
          each.insert(importUpload).values({
            userId: owner,
            grantId,
            secretSha256: "0".repeat(64),
            fileName: "seeded.ofx",
            size: 1,
            parts: 1,
            expiresAt: new Date("2099-01-01T00:00:00.000Z"),
          }),
        ),
      );
    },

    /** Forgets the grant `seedFileUpload` made for `owner`, and its file uploads with it. */
    forgetFileUploads: async (owner: string): Promise<void> => {
      await db
        .delete(authOauthConsent)
        .where(
          and(eq(authOauthConsent.userId, owner), eq(authOauthConsent.clientId, SEED_CLIENT_ID)),
        );
    },

    /**
     * Postgres's code when it refuses `work` run on the app's own handle, outside any user's
     * transaction, or `accepted`.
     */
    outside: async <A>(work: (app: typeof db) => Promise<A>): Promise<string> => {
      try {
        await work(db);

        return "accepted";
      } catch (error) {
        if (!(error instanceof Error)) {
          throw error;
        }

        return codeOf(error);
      }
    },

    /** The role the app logs in with, and what it may do beyond its grants. */
    async appRole() {
      const result = await db.execute(sql`
        select r.rolname::text as role, r.rolsuper as "superuser",
          r.rolbypassrls as "bypassesRowSecurity",
          exists (
            select 1 from pg_class c
            where c.relnamespace = 'public'::regnamespace and c.relowner = r.oid
          ) as "ownsTables"
        from pg_roles r where r.rolname = current_user`);

      return Schema.decodeUnknownSync(AppRole)(result).rows;
    },

    /**
     * Every table, view or sequence of the database `role` holds any privilege on, its own or a
     * column's, as `schema.name`: what it reaches, whatever the table holds.
     */
    async reachableTables(
      role: typeof APP_ROLE | typeof USER_ROLE,
    ): Promise<ReadonlyArray<string>> {
      const result = await catalog.execute(sql`
        select format('%s.%s', n.nspname, c.relname) as key
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
          and n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')
          and (
            has_table_privilege(${role}, c.oid, 'SELECT')
            or has_table_privilege(${role}, c.oid, 'INSERT')
            or has_table_privilege(${role}, c.oid, 'UPDATE')
            or has_table_privilege(${role}, c.oid, 'DELETE')
            or has_table_privilege(${role}, c.oid, 'TRUNCATE')
            or has_table_privilege(${role}, c.oid, 'REFERENCES')
            or has_table_privilege(${role}, c.oid, 'TRIGGER')
            or (c.relkind <> 'S' and has_any_column_privilege(${role}, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
          )
        order by 1`);

      return decodeKeys(result).rows.map((row) => row.key);
    },

    /** The role and the user a plain query of the app's meets on the connection. */
    async session() {
      const result = await db.execute(
        sql`select current_user::text as role, coalesce(current_setting('gousset.user_id', true), '') as owner`,
      );

      return Schema.decodeUnknownSync(Session)(result).rows;
    },

    /** Every table of the database's public schema that has a `user_id`, but better-auth's. */
    async tablesWithOwner(): Promise<ReadonlyArray<string>> {
      const result = await catalog.execute(sql`
        select c.table_name::text as key
        from information_schema.columns c
        join information_schema.tables t using (table_schema, table_name)
        where c.table_schema = 'public' and c.column_name = 'user_id'
          and t.table_type = 'BASE TABLE' and c.table_name not like 'auth\\_%'
        order by 1`);

      return decodeKeys(result).rows.map((row) => row.key);
    },

    /** The columns of a table of the public schema, in their order. */
    async columnsOf(table: string): Promise<ReadonlyArray<string>> {
      const result = await catalog.execute(sql`
        select column_name::text as key from information_schema.columns
        where table_schema = 'public' and table_name = ${table}
        order by ordinal_position`);

      return decodeKeys(result).rows.map((row) => row.key);
    },

    /**
     * Deletes a user as the harness's own role, the tables' owner: Gousset has no route for it, and
     * the deletion cascades into every table of theirs, as docs/data-model.md says it must.
     */
    async deleteUser(id: string): Promise<void> {
      await catalog.delete(authUser).where(eq(authUser.id, id));
    },

    /** The rights `role` holds on a table of the public schema, of its own and not a column's. */
    privilegesOn: (role: typeof APP_ROLE | typeof USER_ROLE, table: string) =>
      keysFromCatalog(sql`
        select p as key
        from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
        where has_table_privilege(${role}, format('public.%I', ${table}::text)::regclass, p)
        order by 1`),

    /**
     * The rights `role` holds on single columns of the public schema's tables, as
     * `<table>.<column> <right>`, where it holds no right on the whole table.
     */
    columnPrivileges: (role: typeof APP_ROLE | typeof USER_ROLE) =>
      keysFromCatalog(sql`
        select format('%s.%s %s', c.relname, a.attname, p) as key
        from pg_class c
        join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
        cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) p
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
          and has_column_privilege(${role}, c.oid, a.attnum, p)
          and not has_table_privilege(${role}, c.oid, p)
        order by 1`),

    /** A table's policies, as `<name> <command> <roles>`. */
    policiesOf: (table: string) =>
      keysFromCatalog(sql`
        select format('%s %s %s', policyname, cmd, array_to_string(roles, ',')) as key
        from pg_policies where schemaname = 'public' and tablename = ${table}
        order by 1`),

    /** Whether a table has row-level security on and forced, as `on forced`, `on`, or `off`. */
    rowSecurityOf: (table: string) =>
      keysFromCatalog(sql`
        select case when c.relrowsecurity and c.relforcerowsecurity then 'on forced'
          when c.relrowsecurity then 'on' else 'off' end as key
        from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relname = ${table}`),

    /** What `gousset_user` may do beyond its grants: nothing, or row-level security means nothing. */
    async userRole() {
      const result = await catalog.execute(sql`
        select rolsuper as "superuser", rolbypassrls as "bypassesRowSecurity", rolcanlogin as "logsIn"
        from pg_roles where rolname = 'gousset_user'`);

      return Schema.decodeUnknownSync(UserRole)(result).rows;
    },

    /**
     * Whether a table has row-level security on, forced on its owner too, the owner's policy, and
     * `gousset_user`'s grants.
     */
    async isolationOf(table: string) {
      const result = await catalog.execute(sql`
        select
          c.relrowsecurity as "rowSecurity",
          c.relforcerowsecurity as "forced",
          exists (
            select 1 from pg_policies p
            where p.schemaname = 'public' and p.tablename = ${table} and p.cmd = 'ALL'
              and p.qual = '(user_id = current_setting(''gousset.user_id''::text, true))'
              and p.with_check = '(user_id = current_setting(''gousset.user_id''::text, true))'
          ) as "ownerPolicy",
          -- Several privileges in one call answer whether any is held: each is asked apart.
          (has_table_privilege('gousset_user', c.oid, 'SELECT')
            and has_table_privilege('gousset_user', c.oid, 'INSERT')
            and has_table_privilege('gousset_user', c.oid, 'UPDATE')
            and has_table_privilege('gousset_user', c.oid, 'DELETE')) as "granted"
        from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relname = ${table}`);

      return Schema.decodeUnknownSync(Isolation)(result).rows;
    },

    close: async () => {
      await db.$client.end();
      await catalog.$client.end();
    },
  };
}
