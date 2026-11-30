import { sql } from "drizzle-orm";
import { boolean, check, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * The installation's own settings, which the administrator changes: one row at most. With no row
 * yet, every setting has its default.
 */
export const installationSettings = pgTable(
  "installation_settings",
  {
    id: integer("id").primaryKey().default(1),
    // The MCP door (docs/mcp.md): open by default, closed for every user at once when turned off.
    mcpEnabled: boolean("mcp_enabled").default(true).notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    // The daily prices (#251; docs/data-model.md, v0.6): fetched by default; off, prices are
    // entered by hand. The source the administrator chose; null for the default, `yahoo`.
    pricesEnabled: boolean("prices_enabled").default(true).notNull(),
    priceSource: text("price_source"),
    // When the price job last worked, and last failed (`packages/core`, prices).
    pricesSucceededAt: timestamp("prices_succeeded_at", { withTimezone: true }),
    pricesFailedAt: timestamp("prices_failed_at", { withTimezone: true }),
  },
  (table) => [check("installation_settings_single_row", sql`${table.id} = 1`)],
);
