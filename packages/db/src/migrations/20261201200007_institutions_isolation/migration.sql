-- The institutions (#209) kept apart as every user's table is (docs/data-model.md, "Ownership and
-- isolation"): row-level security forced, so that the policy binds the tables' owner too, and the
-- grants to `gousset_user` alone, never to `gousset_app`. The key Drizzle cannot write is here,
-- composite on `user_id` as every reference of a user's row: an account's institution is cleared
-- on its own column when the institution goes, which never touches `user_id`. packages/core refuses
-- to delete an institution an account is at; the key keeps the rows right whatever does. Each
-- statement does nothing more the second time.
GRANT SELECT, INSERT, UPDATE, DELETE ON "institution" TO gousset_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "institution_logo" TO gousset_user;--> statement-breakpoint
ALTER TABLE "institution" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "institution_logo" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "account" ADD CONSTRAINT "account_institution_fk" FOREIGN KEY ("user_id","institution_id") REFERENCES "institution"("user_id","id") ON DELETE SET NULL ("institution_id");
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;
