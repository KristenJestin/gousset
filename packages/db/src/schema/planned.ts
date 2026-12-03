import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  foreignKey,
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
import { account, entryKind } from "./ledger";

// Planned payments (docs/data-model.md, v0.7; #278): what the user declares in advance, a salary,
// a bill, a yearly insurance. Their occurrences are computed on read (packages/core, planned/),
// never stored; what is stored besides the declaration is an occurrence the user skipped. Their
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
