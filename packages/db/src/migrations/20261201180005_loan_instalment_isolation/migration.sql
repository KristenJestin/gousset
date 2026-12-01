-- A loan's schedule (#286) kept apart as every user's table is (docs/data-model.md, "Ownership and
-- isolation"): row-level security forced, so that the policy binds the tables' owner too, and the
-- grant to `gousset_user` alone, never to `gousset_app`. The key Drizzle cannot write is here,
-- composite on `user_id` as every reference of a user's row: the line that paid an instalment is
-- cleared on its own column when the line goes (an undone import), which never touches `user_id`.
-- Each statement does nothing more the second time.
GRANT SELECT, INSERT, UPDATE, DELETE ON "loan_instalment" TO gousset_user;--> statement-breakpoint
ALTER TABLE "loan_instalment" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "loan_instalment" ADD CONSTRAINT "loan_instalment_line_fk" FOREIGN KEY ("user_id","line_id") REFERENCES "statement_line"("user_id","id") ON DELETE SET NULL ("line_id");
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;
