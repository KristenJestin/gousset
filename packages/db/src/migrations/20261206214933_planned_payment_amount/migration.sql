-- The migrator runs every pending migration in one transaction: an earlier one may leave checks of
-- deferred keys waiting (`entry`'s), and Postgres refuses to alter a table while they wait, as
-- `*_subjects` says. They are run now; it changes nothing the second time.
SET CONSTRAINTS ALL IMMEDIATE;--> statement-breakpoint
CREATE TABLE "planned_payment_amount" (
	"user_id" text NOT NULL,
	"planned_payment_id" uuid,
	"replaced_on" date,
	"amount_minor" bigint NOT NULL,
	"tolerance_percent" integer,
	"tolerance_minor" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "planned_payment_amount_pkey" PRIMARY KEY("planned_payment_id","replaced_on"),
	CONSTRAINT "planned_payment_amount_amount" CHECK ("amount_minor" > 0),
	CONSTRAINT "planned_payment_amount_tolerance" CHECK (num_nonnulls("tolerance_percent", "tolerance_minor") <= 1 and ("tolerance_percent" is null or "tolerance_percent" between 1 and 100) and ("tolerance_minor" is null or "tolerance_minor" > 0))
);
--> statement-breakpoint
ALTER TABLE "planned_payment_amount" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "planned_payment_amount" ADD CONSTRAINT "planned_payment_amount_user_id_auth_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "planned_payment_amount" ADD CONSTRAINT "planned_payment_amount_planned_payment_fk" FOREIGN KEY ("user_id","planned_payment_id") REFERENCES "planned_payment"("user_id","id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "planned_payment_amount_own_rows_only" ON "planned_payment_amount" AS PERMISSIVE FOR ALL TO public USING ("user_id" = current_setting('gousset.user_id', true)) WITH CHECK ("user_id" = current_setting('gousset.user_id', true));