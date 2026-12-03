-- The migrator runs every pending migration in one transaction: an earlier one may leave checks of
-- deferred keys waiting (`entry`'s), and Postgres refuses to alter a table while they wait, as
-- `*_subjects` says. They are run now; it changes nothing the second time.
SET CONSTRAINTS ALL IMMEDIATE;--> statement-breakpoint
CREATE TABLE "planned_payment_match" (
	"user_id" text NOT NULL,
	"planned_payment_id" uuid,
	"occurs_on" date,
	"line_id" uuid NOT NULL CONSTRAINT "planned_payment_match_line_id_key" UNIQUE,
	"by_user" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "planned_payment_match_pkey" PRIMARY KEY("planned_payment_id","occurs_on")
);
--> statement-breakpoint
ALTER TABLE "planned_payment_match" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "planned_payment_refusal" (
	"user_id" text NOT NULL,
	"planned_payment_id" uuid,
	"line_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "planned_payment_refusal_pkey" PRIMARY KEY("planned_payment_id","line_id")
);
--> statement-breakpoint
ALTER TABLE "planned_payment_refusal" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "planned_payment" ADD COLUMN "label_pattern" text;--> statement-breakpoint
CREATE INDEX "planned_payment_refusal_line_id_idx" ON "planned_payment_refusal" ("line_id");--> statement-breakpoint
ALTER TABLE "planned_payment_match" ADD CONSTRAINT "planned_payment_match_user_id_auth_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "planned_payment_match" ADD CONSTRAINT "planned_payment_match_planned_payment_fk" FOREIGN KEY ("user_id","planned_payment_id") REFERENCES "planned_payment"("user_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "planned_payment_match" ADD CONSTRAINT "planned_payment_match_line_fk" FOREIGN KEY ("user_id","line_id") REFERENCES "statement_line"("user_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "planned_payment_refusal" ADD CONSTRAINT "planned_payment_refusal_user_id_auth_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "planned_payment_refusal" ADD CONSTRAINT "planned_payment_refusal_planned_payment_fk" FOREIGN KEY ("user_id","planned_payment_id") REFERENCES "planned_payment"("user_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "planned_payment_refusal" ADD CONSTRAINT "planned_payment_refusal_line_fk" FOREIGN KEY ("user_id","line_id") REFERENCES "statement_line"("user_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "planned_payment" ADD CONSTRAINT "planned_payment_label_pattern" CHECK ("label_pattern" is null or char_length("label_pattern") between 1 and 120);--> statement-breakpoint
CREATE POLICY "planned_payment_match_own_rows_only" ON "planned_payment_match" AS PERMISSIVE FOR ALL TO public USING ("user_id" = current_setting('gousset.user_id', true)) WITH CHECK ("user_id" = current_setting('gousset.user_id', true));--> statement-breakpoint
CREATE POLICY "planned_payment_refusal_own_rows_only" ON "planned_payment_refusal" AS PERMISSIVE FOR ALL TO public USING ("user_id" = current_setting('gousset.user_id', true)) WITH CHECK ("user_id" = current_setting('gousset.user_id', true));