-- The migrator runs every pending migration in one transaction: an earlier one may leave checks of
-- deferred keys waiting (`entry`'s), and Postgres refuses to alter a table while they wait, as
-- `*_subjects` says. They are run now; it changes nothing the second time.
SET CONSTRAINTS ALL IMMEDIATE;--> statement-breakpoint
CREATE TABLE "subject_loan" (
	"subject_id" uuid,
	"account_id" uuid,
	"user_id" text NOT NULL,
	CONSTRAINT "subject_loan_pkey" PRIMARY KEY("subject_id","account_id")
);
--> statement-breakpoint
ALTER TABLE "subject_loan" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "subject_loan" ADD CONSTRAINT "subject_loan_user_id_auth_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "subject_loan" ADD CONSTRAINT "subject_loan_subject_fk" FOREIGN KEY ("user_id","subject_id") REFERENCES "subject"("user_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "subject_loan" ADD CONSTRAINT "subject_loan_account_fk" FOREIGN KEY ("user_id","account_id") REFERENCES "account"("user_id","id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "subject_loan_own_rows_only" ON "subject_loan" AS PERMISSIVE FOR ALL TO public USING ("user_id" = current_setting('gousset.user_id', true)) WITH CHECK ("user_id" = current_setting('gousset.user_id', true));
