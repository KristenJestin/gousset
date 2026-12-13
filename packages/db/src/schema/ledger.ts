import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  bytea,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { authOauthConsent, authUser } from "./auth";

// A user's money: accounts, their balances and lines, the imports that read them and the CSV
// profiles that read a bank's files (docs/data-model.md, v0.2).
//
// Every table carries `user_id` and keeps its rows apart with row-level security: one policy per
// table, for every command, lets a transaction see and write only the rows of the user it was
// opened for (`gousset.user_id`, set by `UserData`, ./user-data.ts). The role that policy binds,
// `gousset_user`, its grants, and the optional references cleared with their own column
// (`on delete set null (<column>)`, which Drizzle cannot write) live in the custom migration
// `*_user_data_isolation`, which regenerating this schema never drops.

/** Gousset's own ids: ordered by creation, revealing neither counts nor order of other users. */
const id = () =>
  uuid("id")
    .primaryKey()
    .default(sql`uuidv7()`);

/** The owner of a row; deleting the user deletes their data. */
const owner = () =>
  text("user_id")
    .notNull()
    .references(() => authUser.id, { onDelete: "cascade" });

const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();

const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull();

/** An amount in minor units of the account's currency, exact up to 2⁵³. */
const minor = (name: string) => bigint(name, { mode: "number" });

/** A day of a bank's calendar, `YYYY-MM-DD`, with no time and no time zone. */
const day = (name: string) => date(name, { mode: "string" });

/**
 * A transaction opened for a user sees and writes that user's rows only. With no user set, the
 * setting is empty and no row matches: it fails closed.
 */
const ownRowsOnly = (table: string) =>
  pgPolicy(`${table}_own_rows_only`, {
    as: "permissive",
    for: "all",
    using: sql`"user_id" = current_setting('gousset.user_id', true)`,
    withCheck: sql`"user_id" = current_setting('gousset.user_id', true)`,
  });

export const accountKind = pgEnum("account_kind", [
  "current",
  "savings",
  "card",
  "investment",
  "loan",
  "benefit",
]);

export const accountEnvelope = pgEnum("account_envelope", [
  "pea",
  "life_insurance",
  "livret_a",
  "other",
  // Added by #530: a retirement savings plan (plan d'épargne retraite).
  "per",
]);

export const accountMode = pgEnum("account_mode", ["lines", "balance"]);

export const creditOrder = pgEnum("credit_order", ["oldest_first", "expiring_first"]);

export const balanceSource = pgEnum("balance_source", ["statement", "noted"]);

export const lineSource = pgEnum("line_source", ["import", "manual", "balance", "counterpart"]);

export const lineState = pgEnum("line_state", ["counted", "held", "discarded"]);

/** Whether the monthly review still lists a line (v0.3): until the user, or a sure rule, says. */
export const reviewState = pgEnum("review_state", ["to_review", "done"]);

export const importFormat = pgEnum("import_format", [
  "ofx",
  "qfx",
  "qif",
  "camt053",
  "mt940",
  "csv",
]);

export const importStatus = pgEnum("import_status", [
  "queued",
  "reading",
  "waiting",
  "saving",
  "done",
  "failed",
  "undone",
]);

export const importProfileKind = pgEnum("import_profile_kind", ["statement", "operations"]);

// v0.3, Classify (#23): what happened, outside the line. A category's kind is the entry's own enum,
// since a foreign key compares the two.
export const entryKind = pgEnum("entry_kind", ["expense", "income"]);

export const benchmarkMode = pgEnum("benchmark_mode", ["automatic", "fixed", "none"]);

// `default`: put in its kind's fallback category by the import, the backfill or sign-up, nothing
// decided yet; `rule`: by a rule (#25); `user`: by the user, which no rule overwrites unasked.
export const classifiedBy = pgEnum("classified_by", ["default", "rule", "user"]);

export const entryPartRole = pgEnum("entry_part_role", ["payment", "refund"]);

/** Where a rule comes from (#25): proposed by a correction of a line, or written from its screen. */
export const ruleOrigin = pgEnum("rule_origin", ["correction", "user"]);

/**
 * The operation a category takes the lines of (#194): a loan's instalment, a fee, interest, read
 * from a label's prefix (packages/core, `merchants/operations.ts`), whose lines name no merchant.
 */
export const categoryOperation = pgEnum("category_operation", ["loan", "fee", "interest"]);

/**
 * A bank, broker or issuer of the user's (#209), which accounts are at: a name, and a look as a
 * merchant's (#204). packages/core makes one when an account names a bank no institution has the
 * name of, or in the settings; Gousset never fetches one.
 */
export const institution = pgTable.withRLS(
  "institution",
  {
    id: id(),
    userId: owner(),
    // Unique per user, compared exactly: "Northbank" and "NorthBank" are two institutions, which
    // the user merges.
    name: text("name").notNull(),
    // The key of a colour of the palette its avatar is drawn on (packages/core, `look.ts`); null
    // for the automatic one, which its name chooses, as a merchant's.
    color: text("color"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("institution_user_id_id_key").on(table.userId, table.id),
    unique("institution_user_id_name_key").on(table.userId, table.name),
    ownRowsOnly("institution"),
  ],
);

/**
 * A logo the user uploaded for an institution (#209), one per institution, kept as a merchant's is
 * (`merchant_logo`): in the database, PNG, JPEG or WebP as packages/core recognises them by their
 * bytes, 256 KiB at most.
 */
export const institutionLogo = pgTable.withRLS(
  "institution_logo",
  {
    institutionId: uuid("institution_id").primaryKey(),
    userId: owner(),
    mediaType: text("media_type").notNull(),
    content: bytea("content").notNull(),
    // Its SHA-256 in hexadecimal: the start of it versions the logo's address.
    sha256: text("sha256").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      name: "institution_logo_institution_fk",
      columns: [table.userId, table.institutionId],
      foreignColumns: [institution.userId, institution.id],
    }).onDelete("cascade"),
    check(
      "institution_logo_media_type",
      sql`${table.mediaType} in ('image/png', 'image/jpeg', 'image/webp')`,
    ),
    check(
      "institution_logo_size",
      // 256 KiB, packages/core's `LOGO_MAX_BYTES`, as a merchant's logo.
      sql`octet_length(${table.content}) between 1 and 262144`,
    ),
    ownRowsOnly("institution_logo"),
  ],
);

