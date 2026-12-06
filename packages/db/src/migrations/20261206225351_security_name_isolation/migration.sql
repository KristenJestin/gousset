-- The ISINs a user gave for securities' names (#453) kept apart as every user's table is
-- (docs/data-model.md, "Ownership and isolation"): row-level security forced, so that the policy
-- binds the table's owner too, and the grant to `gousset_user` alone, never to `gousset_app`. Each
-- statement does nothing more the second time.
GRANT SELECT, INSERT, UPDATE, DELETE ON "security_name" TO gousset_user;--> statement-breakpoint
ALTER TABLE "security_name" FORCE ROW LEVEL SECURITY;
