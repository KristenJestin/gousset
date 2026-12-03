-- The migrator runs every pending migration in one transaction: an earlier one may leave checks of
-- deferred keys waiting, and Postgres refuses to alter a table while they wait, as `*_subjects`
-- says. They are run now; it changes nothing the second time.
SET CONSTRAINTS ALL IMMEDIATE;--> statement-breakpoint
ALTER TABLE "auth_user" ADD COLUMN "holiday_country" text DEFAULT 'FR' NOT NULL;--> statement-breakpoint
-- An ISO 3166-1 alpha-2 code (#278): the country whose public holidays move a planned payment's day.
-- Kept out of the Drizzle schema on purpose, as the currency's check is: packages/db/src/schema/auth.ts
-- is rewritten by `pnpm auth:generate`, which knows nothing of it. Added only when missing, so that
-- running this again changes nothing.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'auth_user_holiday_country_iso' AND conrelid = 'public.auth_user'::regclass
  ) THEN
    ALTER TABLE "auth_user" ADD CONSTRAINT "auth_user_holiday_country_iso" CHECK ("holiday_country" ~ '^[A-Z]{2}$');
  END IF;
END
$$;
