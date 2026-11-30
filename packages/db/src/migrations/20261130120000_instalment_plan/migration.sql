-- The migrator runs every pending migration in one transaction: an earlier one may leave checks of
-- deferred keys waiting (`entry`'s), and Postgres refuses to alter a table while they wait, as
-- `*_subjects` says. They are run now; it changes nothing the second time.
SET CONSTRAINTS ALL IMMEDIATE;--> statement-breakpoint
CREATE TABLE "instalment_plan" (
	"first_entry_id" uuid PRIMARY KEY,
	"user_id" text NOT NULL,
	"count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "instalment_plan_count" CHECK ("count" between 2 and 120)
);
--> statement-breakpoint
ALTER TABLE "instalment_plan" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "instalment_plan" ADD CONSTRAINT "instalment_plan_user_id_auth_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "instalment_plan" ADD CONSTRAINT "instalment_plan_entry_fk" FOREIGN KEY ("user_id","first_entry_id") REFERENCES "entry"("user_id","id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "instalment_plan_own_rows_only" ON "instalment_plan" AS PERMISSIVE FOR ALL TO public USING ("user_id" = current_setting('gousset.user_id', true)) WITH CHECK ("user_id" = current_setting('gousset.user_id', true));
