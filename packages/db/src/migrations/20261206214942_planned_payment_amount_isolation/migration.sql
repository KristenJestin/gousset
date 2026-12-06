-- The earlier amounts of planned payments (#449) kept apart as every user's table is
-- (docs/data-model.md, "Ownership and isolation"): row-level security forced, so that the policy
-- binds the table's owner too, and the grant to `gousset_user` alone, never to `gousset_app`. Each
-- statement does nothing more the second time.
GRANT SELECT, INSERT, UPDATE, DELETE ON "planned_payment_amount" TO gousset_user;--> statement-breakpoint
ALTER TABLE "planned_payment_amount" FORCE ROW LEVEL SECURITY;