/** One account the user follows, of every kind. */
export const account = pgTable.withRLS(
  "account",
  {
    id: id(),
    userId: owner(),
    name: text("name").notNull(),
    kind: accountKind("kind").notNull(),
    envelope: accountEnvelope("envelope"),
    // The bank as text, before institutions (#209): copied into `institution` by its migration,
    // read and written by nothing since. The next version drops it (docs/data-model.md,
    // "Migrations": a destructive change takes two releases).
    institution: text("institution"),
    // ISO 4217; fixed once the account has a line.
    currency: text("currency").notNull(),
    mode: accountMode("mode").default("lines").notNull(),
    openingBalanceMinor: minor("opening_balance_minor").default(0).notNull(),
    openedOn: day("opened_on"),
    closedOn: day("closed_on"),
    // How a statement names the account (CAMT and MT940 an IBAN, OFX a number). The IBAN is upper
    // case without spaces. The number is not unique: an OFX `ACCTID` is unique only with its
    // `BANKID`, and a file whose number matches several accounts waits for the user's choice.
    iban: text("iban"),
    number: text("number"),
    // A deferred-debit card: the current account it is debited from. Its foreign key, cleared on
    // its own when that account is deleted, is in the custom migration.
    settlesIntoAccountId: uuid("settles_into_account_id"),
    // Read for a benefit account only.
    creditOrder: creditOrder("credit_order").default("oldest_first").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    // Added by v0.3 (#31), after the others: the category a balance-mode account's movement goes
    // to. Its key (`on delete set null (balance_category_id)`, which Drizzle cannot write) is in the
    // custom migration `*_balance_lines_keys`.
    balanceCategoryId: uuid("balance_category_id"),
    // Read for a benefit account only (#28): how many days after its own line the issuer charges
    // the rest of a purchase to a linked bank card, and the most the card pays a day, when known.
    topUpDays: integer("top_up_days").default(3).notNull(),
    topUpCapMinor: minor("top_up_cap_minor"),
    // Read for a benefit account only (#215): the other names its issuer goes by on bank lines (a
    // brand of it), each looked for as the institution is.
    issuerAliases: text("issuer_aliases").array().default([]).notNull(),
    // Added with the institutions (#209): the bank, broker or issuer the account is at; null for
    // none. Its key (`on delete set null (institution_id)`, which Drizzle cannot write) is in the
    // custom migration `*_institutions_isolation`.
    institutionId: uuid("institution_id"),
    // Added by v0.6 (#253): the envelope's own values, filled from its rules when it is chosen and
    // changed by the user when the law changes; the name of an envelope of the user's (`other`).
    contributionCapMinor: minor("contribution_cap_minor"),
    envelopeKeyDate: day("envelope_key_date"),
    envelopeName: text("envelope_name"),
    // Added by v0.6.1 (#396), read for a loan only: what was borrowed, as the user enters it, null
    // when unknown; and whether its schedule starts mid-loan (its first row not the first
    // instalment), set with the schedule, so that the capital its first row starts from is never
    // named borrowed.
    borrowedMinor: minor("borrowed_minor"),
    scheduleStartsMidLoan: boolean("schedule_starts_mid_loan").default(false).notNull(),
  },
  (table) => [
    unique("account_user_id_id_key").on(table.userId, table.id),
    check("account_top_up_days_range", sql`${table.topUpDays} between 0 and 7`),
    check("account_top_up_cap_positive", sql`${table.topUpCapMinor} > 0`),
    check("account_contribution_cap_positive", sql`${table.contributionCapMinor} > 0`),
    check("account_borrowed_positive", sql`${table.borrowedMinor} > 0`),
    check(
      "account_envelope_values_need_one",
      sql`${table.envelope} is not null
        or (${table.contributionCapMinor} is null and ${table.envelopeKeyDate} is null)`,
    ),
    check(
      "account_envelope_name_of_other",
      sql`${table.envelopeName} is null or ${table.envelope} = 'other'`,
    ),
    // A merge of categories moves it, and a deleted category clears it.
    index("account_balance_category_id_idx").on(table.balanceCategoryId),
    unique("account_user_id_iban_key").on(table.userId, table.iban),
    check("account_currency_iso_4217", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    // One written form, so that the unique key compares like with like.
    check("account_iban_format", sql`${table.iban} ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$'`),
    check(
      "account_only_a_card_settles",
      sql`${table.settlesIntoAccountId} is null or ${table.kind} = 'card'`,
    ),
    ownRowsOnly("account"),
  ],
);

/** A CSV profile: how to read one bank's or broker's files. Its `definition` is packages/import's. */
export const importProfile = pgTable.withRLS(
  "import_profile",
  {
    id: id(),
    userId: owner(),
    name: text("name").notNull(),
    institution: text("institution"),
    kind: importProfileKind("kind").default("statement").notNull(),
    definition: jsonb("definition").notNull(),
    // The file's header row, normalised, to recognise a file the profile reads.
    header: text("header"),
    // Added by #258: a copy of a profile of the library keeps its key, the version it was copied
    // from, and the definition as copied, against which a change of the user's is told (compared,
    // never dated).
    libraryKey: text("library_key"),
    libraryVersion: integer("library_version"),
    libraryDefinition: jsonb("library_definition"),
    // The version it was brought up to date from on its own, until the screen or the MCP door says
    // so.
    libraryUpdatedFrom: integer("library_updated_from"),
    // The library's newer version the user chose not to take for his changed copy: not said again.
    libraryKeptVersion: integer("library_kept_version"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("import_profile_user_id_id_key").on(table.userId, table.id),
    check(
      "import_profile_library_whole",
      sql`(${table.libraryKey} is null) = (${table.libraryVersion} is null) and (${table.libraryKey} is null) = (${table.libraryDefinition} is null)`,
    ),
    check(
      "import_profile_library_notes",
      sql`${table.libraryKey} is not null or (${table.libraryUpdatedFrom} is null and ${table.libraryKeptVersion} is null)`,
    ),
    ownRowsOnly("import_profile"),
  ],
);

/** One file dropped, from upload to summary. */
export const statementImport = pgTable.withRLS(
  "import",
  {
    id: id(),
    userId: owner(),
    // Null until the account is recognised or chosen.
    accountId: uuid("account_id"),
    // As dropped, for the user only: never in a log nor in telemetry.
    fileName: text("file_name").notNull(),
    fileSha256: text("file_sha256").notNull(),
    format: importFormat("format").notNull(),
    // One of the user's CSV profiles (its foreign key is in the custom migration), or one of the
    // library read without being taken, by its key: the keys of the profiles shipped until 0.6,
    // which the library keeps (#258).
    profileId: uuid("profile_id"),
    shippedProfile: text("shipped_profile"),
    status: importStatus("status").default("queued").notNull(),
    periodFrom: day("period_from"),
    periodTo: day("period_to"),
    linesRead: integer("lines_read").default(0).notNull(),
    linesAdded: integer("lines_added").default(0).notNull(),
    linesDuplicate: integer("lines_duplicate").default(0).notNull(),
    linesHeld: integer("lines_held").default(0).notNull(),
    // The file stated a balance of zero that the account's lines contradict on its day: it looked
    // empty and was not recorded (#130).
    balanceIgnored: boolean("balance_ignored").default(false).notNull(),
    // Why it failed, as a code; never the file's content.
    errorCode: text("error_code"),
    // The pg-boss job that runs it, so that the import screen follows it again after a reload. No
    // foreign key: pg-boss keeps its tables in a schema of its own, and purges old jobs.
    jobId: uuid("job_id"),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    // The other account that had the file's IBAN already, when the account named kept none (#458).
    // Its key (`on delete set null (iban_held_by_account_id)`, which Drizzle cannot write) is in
    // the custom migration `*_import_iban_held_by_key`.
    ibanHeldByAccountId: uuid("iban_held_by_account_id"),
    // The names of the securities a broker's file gives without an ISIN that the user has not
    // named yet (#453), in the file's order: the import waits for their ISINs. Null otherwise.
    securityNamesAsked: text("security_names_asked").array(),
  },
  (table) => [
    unique("import_user_id_id_key").on(table.userId, table.id),
    foreignKey({
      name: "import_account_fk",
      columns: [table.userId, table.accountId],
      foreignColumns: [account.userId, account.id],
    }).onDelete("cascade"),
    index("import_account_id_idx").on(table.accountId),
    index("import_iban_held_by_account_id_idx").on(table.ibanHeldByAccountId),
    index("import_user_id_file_sha256_idx").on(table.userId, table.fileSha256),
    check("import_one_profile", sql`${table.profileId} is null or ${table.shippedProfile} is null`),
    ownRowsOnly("import"),
  ],
);

/** An import's file, apart so that listing imports never reads it; deleted when undone. */
export const importFile = pgTable.withRLS(
  "import_file",
  {
    importId: uuid("import_id").notNull(),
    userId: owner(),
    content: bytea("content").notNull(),
  },
  (table) => [
    primaryKey({ name: "import_file_pkey", columns: [table.importId] }),
    foreignKey({
      name: "import_file_import_fk",
      columns: [table.userId, table.importId],
      foreignColumns: [statementImport.userId, statementImport.id],
    }).onDelete("cascade"),
    ownRowsOnly("import_file"),
  ],
);

/**
 * A statement file on its way in from an agent's shell (#129): `imports` `create_upload` makes it,
 * the upload address fills it, in one part or several, and `imports` `upload` imports it once,
 * deleting it in the same transaction. Expired, it is deleted by the sweep job.
 */
export const importUpload = pgTable.withRLS(
  "import_upload",
  {
    id: id(),
    userId: owner(),
    // The MCP grant that made it: only that grant fills or imports it, and revoking the client,
    // a ban or a new password (each deletes the grant) deletes it at once.
    grantId: text("grant_id")
      .notNull()
      .references(() => authOauthConsent.id, { onDelete: "cascade" }),
    // The SHA-256 of the upload address's secret, in hexadecimal: the secret is never kept.
    secretSha256: text("secret_sha256").notNull(),
    // As the agent named it, for the user only: never in a log nor in telemetry.
    fileName: text("file_name").notNull(),
    // The size the agent declared, in bytes: the parts must add up to it exactly.
    size: integer("size").notNull(),
    parts: integer("parts").notNull(),
    partsReceived: integer("parts_received").default(0).notNull(),
    // The parts received, one after the other.
    content: bytea("content")
      .default(sql`''::bytea`)
      .notNull(),
    accountId: uuid("account_id"),
    format: importFormat("format"),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: "import_upload_account_fk",
      columns: [table.userId, table.accountId],
      foreignColumns: [account.userId, account.id],
    }).onDelete("cascade"),
    index("import_upload_grant_id_idx").on(table.grantId),
    check("import_upload_size", sql`${table.size} > 0`),
    check(
      "import_upload_parts",
      sql`${table.parts} > 0 and ${table.partsReceived} between 0 and ${table.parts}`,
    ),
    check("import_upload_content_size", sql`octet_length(${table.content}) <= ${table.size}`),
    ownRowsOnly("import_upload"),
  ],
);

