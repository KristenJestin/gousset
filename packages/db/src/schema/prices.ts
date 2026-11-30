import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  numeric,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { authUser } from "./auth";
import { security } from "./investments";

// The prices of securities (docs/data-model.md, v0.6; #251). A day's price of an ISIN, fetched by
// the daily job, and the symbol a source knows the ISIN by, are the installation's: a price says
// nothing about anyone, and they have no owner. A user reads those of the ISINs they hold alone,
// and only the app's own role writes them. Their grants and policies, which name the roles
// `gousset_user` and `gousset_app`, are in the custom migration `*_prices_isolation`, beside the
// grants of `security_manual_price`, a price a user entered by hand: one user's own, kept apart as
// every user's table is.

/** A day of the market's calendar, `YYYY-MM-DD`, with no time and no time zone. */
const day = (name: string) => date(name, { mode: "string" });

/**
 * A day's price of an ISIN, from the source named in `source`: the market day the source gives,
 * not the day it was fetched; fetched again, it is replaced and its `fetched_at` moves. Its currency
 * is ISO 4217 (a source's pence are made pounds). Shared by the installation: no `user_id`. A user
 * sees it only when fetched after their own security of its ISIN was made.
 */
export const securityPrice = pgTable.withRLS(
  "security_price",
  {
    isin: text("isin").notNull(),
    day: day("day").notNull(),
    // An exact decimal, read as a string.
    price: numeric("price").notNull(),
    currency: text("currency").notNull(),
    source: text("source").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ name: "security_price_pkey", columns: [table.isin, table.day] }),
    // The shape `security_isin_format` checks; `packages/core` checks the check digit.
    check("security_price_isin_format", sql`${table.isin} ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'`),
    check("security_price_currency_iso_4217", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check("security_price_positive", sql`${table.price} > 0`),
  ],
);

/**
 * An ISIN mapped to a source's symbol, once and kept. A null symbol: the source has none for it,
 * looked up again once a week at most. Shared by the installation, as its prices are: a user sees
 * it only once the job saw the ISIN after the user's own security of it was made (`seen_at`), so
 * that nobody learns another holds it.
 */
export const securitySymbol = pgTable.withRLS(
  "security_symbol",
  {
    source: text("source").notNull(),
    isin: text("isin").notNull(),
    symbol: text("symbol"),
    lookedUpAt: timestamp("looked_up_at", { withTimezone: true }).defaultNow().notNull(),
    // The last run that found the ISIN held: the reader's policy compares it with their security's
    // `created_at`.
    seenAt: timestamp("seen_at", { withTimezone: true }).defaultNow().notNull(),
    // The symbol's last price fetch failed (the source down, a quote it could not keep); null once
    // one succeeds.
    failedAt: timestamp("failed_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ name: "security_symbol_pkey", columns: [table.source, table.isin] }),
    check("security_symbol_isin_format", sql`${table.isin} ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'`),
  ],
);

/**
 * A price the user entered by hand for one of their securities, in its currency: one a day, the
 * later replacing it. Deleted with its security.
 */
export const securityManualPrice = pgTable.withRLS(
  "security_manual_price",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    securityId: uuid("security_id").notNull(),
    day: day("day").notNull(),
    // An exact decimal, read as a string; in the security's currency.
    price: numeric("price").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("security_manual_price_user_id_id_key").on(table.userId, table.id),
    // One a day: entering a price on a day that has one replaces it. It also serves the latest.
    // Its owner leads it: keyed on the security alone, it would answer before the foreign key
    // whether another user's security, its id known, has a price that day.
    unique("security_manual_price_user_id_security_id_day_key").on(
      table.userId,
      table.securityId,
      table.day,
    ),
    foreignKey({
      name: "security_manual_price_security_fk",
      columns: [table.userId, table.securityId],
      foreignColumns: [security.userId, security.id],
    }).onDelete("cascade"),
    check("security_manual_price_positive", sql`${table.price} > 0`),
    pgPolicy("security_manual_price_own_rows_only", {
      as: "permissive",
      for: "all",
      using: sql`"user_id" = current_setting('gousset.user_id', true)`,
      withCheck: sql`"user_id" = current_setting('gousset.user_id', true)`,
    }),
  ],
);
