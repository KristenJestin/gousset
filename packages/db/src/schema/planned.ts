import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { authUser } from "./auth";
import { account, entryKind, statementLine } from "./ledger";

// Planned payments (docs/data-model.md, v0.7; #278): what the user declares in advance, a salary,
// a bill, a yearly insurance. Their occurrences are computed on read (packages/core, planned/),
// never stored; what is stored besides the declaration is an occurrence the user skipped, the line
// that paid an occurrence and a line the user unlinked from a payment (#279). Their
// row-level security is the ledger's (./ledger.ts); the grants to `gousset_user`, the forced
// policies and the references cleared on their own column (`on delete set null (<column>)`, which
// Drizzle cannot write) are in the custom migration `*_planned_payment_isolation`.

/** How often it comes: every `every` weeks, months or years. */
export const plannedPaymentRhythm = pgEnum("planned_payment_rhythm", [
  "weekly",
  "monthly",
  "yearly",
]);

/**
 * Which day of its month it comes: the day of `starts_on` (its weekday, weekly), the month's last,
 * or the month's last business day.
 */
export const plannedPaymentDayRule = pgEnum("planned_payment_day_rule", [
  "start_day",
  "last_day",
  "last_business_day",
]);

/** Where a day that is no business day moves: nowhere, or to the nearest one before or after. */
export const plannedPaymentShift = pgEnum("planned_payment_shift", ["none", "before", "after"]);