/** A balance given for a day, at the end of that day, by a statement or by the user. */
export const accountBalance = pgTable.withRLS(
  "account_balance",
  {
    id: id(),
    userId: owner(),
    accountId: uuid("account_id").notNull(),
    day: day("day").notNull(),
    balanceMinor: minor("balance_minor").notNull(),
    source: balanceSource("source").notNull(),
    // The import it was read from, for a statement's balance.
    importId: uuid("import_id"),
    // Added by v0.6 (#253): a noted value of the account's cash alone (a life insurance's euro
    // fund), on an investment account kept by its lines; what is noted otherwise is the balance.
    cashOnly: boolean("cash_only").default(false).notNull(),
  },
  (table) => [
    // What a line made from a noted balance points to (v0.3, #31).
    unique("account_balance_user_id_id_key").on(table.userId, table.id),
    foreignKey({
      name: "account_balance_account_fk",
      columns: [table.userId, table.accountId],
      foreignColumns: [account.userId, account.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "account_balance_import_fk",
      columns: [table.userId, table.importId],
      foreignColumns: [statementImport.userId, statementImport.id],
    }).onDelete("cascade"),
    index("account_balance_account_id_day_idx").on(table.accountId, table.day),
    index("account_balance_import_id_idx").on(table.importId),
    // One noted balance a day: balance mode makes one line from each noted balance and the one
    // before it, which two on a day would leave ambiguous. A value of the cash alone (#253) is of
    // another sort, read in the other mode only: one of each a day (the custom migration
    // `*_envelopes_noted_a_day` changed the index).
    uniqueIndex("account_balance_one_noted_a_day")
      .on(table.accountId, table.day, table.cashOnly)
      .where(sql`${table.source} = 'noted'`),
    check(
      "account_balance_statement_has_import",
      sql`(${table.source} = 'statement') = (${table.importId} is not null)`,
    ),
    check(
      "account_balance_cash_only_noted",
      sql`not ${table.cashOnly} or ${table.source} = 'noted'`,
    ),
    ownRowsOnly("account_balance"),
  ],
);

/** One line of an account, as the bank wrote it; what it is, v0.3's tables say. */
export const statementLine = pgTable.withRLS(
  "statement_line",
  {
    id: id(),
    userId: owner(),
    accountId: uuid("account_id").notNull(),
    // The import that read it; null for a line entered or made by the app.
    importId: uuid("import_id"),
    source: lineSource("source").notNull(),
    state: lineState("state").default("counted").notNull(),
    bookedOn: day("booked_on").notNull(),
    valueOn: day("value_on"),
    amountMinor: minor("amount_minor").notNull(),
    originalAmountMinor: minor("original_amount_minor"),
    originalCurrency: text("original_currency"),
    label: text("label").notNull(),
    memo: text("memo"),
    counterpartyName: text("counterparty_name"),
    counterpartyIban: text("counterparty_iban"),
    // The bank's own reference, unique or not: OFX's and QFX's FITID, QIF's N, CAMT.053's
    // `Ntry/AcctSvcrRef` (never `NtryRef`), MT940's references.
    bankId: text("bank_id"),
    dedupKey: text("dedup_key"),
    // A held line: the line it looks like. Its foreign key, cleared on its own when that line is
    // deleted, is in the custom migration.
    duplicateOfLineId: uuid("duplicate_of_line_id"),
    expiresOn: day("expires_on"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    // Added by v0.3 (#26), after the others: every line of v0.2 starts to review, which it is.
    reviewState: reviewState("review_state").default("to_review").notNull(),
    // The user said this line is no transfer (unpaired it): the automatic pairing leaves it alone
    // until the user pairs it by hand (#26).
    transferRefused: boolean("transfer_refused").default(false).notNull(),
    // A line made from a noted balance (#31): the balance it was made from, which it goes with.
    balanceId: uuid("balance_id"),
    // The user took this line out of an expense of several lines (#28): the automatic matching of
    // top-ups leaves it alone until the user links it by hand.
    linkRefused: boolean("link_refused").default(false).notNull(),
    // The user said this line coming back is no refund (#208): it is an ordinary income, never
    // proposed as a refund again, until the user links it by hand.
    refundRefused: boolean("refund_refused").default(false).notNull(),
    // The reader said its label names no one but says what the line is (PayPal's `General Card
    // Deposit`, #290): recognition makes no merchant of it. False for every line read before.
    namesNoOne: boolean("names_no_one").default(false).notNull(),
    // The user's own words on this bank line (#457), trimmed; null for none.
    note: text("note"),
  },
  (table) => [
    unique("statement_line_user_id_id_key").on(table.userId, table.id),
    // Decides what an import adds: it inserts with `on conflict do nothing`.
    unique("statement_line_account_id_dedup_key_key").on(table.accountId, table.dedupKey),
    foreignKey({
      name: "statement_line_account_fk",
      columns: [table.userId, table.accountId],
      foreignColumns: [account.userId, account.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "statement_line_import_fk",
      columns: [table.userId, table.importId],
      foreignColumns: [statementImport.userId, statementImport.id],
    }).onDelete("cascade"),
    // One line per noted balance, deleted with it.
    unique("statement_line_balance_id_key").on(table.balanceId),
    foreignKey({
      name: "statement_line_balance_fk",
      columns: [table.userId, table.balanceId],
      foreignColumns: [accountBalance.userId, accountBalance.id],
    }).onDelete("cascade"),
    check(
      "statement_line_balance_has_balance",
      sql`(${table.source} = 'balance') = (${table.balanceId} is not null)`,
    ),
    // Lines are ordered by booking date, then by id.
    index("statement_line_account_id_booked_on_id_idx").on(
      table.accountId,
      table.bookedOn,
      table.id,
    ),
    // Every line of every account in order, as the operations page lists them (#21).
    index("statement_line_user_id_booked_on_id_idx").on(table.userId, table.bookedOn, table.id),
    index("statement_line_import_id_idx").on(table.importId),
    index("statement_line_duplicate_of_line_id_idx").on(table.duplicateOfLineId),
    check(
      "statement_line_imported_has_import",
      sql`(${table.source} = 'import') = (${table.importId} is not null)`,
    ),
    // Every imported line takes part in deduplication.
    check(
      "statement_line_imported_has_dedup_key",
      sql`(${table.source} = 'import') = (${table.dedupKey} is not null)`,
    ),
    check(
      "statement_line_original_amount_and_currency",
      sql`(${table.originalAmountMinor} is null) = (${table.originalCurrency} is null)`,
    ),
    check(
      "statement_line_original_currency_iso_4217",
      sql`${table.originalCurrency} ~ '^[A-Z]{3}$'`,
    ),
    check("statement_line_note_length", sql`char_length(${table.note}) between 1 and 500`),
    ownRowsOnly("statement_line"),
  ],
);

/** Who was paid, cleaned from the raw labels (#24); each user's own. */
export const merchant = pgTable.withRLS(
  "merchant",
  {
    id: id(),
    userId: owner(),
    // Unique per user: a rule, a merge and the MCP door name a merchant by it.
    name: text("name").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    // Added with the categories (#23), after the others: the category its entries go in by default.
    // Its key (`on delete set null (default_category_id)`, which Drizzle cannot write) is in the
    // custom migration `*_merchant_default_category_key`.
    defaultCategoryId: uuid("default_category_id"),
    // Added with the payment intermediaries (#30): a label naming it hides who was paid, which the
    // user sets on the line's entry (`entry.merchant_id`).
    isIntermediary: boolean("is_intermediary").default(false).notNull(),
    // Added with the subscriptions (#34): the user said its payments are no subscription, so that
    // none of its series is proposed again until the user takes it back. Subscriptions themselves
    // are computed on read, never stored (docs/data-model.md, v0.4).
    subscriptionDismissed: boolean("subscription_dismissed").default(false).notNull(),
    // Added with the merchants' looks (#204): the key of a colour of the palette its avatar is drawn
    // on (packages/core, `look.ts`); null for the automatic one, which its name chooses. A key, not
    // an enum: the palette is Gousset's, and a key it no longer knows reads as automatic.
    color: text("color"),
    // Added with #403: made by the user (by hand, a cleaned label moved to a new one, who was paid
    // on an intermediary's line), never by recognition. A merchant recognition made goes once no
    // line names it, if the user set nothing on it; one made by hand stays. False on the rows made
    // before, which nothing tells apart (docs/data-model.md, v0.3, "Merchants no line names").
    madeByHand: boolean("made_by_hand").default(false).notNull(),
  },
  (table) => [
    unique("merchant_user_id_id_key").on(table.userId, table.id),
    unique("merchant_user_id_name_key").on(table.userId, table.name),
    // A merge of categories moves the defaults, and a deleted category clears them.
    index("merchant_default_category_id_idx").on(table.defaultCategoryId),
    ownRowsOnly("merchant"),
  ],
);

/**
 * A cleaned label that names a merchant (packages/core, `merchantKey`): a line whose label cleans
 * to it is that merchant's. One cleaned label names one merchant.
 */
export const merchantAlias = pgTable.withRLS(
  "merchant_alias",
  {
    id: id(),
    userId: owner(),
    merchantId: uuid("merchant_id").notNull(),
    alias: text("alias").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique("merchant_alias_user_id_alias_key").on(table.userId, table.alias),
    foreignKey({
      name: "merchant_alias_merchant_fk",
      columns: [table.userId, table.merchantId],
      foreignColumns: [merchant.userId, merchant.id],
    }).onDelete("cascade"),
    // A merchant's aliases, for its page, a merge and the cascade.
    index("merchant_alias_merchant_id_idx").on(table.merchantId),
    ownRowsOnly("merchant_alias"),
  ],
);

/**
 * A logo the user uploaded for a merchant (#204), one per merchant: a new upload replaces it. Kept
 * in the database, apart from the merchant as `import_file` is from its import, so that row-level
 * security, the backup and the export carry it; Gousset never fetches one. PNG, JPEG or WebP, as
 * packages/core recognises them by their bytes, never by a name or a declared type.
 */
export const merchantLogo = pgTable.withRLS(
  "merchant_logo",
  {
    merchantId: uuid("merchant_id").primaryKey(),
    userId: owner(),
    mediaType: text("media_type").notNull(),
    content: bytea("content").notNull(),
    // Its SHA-256 in hexadecimal: the start of it versions the logo's address, so that a browser
    // keeps it for good and asks again once it changes.
    sha256: text("sha256").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      name: "merchant_logo_merchant_fk",
      columns: [table.userId, table.merchantId],
      foreignColumns: [merchant.userId, merchant.id],
    }).onDelete("cascade"),
    check(
      "merchant_logo_media_type",
      sql`${table.mediaType} in ('image/png', 'image/jpeg', 'image/webp')`,
    ),
    check(
      "merchant_logo_size",
      // 256 KiB, packages/core's `LOGO_MAX_BYTES`: core refuses a larger one with a reason first.
      sql`octet_length(${table.content}) between 1 and 262144`,
    ),
    ownRowsOnly("merchant_logo"),
  ],
);

/**
 * An expense or income category, on two levels (#23). Its parent, and an entry's category, are
 * kept references (`on delete no action deferrable initially deferred`, which Drizzle cannot
 * write): they are in the custom migration `*_categories_isolation`.
 */
export const category = pgTable.withRLS(
  "category",
  {
    id: id(),
    userId: owner(),
    // Null for a top-level category. A third level is refused by packages/core.
    parentId: uuid("parent_id"),
    kind: entryKind("kind").notNull(),
    name: text("name").notNull(),
    // A key of the category icons (packages/core, `category-looks.ts`), drawn by packages/ui.
    icon: text("icon"),
    // Siblings are ordered by (position, id); not unique, so a move writes the moved row only.
    position: integer("position").default(0).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    benchmarkMode: benchmarkMode("benchmark_mode").default("automatic").notNull(),
    // A fixed benchmark, in minor units of the user's currency.
    benchmarkMinor: minor("benchmark_minor"),
    // Where an entry goes until it is classified: one per kind, never archived nor merged away.
    isFallback: boolean("is_fallback").default(false).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    // Added with the operation prefixes (#194), after the others: the lines of this operation, which
    // name no merchant, go in it by default, when it is of their entry's kind.
    operation: categoryOperation("operation"),
    // Added with the category's look (#205), after the operation: a key of the palette
    // (packages/core, `category-looks.ts`), drawn by packages/ui. Null: its parent's, or none at
    // the top.
    color: text("color"),
    // Added with the well-known merchants (#196), after the colour: the child of the default set it
    // is (packages/core, `CategoryPreset`), whatever the user named it since; a well-known merchant
    // gets it as its default category. Null for any other.
    preset: text("preset"),
  },
  (table) => [
    unique("category_user_id_id_key").on(table.userId, table.id),
    // One category of each operation per kind.
    uniqueIndex("category_one_per_operation")
      .on(table.userId, table.kind, table.operation)
      .where(sql`${table.operation} is not null`),
    // One category of each preset.
    uniqueIndex("category_one_per_preset")
      .on(table.userId, table.preset)
      .where(sql`${table.preset} is not null`),
    // What the kept references point to: a child shares its parent's kind, an entry its category's.
    unique("category_user_id_id_kind_key").on(table.userId, table.id, table.kind),
    // Two top-level categories of a kind cannot share a name either.
    unique("category_user_id_kind_parent_id_name_key")
      .on(table.userId, table.kind, table.parentId, table.name)
      .nullsNotDistinct(),
    uniqueIndex("category_one_fallback_per_kind")
      .on(table.userId, table.kind)
      .where(sql`${table.isFallback}`),
    check(
      "category_fixed_benchmark_has_amount",
      sql`(${table.benchmarkMode} = 'fixed') = (${table.benchmarkMinor} is not null)`,
    ),
    ownRowsOnly("category"),
  ],
);

/**
 * What happened: an expense or an income, with one category, made of parts of lines. Its merchant
 * and rule come with #25, its subscription with v0.4; an intermediary is read from its line's label
 * (#30).
 */
export const entry = pgTable.withRLS(
  "entry",
  {
    id: id(),
    userId: owner(),
    kind: entryKind("kind").notNull(),
    // The day it happened: its first payment's booking date, until moved.
    happenedOn: day("happened_on").notNull(),
    categoryId: uuid("category_id").notNull(),
    // Unused: nothing writes nor reads it, a note is its bank line's (`statement_line.note`, #457).
    // To be removed by a later release.
    note: text("note"),
    classifiedBy: classifiedBy("classified_by").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    // Added with the rules (#25), after the others: the merchant a rule set (or the user, behind an
    // intermediary, #30), and the rule that classified it. Their keys (`on delete set null
    // (<column>)`, which Drizzle cannot write) are in the custom migration `*_rules_isolation`.
    merchantId: uuid("merchant_id"),
    ruleId: uuid("rule_id"),
  },
  (table) => [
    unique("entry_user_id_id_key").on(table.userId, table.id),
    // The month, by the day the expense happened.
    index("entry_user_id_happened_on_idx").on(table.userId, table.happenedOn),
    // The breakdowns and the merges.
    index("entry_category_id_idx").on(table.categoryId),
    index("entry_merchant_id_idx").on(table.merchantId),
    // A rule deleted clears its entries' `rule_id`.
    index("entry_rule_id_idx").on(table.ruleId),
    ownRowsOnly("entry"),
  ],
);

/**
 * A part of a line paying an entry, or refunding it; positive, the role says which way. Nothing only
 * for the expense of a loan's instalment of capital alone (#286), which packages/core alone writes:
 * the check allows it since `*_entry_part_amount_not_negative`.
 */
export const entryPart = pgTable.withRLS(
  "entry_part",
  {
    id: id(),
    userId: owner(),
    entryId: uuid("entry_id").notNull(),
    lineId: uuid("line_id").notNull(),
    role: entryPartRole("role").notNull(),
    amountMinor: minor("amount_minor").notNull(),
    // Added with #560, after the others: who paid back, on a refund of a line linked into another
    // line's expense: the merchant its own entry had (a rule's or the user's), which the link took
    // away, given back to its own entry when it is unlinked. Null on a payment, and on a refund
    // whose entry had none. Its key (`on delete set null (merchant_id)`, which Drizzle cannot
    // write) is in the custom migration `*_entry_part_merchant_isolation`.
    merchantId: uuid("merchant_id"),
  },
  (table) => [
    unique("entry_part_entry_id_line_id_role_key").on(table.entryId, table.lineId, table.role),
    foreignKey({
      name: "entry_part_entry_fk",
      columns: [table.userId, table.entryId],
      foreignColumns: [entry.userId, entry.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "entry_part_line_fk",
      columns: [table.userId, table.lineId],
      foreignColumns: [statementLine.userId, statementLine.id],
    }).onDelete("cascade"),
    index("entry_part_line_id_idx").on(table.lineId),
    // The merges and the deletions of merchants.
    index("entry_part_merchant_id_idx").on(table.merchantId),
    check("entry_part_amount_not_negative", sql`${table.amountMinor} >= 0`),
    ownRowsOnly("entry_part"),
  ],
);

/**
 * A rule (#25): when a line matches its conditions, its entry gets the merchant and the category the
 * rule sets. The conditions are a query of qnot's shape, decoded by packages/core (`rules`); what it
 * sets are columns, so that a merge moves them and a deletion clears them. Their keys
 * (`on delete set null (<column>)`, which Drizzle cannot write) are in the custom migration
 * `*_rules_isolation`.
 */
export const rule = pgTable.withRLS(
  "rule",
  {
    id: id(),
    userId: owner(),
    // Rules are tried in (position, id) order, the first that matches wins. Not unique, so a move
    // writes the moved row only.
    position: integer("position").default(0).notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    conditions: jsonb("conditions").notNull(),
    setMerchantId: uuid("set_merchant_id"),
    setCategoryId: uuid("set_category_id"),
    // How many lines it classified, at import and applied to the past.
    appliedCount: integer("applied_count").default(0).notNull(),
    createdFrom: ruleOrigin("created_from").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    // Added with the subjects (v0.5, #37), after the others: the subject a rule attaches its lines'
    // expenses to. Its key (`on delete set null (attach_subject_id)`, which Drizzle cannot write) is
    // in the custom migration `*_subjects_isolation`.
    attachSubjectId: uuid("attach_subject_id"),
    // Added with #214, after the others: in place of a merchant, a category and a subject, the rule
    // makes its lines transfers with an account kept by its balance. The account is cleared when
    // it is deleted (`on delete set null (transfer_account_id)`, which Drizzle cannot write, in the
    // custom migration `*_rule_transfer_isolation`), and `set_transfer` says the rule still makes
    // transfers, with no account until the user gives one.
    setTransfer: boolean("set_transfer").default(false).notNull(),
    transferAccountId: uuid("transfer_account_id"),
  },
  (table) => [
    unique("rule_user_id_id_key").on(table.userId, table.id),
    // A merge of merchants or categories moves them, and a deletion clears them.
    index("rule_set_merchant_id_idx").on(table.setMerchantId),
    index("rule_set_category_id_idx").on(table.setCategoryId),
    index("rule_attach_subject_id_idx").on(table.attachSubjectId),
    index("rule_transfer_account_id_idx").on(table.transferAccountId),
    ownRowsOnly("rule"),
  ],
);

/**
 * What the money is spent for (v0.5, #37; docs/vision.md, "Subjects"): Van, House, Garden shed under
 * House, Alps 2028. Nested at any depth; a cycle is refused by packages/core, which walks the new
 * parent's ancestors in the transaction that moves it. Its parent is a kept reference (`on delete no
 * action deferrable initially deferred`) and its loan is cleared on its own column (`on delete set
 * null (loan_account_id)`): Drizzle can write neither, so both are in the custom migration
 * `*_subjects_isolation`. Never deleted, archived.
 */
export const subject = pgTable.withRLS(
  "subject",
  {
    id: id(),
    userId: owner(),
    // Null for a top-level subject.
    parentId: uuid("parent_id"),
    name: text("name").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    // "Has a value": what it is worth, in minor units of its own currency. Its loans are
    // `subject_loan`'s since #295.
    estimatedValueMinor: minor("estimated_value_minor"),
    valueCurrency: text("value_currency"),
    // Its one loan before #295, copied into `subject_loan` by `*_subject_loan_isolation`: no
    // longer read nor written, dropped in the next release (a destructive change takes two).
    loanAccountId: uuid("loan_account_id"),
    // "Has dates": the expenses of the period are proposed, never attached unasked.
    startsOn: day("starts_on"),
    endsOn: day("ends_on"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    // "Paid back" (#217): who pays it back, free text; the option is on when it is set. The day the
    // user asked, and the day they marked it paid back by hand.
    paybackFrom: text("payback_from"),
    paybackAskedOn: day("payback_asked_on"),
    paybackSettledOn: day("payback_settled_on"),
  },
  (table) => [
    unique("subject_user_id_id_key").on(table.userId, table.id),
    // Two top-level subjects cannot share a name either.
    unique("subject_user_id_parent_id_name_key")
      .on(table.userId, table.parentId, table.name)
      .nullsNotDistinct(),
    // A deleted loan account clears it.
    index("subject_loan_account_id_idx").on(table.loanAccountId),
    check(
      "subject_value_and_currency",
      sql`(${table.estimatedValueMinor} is null) = (${table.valueCurrency} is null)`,
    ),
    check("subject_value_currency_iso_4217", sql`${table.valueCurrency} ~ '^[A-Z]{3}$'`),
    check("subject_ends_after_start", sql`${table.endsOn} >= ${table.startsOn}`),
    check(
      "subject_payback_days_need_payer",
      sql`${table.paybackFrom} is not null or (${table.paybackAskedOn} is null and ${table.paybackSettledOn} is null)`,
    ),
    ownRowsOnly("subject"),
  ],
);

/**
 * An expense's subjects, zero or more: it counts in full in each, and once in a parent of several
 * (a rule of the queries, packages/core's `subjects`, not of this table).
 */
export const entrySubject = pgTable.withRLS(
  "entry_subject",
  {
    entryId: uuid("entry_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    userId: owner(),
  },
  (table) => [
    primaryKey({ name: "entry_subject_pkey", columns: [table.entryId, table.subjectId] }),
    foreignKey({
      name: "entry_subject_entry_fk",
      columns: [table.userId, table.entryId],
      foreignColumns: [entry.userId, entry.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "entry_subject_subject_fk",
      columns: [table.userId, table.subjectId],
      foreignColumns: [subject.userId, subject.id],
    }).onDelete("cascade"),
    // A subject's expenses.
    index("entry_subject_subject_id_idx").on(table.subjectId),
    ownRowsOnly("entry_subject"),
  ],
);

/** The accounts linked to a subject: the van's fuel card, say. */
export const subjectAccount = pgTable.withRLS(
  "subject_account",
  {
    subjectId: uuid("subject_id").notNull(),
    accountId: uuid("account_id").notNull(),
    userId: owner(),
  },
  (table) => [
    primaryKey({ name: "subject_account_pkey", columns: [table.subjectId, table.accountId] }),
    foreignKey({
      name: "subject_account_subject_fk",
      columns: [table.userId, table.subjectId],
      foreignColumns: [subject.userId, subject.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "subject_account_account_fk",
      columns: [table.userId, table.accountId],
      foreignColumns: [account.userId, account.id],
    }).onDelete("cascade"),
    ownRowsOnly("subject_account"),
  ],
);

/**
 * The loans a subject with a value is bought with (#295): a home loan and a zero-rate loan beside it,
 * each one of the user's `loan` accounts (packages/core's check, not a key's). What is owed on the
 * subject is their capital left together. No index on `account_id`: a user has 200 subjects at most.
 */
export const subjectLoan = pgTable.withRLS(
  "subject_loan",
  {
    subjectId: uuid("subject_id").notNull(),
    accountId: uuid("account_id").notNull(),
    userId: owner(),
  },
  (table) => [
    primaryKey({ name: "subject_loan_pkey", columns: [table.subjectId, table.accountId] }),
    foreignKey({
      name: "subject_loan_subject_fk",
      columns: [table.userId, table.subjectId],
      foreignColumns: [subject.userId, subject.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "subject_loan_account_fk",
      columns: [table.userId, table.accountId],
      foreignColumns: [account.userId, account.id],
    }).onDelete("cascade"),
    ownRowsOnly("subject_loan"),
  ],
);

/**
 * The user said an expense of a dated subject's period is not the subject's: it is never proposed
 * for it again. Only the user's answer is stored, as `link_refused` and `transfer_refused` are;
 * attaching the expense by hand clears it.
 */
export const subjectEntryRefused = pgTable.withRLS(
  "subject_entry_refused",
  {
    subjectId: uuid("subject_id").notNull(),
    entryId: uuid("entry_id").notNull(),
    userId: owner(),
  },
  (table) => [
    primaryKey({ name: "subject_entry_refused_pkey", columns: [table.subjectId, table.entryId] }),
    foreignKey({
      name: "subject_entry_refused_subject_fk",
      columns: [table.userId, table.subjectId],
      foreignColumns: [subject.userId, subject.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "subject_entry_refused_entry_fk",
      columns: [table.userId, table.entryId],
      foreignColumns: [entry.userId, entry.id],
    }).onDelete("cascade"),
    // A deleted entry's refusals go with it.
    index("subject_entry_refused_entry_id_idx").on(table.entryId),
    ownRowsOnly("subject_entry_refused"),
  ],
);

/**
 * A line coming in that pays back a subject (#217): a work trip's expense report, a friend settling a
 * shared holiday. A line pays back one subject at most, whole; it has no entry then, as a transfer's
 * side has none (packages/core's `subjects/payback.ts` keeps that). An undone import takes its lines'
 * attachments with them.
 */
export const subjectPayback = pgTable.withRLS(
  "subject_payback",
  {
    lineId: uuid("line_id").primaryKey(),
    subjectId: uuid("subject_id").notNull(),
    userId: owner(),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      name: "subject_payback_line_fk",
      columns: [table.userId, table.lineId],
      foreignColumns: [statementLine.userId, statementLine.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "subject_payback_subject_fk",
      columns: [table.userId, table.subjectId],
      foreignColumns: [subject.userId, subject.id],
    }).onDelete("cascade"),
    // A subject's payback lines.
    index("subject_payback_subject_id_idx").on(table.subjectId),
    ownRowsOnly("subject_payback"),
  ],
);

/** What a receipt is, read from its first bytes, never from its name or the browser's word. */
export const lineAttachmentMediaType = pgEnum("line_attachment_media_type", [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/heic",
]);

/**
 * A receipt attached to a line (#217): a photo or a PDF, any line's. The file itself is on disk, in
 * the receipts directory, under the user's folder and `stored_name`, never under the user's own
 * name (packages/core's `attachments/`); this row says what it is. Deleting the line deletes the row
 * (an undone import, a deleted account or user); the file goes with the row, or with the sweep that
 * deletes the files no row names.
 */
export const lineAttachment = pgTable.withRLS(
  "line_attachment",
  {
    id: id(),
    userId: owner(),
    lineId: uuid("line_id").notNull(),
    // As the user named it, for the user only: never a path, never in a log nor in telemetry.
    fileName: text("file_name").notNull(),
    mediaType: lineAttachmentMediaType("media_type").notNull(),
    // In bytes.
    size: bigint("size", { mode: "number" }).notNull(),
    // The file's name on disk, in the user's folder: a uuid drawn by the app.
    storedName: text("stored_name").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      name: "line_attachment_line_fk",
      columns: [table.userId, table.lineId],
      foreignColumns: [statementLine.userId, statementLine.id],
    }).onDelete("cascade"),
    unique("line_attachment_user_id_stored_name_key").on(table.userId, table.storedName),
    // A line's receipts.
    index("line_attachment_line_id_idx").on(table.lineId),
    check("line_attachment_size", sql`${table.size} > 0`),
    check(
      "line_attachment_stored_name",
      sql`${table.storedName} ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`,
    ),
    ownRowsOnly("line_attachment"),
  ],
);

/**
 * The user's answer on a series of payments (#269): an instalment plan, a purchase paid in `count`
 * monthly instalments, which ends by itself after the last, and is no subscription; or, with no
 * count, no plan, never proposed as one. The series is named by its first payment's expense, as a
 * subscription's id is; its merchant and currency are the series' own, read with it, so that a
 * merge of merchants keeps the answer. Only the user's answer is stored: subscriptions and plans
 * are detected on read (docs/data-model.md, v0.4). An undone import takes the answer with its
 * expense. At most 36 instalments: the three years detection reads, so that the first is read.
 * `count_unknown` (#576): a plan whose count the user does not know, with no `count`; it takes each
 * next instalment as it comes, until a count is given in its place.
 */
export const instalmentPlan = pgTable.withRLS(
  "instalment_plan",
  {
    firstEntryId: uuid("first_entry_id").primaryKey(),
    userId: owner(),
    count: integer("count"),
    countUnknown: boolean("count_unknown").default(false).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      name: "instalment_plan_entry_fk",
      columns: [table.userId, table.firstEntryId],
      foreignColumns: [entry.userId, entry.id],
    }).onDelete("cascade"),
    check("instalment_plan_count", sql`${table.count} between 2 and 36`),
    check(
      "instalment_plan_count_unknown",
      sql`not (${table.countUnknown} and ${table.count} is not null)`,
    ),
    ownRowsOnly("instalment_plan"),
  ],
);

/**
 * A row of a loan's amortization schedule (#286): an instalment's day, its interest, insurance and
 * capital, and the capital left after it, as the bank's table gives them. The schedule is the
 * loan's balance on any day, and the line that paid an instalment (`line_id`, found by its account's
 * currency, day and amount) is split by it: interest and insurance its expense, the capital the
 * debt going down, attached here rather than as a `transfer`, whose sides are whole lines. Its line
 * is cleared on its own column when the line goes (`on delete set null (line_id)`, which Drizzle
 * cannot write: the key is in the custom migration `*_loan_instalment_isolation`).
 */
export const loanInstalment = pgTable.withRLS(
  "loan_instalment",
  {
    id: id(),
    userId: owner(),
    accountId: uuid("account_id").notNull(),
    dueOn: day("due_on").notNull(),
    interestMinor: minor("interest_minor").notNull(),
    insuranceMinor: minor("insurance_minor").notNull(),
    capitalMinor: minor("capital_minor").notNull(),
    capitalLeftMinor: minor("capital_left_minor").notNull(),
    // The line that paid it, once matched; null until then.
    lineId: uuid("line_id"),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      name: "loan_instalment_account_fk",
      columns: [table.userId, table.accountId],
      foreignColumns: [account.userId, account.id],
    }).onDelete("cascade"),
    // One instalment a day per loan: a day names the row a line pays.
    unique("loan_instalment_account_id_due_on_key").on(table.accountId, table.dueOn),
    // A line pays one instalment at most.
    uniqueIndex("loan_instalment_line_id_key").on(table.lineId),
    check(
      "loan_instalment_amounts",
      sql`${table.interestMinor} >= 0 and ${table.insuranceMinor} >= 0 and ${table.capitalMinor} >= 0 and ${table.capitalLeftMinor} >= 0`,
    ),
    ownRowsOnly("loan_instalment"),
  ],
);
