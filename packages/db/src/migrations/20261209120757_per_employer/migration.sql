ALTER TYPE "account_envelope" ADD VALUE IF NOT EXISTS 'per';--> statement-breakpoint
ALTER TABLE "investment_operation" ADD COLUMN "paid_by_employer" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "investment_operation" ADD CONSTRAINT "investment_operation_employer_pays_deposits" CHECK (not "paid_by_employer" or "kind" = 'deposit');