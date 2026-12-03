-- The matches of planned occurrences and the lines unlinked from a planned payment (#279) kept apart
-- as every user's table is (docs/data-model.md, "Ownership and isolation"): row-level security
-- forced, so that the policy binds the tables' owner too, and the grant to `gousset_user` alone,
-- never to `gousset_app`. Each statement does nothing more the second time.
GRANT SELECT, INSERT, UPDATE, DELETE ON "planned_payment_match" TO gousset_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "planned_payment_refusal" TO gousset_user;--> statement-breakpoint
ALTER TABLE "planned_payment_match" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "planned_payment_refusal" FORCE ROW LEVEL SECURITY;
