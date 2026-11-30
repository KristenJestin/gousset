ALTER TABLE "account" ADD COLUMN "contribution_cap_minor" bigint;--> statement-breakpoint
ALTER TABLE "account" ADD COLUMN "envelope_key_date" date;--> statement-breakpoint
ALTER TABLE "account" ADD COLUMN "envelope_name" text;--> statement-breakpoint
ALTER TABLE "account_balance" ADD COLUMN "cash_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_contribution_cap_positive" CHECK ("contribution_cap_minor" > 0);--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_envelope_values_need_one" CHECK ("envelope" is not null
        or ("contribution_cap_minor" is null and "envelope_key_date" is null));--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_envelope_name_of_other" CHECK ("envelope_name" is null or "envelope" = 'other');--> statement-breakpoint
ALTER TABLE "account_balance" ADD CONSTRAINT "account_balance_cash_only_noted" CHECK (not "cash_only" or "source" = 'noted');--> statement-breakpoint
DROP INDEX IF EXISTS "account_balance_one_noted_a_day";--> statement-breakpoint
CREATE UNIQUE INDEX "account_balance_one_noted_a_day" ON "account_balance" ("account_id","day","cash_only") WHERE "source" = 'noted';
