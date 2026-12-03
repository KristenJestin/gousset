-- The migrator runs every pending migration in one transaction: an earlier one may leave checks of
-- deferred keys waiting (`entry`'s), and Postgres refuses to alter a table while they wait, as
-- `*_subjects` says. They are run now; it changes nothing the second time.
SET CONSTRAINTS ALL IMMEDIATE;--> statement-breakpoint
CREATE TYPE "planned_payment_day_rule" AS ENUM('start_day', 'last_day', 'last_business_day');--> statement-breakpoint
CREATE TYPE "planned_payment_rhythm" AS ENUM('weekly', 'monthly', 'yearly');--> statement-breakpoint
CREATE TYPE "planned_payment_shift" AS ENUM('none', 'before', 'after');--> statement-breakpoint
CREATE TABLE "planned_payment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" "entry_kind" NOT NULL,
	"amount_minor" bigint NOT NULL,
	"tolerance_percent" integer,
	"tolerance_minor" bigint,
	"category_id" uuid,
	"merchant_id" uuid,
	"rhythm" "planned_payment_rhythm" NOT NULL,
	"every" integer DEFAULT 1 NOT NULL,
	"day_rule" "planned_payment_day_rule" DEFAULT 'start_day'::"planned_payment_day_rule" NOT NULL,
	"business_day_shift" "planned_payment_shift" DEFAULT 'none'::"planned_payment_shift" NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"occurrence_count" integer,
	"paused_since" date,
	"ended_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "planned_payment_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "planned_payment_user_id_name_key" UNIQUE("user_id","name"),
	CONSTRAINT "planned_payment_name" CHECK (char_length("name") between 1 and 120),
	CONSTRAINT "planned_payment_amount" CHECK ("amount_minor" > 0),
	CONSTRAINT "planned_payment_tolerance" CHECK (num_nonnulls("tolerance_percent", "tolerance_minor") <= 1 and ("tolerance_percent" is null or "tolerance_percent" between 1 and 100) and ("tolerance_minor" is null or "tolerance_minor" > 0)),
	CONSTRAINT "planned_payment_every" CHECK ("every" between 1 and 12),
	CONSTRAINT "planned_payment_day_rule" CHECK ("rhythm" <> 'weekly' or "day_rule" = 'start_day'),
	CONSTRAINT "planned_payment_shift_rule" CHECK ("day_rule" <> 'last_business_day' or "business_day_shift" = 'none'),
	CONSTRAINT "planned_payment_end" CHECK (num_nonnulls("ends_on", "occurrence_count") <= 1 and ("ends_on" is null or "ends_on" >= "starts_on") and ("occurrence_count" is null or "occurrence_count" between 1 and 1200))
);
--> statement-breakpoint
ALTER TABLE "planned_payment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "planned_payment_skip" (
	"user_id" text NOT NULL,
	"planned_payment_id" uuid,
	"occurs_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "planned_payment_skip_pkey" PRIMARY KEY("planned_payment_id","occurs_on")
);
--> statement-breakpoint
ALTER TABLE "planned_payment_skip" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "planned_payment" ADD CONSTRAINT "planned_payment_user_id_auth_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "planned_payment" ADD CONSTRAINT "planned_payment_account_fk" FOREIGN KEY ("user_id","account_id") REFERENCES "account"("user_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "planned_payment_skip" ADD CONSTRAINT "planned_payment_skip_user_id_auth_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "planned_payment_skip" ADD CONSTRAINT "planned_payment_skip_planned_payment_fk" FOREIGN KEY ("user_id","planned_payment_id") REFERENCES "planned_payment"("user_id","id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "planned_payment_own_rows_only" ON "planned_payment" AS PERMISSIVE FOR ALL TO public USING ("user_id" = current_setting('gousset.user_id', true)) WITH CHECK ("user_id" = current_setting('gousset.user_id', true));--> statement-breakpoint
CREATE POLICY "planned_payment_skip_own_rows_only" ON "planned_payment_skip" AS PERMISSIVE FOR ALL TO public USING ("user_id" = current_setting('gousset.user_id', true)) WITH CHECK ("user_id" = current_setting('gousset.user_id', true));