-- Planned payments (#278) kept apart as every user's table is (docs/data-model.md, "Ownership and
-- isolation"): row-level security forced, so that the policy binds the tables' owner too, and the
-- grant to `gousset_user` alone, never to `gousset_app`. The keys Drizzle cannot write are here,
-- composite on `user_id` as every reference of a user's row: a category or a merchant deleted is
-- cleared on its own column, which never touches `user_id`. The category's key carries the kind, so
-- that a planned payment's category is always of its kind. Each statement does nothing more the
-- second time.
GRANT SELECT, INSERT, UPDATE, DELETE ON "planned_payment" TO gousset_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "planned_payment_skip" TO gousset_user;--> statement-breakpoint
ALTER TABLE "planned_payment" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "planned_payment_skip" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "planned_payment" ADD CONSTRAINT "planned_payment_category_fk" FOREIGN KEY ("user_id","category_id","kind") REFERENCES "category"("user_id","id","kind") ON DELETE SET NULL ("category_id");
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "planned_payment" ADD CONSTRAINT "planned_payment_merchant_fk" FOREIGN KEY ("user_id","merchant_id") REFERENCES "merchant"("user_id","id") ON DELETE SET NULL ("merchant_id");
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;
