-- The prices (#251) kept apart (docs/data-model.md, "Ownership and isolation" and v0.6). A price
-- the user entered by hand is one user's own, as every user's table is: row-level security forced,
-- so that the policy binds the tables' owner too, and the grants to `gousset_user` alone. A day's
-- price of an ISIN, and the symbol a source knows it by, are the installation's: the app's own
-- role, in the daily price job, reads and writes them; a user reads only those of the ISINs they
-- hold, through `security`'s own policy, and only those the job recorded after the user's own
-- security of that ISIN was made (a price's `fetched_at`, a symbol's `seen_at`, which each run
-- moves): a row that was there before tells nobody that another user holds or held the ISIN.
-- Nothing else of them is granted. To find the ISINs to price, the job reads the column `isin` of every user's
-- `security`, and nothing else of any user's table: a column grant, and a policy of its own beside
-- the users'. Drizzle writes none of it. Each statement does nothing more the second time.
GRANT SELECT, INSERT, UPDATE, DELETE ON "security_manual_price" TO gousset_user;--> statement-breakpoint
ALTER TABLE "security_manual_price" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "security_price" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "security_symbol" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT ON "security_price", "security_symbol" TO gousset_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "security_price", "security_symbol" TO gousset_app;--> statement-breakpoint
GRANT SELECT ("isin") ON "security" TO gousset_app;--> statement-breakpoint
DO $$
BEGIN
  CREATE POLICY "security_isins_for_prices" ON "security" AS PERMISSIVE FOR SELECT TO gousset_app USING (true);
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;--> statement-breakpoint
DO $$
BEGIN
  CREATE POLICY "security_price_written_by_app" ON "security_price" AS PERMISSIVE FOR ALL TO gousset_app USING (true) WITH CHECK (true);
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;--> statement-breakpoint
DO $$
BEGIN
  CREATE POLICY "security_price_held_isins_only" ON "security_price" AS PERMISSIVE FOR SELECT TO gousset_user USING (EXISTS (SELECT 1 FROM "security" s WHERE s."isin" = "security_price"."isin" AND "security_price"."fetched_at" >= s."created_at"));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;--> statement-breakpoint
DO $$
BEGIN
  CREATE POLICY "security_symbol_written_by_app" ON "security_symbol" AS PERMISSIVE FOR ALL TO gousset_app USING (true) WITH CHECK (true);
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;--> statement-breakpoint
DO $$
BEGIN
  CREATE POLICY "security_symbol_held_isins_only" ON "security_symbol" AS PERMISSIVE FOR SELECT TO gousset_user USING (EXISTS (SELECT 1 FROM "security" s WHERE s."isin" = "security_symbol"."isin" AND "security_symbol"."seen_at" >= s."created_at"));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;