/** The user's declaration of a payment to come; its occurrences are computed from it. */
export const plannedPayment = pgTable.withRLS(
  "planned_payment",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // The account it is paid from or into: its currency is the amount's.
    accountId: uuid("account_id").notNull(),
    kind: entryKind("kind").notNull(),
    // What is expected, more than 0, in minor units of the account's currency; the sign is the kind's.
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    // Approximate: within this percentage of the amount, or within this amount; neither: exact.
    tolerancePercent: integer("tolerance_percent"),
    toleranceMinor: bigint("tolerance_minor", { mode: "number" }),
    // Of its kind, which the key below makes the database check.
    categoryId: uuid("category_id"),
    merchantId: uuid("merchant_id"),
    // A text a line's label contains to pay it, read when no merchant is set (#279).
    labelPattern: text("label_pattern"),
    rhythm: plannedPaymentRhythm("rhythm").notNull(),
    every: integer("every").default(1).notNull(),
    dayRule: plannedPaymentDayRule("day_rule").default("start_day").notNull(),
    businessDayShift: plannedPaymentShift("business_day_shift").default("none").notNull(),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    // Its last day as declared, or how many times it comes; neither: it goes on.
    endsOn: date("ends_on", { mode: "string" }),
    occurrenceCount: integer("occurrence_count"),
    // Paused from that day: nothing is expected from then on until it is resumed.
    pausedSince: date("paused_since", { mode: "string" }),
    // Ended by the user that day: nothing after it, its past occurrences kept.
    endedOn: date("ended_on", { mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("planned_payment_user_id_id_key").on(table.userId, table.id),
    // A planned payment is named by its name, through MCP as on its page.
    unique("planned_payment_user_id_name_key").on(table.userId, table.name),
    foreignKey({
      name: "planned_payment_account_fk",
      columns: [table.userId, table.accountId],
      foreignColumns: [account.userId, account.id],
    }).onDelete("cascade"),
    check("planned_payment_name", sql`char_length(${table.name}) between 1 and 120`),
    check("planned_payment_amount", sql`${table.amountMinor} > 0`),
    check(
      "planned_payment_tolerance",
      sql`num_nonnulls(${table.tolerancePercent}, ${table.toleranceMinor}) <= 1 and (${table.tolerancePercent} is null or ${table.tolerancePercent} between 1 and 100) and (${table.toleranceMinor} is null or ${table.toleranceMinor} > 0)`,
    ),
    check(
      "planned_payment_label_pattern",
      sql`${table.labelPattern} is null or char_length(${table.labelPattern}) between 1 and 120`,
    ),
    check("planned_payment_every", sql`${table.every} between 1 and 12`),
    check(
      "planned_payment_day_rule",
      sql`${table.rhythm} <> 'weekly' or ${table.dayRule} = 'start_day'`,
    ),
    check(
      "planned_payment_shift_rule",
      sql`${table.dayRule} <> 'last_business_day' or ${table.businessDayShift} = 'none'`,
    ),
    check(
      "planned_payment_end",
      sql`num_nonnulls(${table.endsOn}, ${table.occurrenceCount}) <= 1 and (${table.endsOn} is null or ${table.endsOn} >= ${table.startsOn}) and (${table.occurrenceCount} is null or ${table.occurrenceCount} between 1 and 1200)`,
    ),
    pgPolicy("planned_payment_own_rows_only", {
      as: "permissive",
      for: "all",
      using: sql`"user_id" = current_setting('gousset.user_id', true)`,
      withCheck: sql`"user_id" = current_setting('gousset.user_id', true)`,
    }),
  ],
);

/** An occurrence the user said will not come, by its own day (before any business-day shift). */
export const plannedPaymentSkip = pgTable.withRLS(
  "planned_payment_skip",
  {
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    plannedPaymentId: uuid("planned_payment_id").notNull(),
    occursOn: date("occurs_on", { mode: "string" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({
      name: "planned_payment_skip_pkey",
      columns: [table.plannedPaymentId, table.occursOn],
    }),
    foreignKey({
      name: "planned_payment_skip_planned_payment_fk",
      columns: [table.userId, table.plannedPaymentId],
      foreignColumns: [plannedPayment.userId, plannedPayment.id],
    }).onDelete("cascade"),
    pgPolicy("planned_payment_skip_own_rows_only", {
      as: "permissive",
      for: "all",
      using: sql`"user_id" = current_setting('gousset.user_id', true)`,
      withCheck: sql`"user_id" = current_setting('gousset.user_id', true)`,
    }),
  ],
);

/**
 * The line that paid an occurrence (#279), by the occurrence's own day: matched at an import or when
 * the payment is kept, or linked by the user (`by_user`). A line pays one occurrence at most; a line
 * deleted takes its match with it, and the occurrence waits again.
 */
export const plannedPaymentMatch = pgTable.withRLS(
  "planned_payment_match",
  {
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    plannedPaymentId: uuid("planned_payment_id").notNull(),
    occursOn: date("occurs_on", { mode: "string" }).notNull(),
    lineId: uuid("line_id").notNull(),
    // Linked by the user: kept by an edit while its occurrence still is one.
    byUser: boolean("by_user").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({
      name: "planned_payment_match_pkey",
      columns: [table.plannedPaymentId, table.occursOn],
    }),
    unique("planned_payment_match_line_id_key").on(table.lineId),
    foreignKey({
      name: "planned_payment_match_planned_payment_fk",
      columns: [table.userId, table.plannedPaymentId],
      foreignColumns: [plannedPayment.userId, plannedPayment.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "planned_payment_match_line_fk",
      columns: [table.userId, table.lineId],
      foreignColumns: [statementLine.userId, statementLine.id],
    }).onDelete("cascade"),
    pgPolicy("planned_payment_match_own_rows_only", {
      as: "permissive",
      for: "all",
      using: sql`"user_id" = current_setting('gousset.user_id', true)`,
      withCheck: sql`"user_id" = current_setting('gousset.user_id', true)`,
    }),
  ],
);

/**
 * A line the user unlinked from a planned payment (#279): the matching never takes it for that
 * payment again. Linking it by hand takes the refusal back.
 */
export const plannedPaymentRefusal = pgTable.withRLS(
  "planned_payment_refusal",
  {
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    plannedPaymentId: uuid("planned_payment_id").notNull(),
    lineId: uuid("line_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({
      name: "planned_payment_refusal_pkey",
      columns: [table.plannedPaymentId, table.lineId],
    }),
    index("planned_payment_refusal_line_id_idx").on(table.lineId),
    foreignKey({
      name: "planned_payment_refusal_planned_payment_fk",
      columns: [table.userId, table.plannedPaymentId],
      foreignColumns: [plannedPayment.userId, plannedPayment.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "planned_payment_refusal_line_fk",
      columns: [table.userId, table.lineId],
      foreignColumns: [statementLine.userId, statementLine.id],
    }).onDelete("cascade"),
    pgPolicy("planned_payment_refusal_own_rows_only", {
      as: "permissive",
      for: "all",
      using: sql`"user_id" = current_setting('gousset.user_id', true)`,
      withCheck: sql`"user_id" = current_setting('gousset.user_id', true)`,
    }),
  ],
);

/**
 * An earlier amount of a planned payment (#449): the occurrences whose own day is before
 * `replaced_on` expect it, the first one replaced after their day; `planned_payment` holds the
 * latest. A change of amount from a day writes one; a payment no such change touched has none.
 */
export const plannedPaymentAmount = pgTable.withRLS(
  "planned_payment_amount",
  {
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    plannedPaymentId: uuid("planned_payment_id").notNull(),
    // The day the next amount took effect: an own day on or after it expects the next.
    replacedOn: date("replaced_on", { mode: "string" }).notNull(),
    // As `planned_payment`'s, in minor units of its account's currency.
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    tolerancePercent: integer("tolerance_percent"),
    toleranceMinor: bigint("tolerance_minor", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({
      name: "planned_payment_amount_pkey",
      columns: [table.plannedPaymentId, table.replacedOn],
    }),
    foreignKey({
      name: "planned_payment_amount_planned_payment_fk",
      columns: [table.userId, table.plannedPaymentId],
      foreignColumns: [plannedPayment.userId, plannedPayment.id],
    }).onDelete("cascade"),
    check("planned_payment_amount_amount", sql`${table.amountMinor} > 0`),
    check(
      "planned_payment_amount_tolerance",
      sql`num_nonnulls(${table.tolerancePercent}, ${table.toleranceMinor}) <= 1 and (${table.tolerancePercent} is null or ${table.tolerancePercent} between 1 and 100) and (${table.toleranceMinor} is null or ${table.toleranceMinor} > 0)`,
    ),
    pgPolicy("planned_payment_amount_own_rows_only", {
      as: "permissive",
      for: "all",
      using: sql`"user_id" = current_setting('gousset.user_id', true)`,
      withCheck: sql`"user_id" = current_setting('gousset.user_id', true)`,
    }),
  ],
);
