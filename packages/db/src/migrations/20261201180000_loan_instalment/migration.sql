-- The migrator runs every pending migration in one transaction: an earlier one may leave checks of
-- deferred keys waiting (`entry`'s), and Postgres refuses to alter a table while they wait, as
-- `*_subjects` says. They are run now; it changes nothing the second time.
SET CONSTRAINTS ALL IMMEDIATE;--> statement-breakpoint
CREATE TABLE "loan_instalment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"user_id" text NOT NULL,
	"account_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"interest_minor" bigint NOT NULL,
	"insurance_minor" bigint NOT NULL,
	"capital_minor" bigint NOT NULL,
	"capital_left_minor" bigint NOT NULL,
	"line_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loan_instalment_account_id_due_on_key" UNIQUE("account_id","due_on"),
	CONSTRAINT "loan_instalment_amounts" CHECK ("interest_minor" >= 0 and "insurance_minor" >= 0 and "capital_minor" >= 0 and "capital_left_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "loan_instalment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "loan_instalment_line_id_key" ON "loan_instalment" ("line_id");--> statement-breakpoint
ALTER TABLE "loan_instalment" ADD CONSTRAINT "loan_instalment_user_id_auth_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "loan_instalment" ADD CONSTRAINT "loan_instalment_account_fk" FOREIGN KEY ("user_id","account_id") REFERENCES "account"("user_id","id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "loan_instalment_own_rows_only" ON "loan_instalment" AS PERMISSIVE FOR ALL TO public USING ("user_id" = current_setting('gousset.user_id', true)) WITH CHECK ("user_id" = current_setting('gousset.user_id', true));
