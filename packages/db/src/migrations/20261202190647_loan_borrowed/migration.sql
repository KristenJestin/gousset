ALTER TABLE "account" ADD COLUMN "borrowed_minor" bigint;--> statement-breakpoint
ALTER TABLE "account" ADD COLUMN "schedule_starts_mid_loan" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_borrowed_positive" CHECK ("borrowed_minor" > 0);
