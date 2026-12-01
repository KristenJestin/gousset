ALTER TABLE "rule" ADD COLUMN IF NOT EXISTS "set_transfer" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "rule" ADD COLUMN IF NOT EXISTS "transfer_account_id" uuid;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rule_transfer_account_id_idx" ON "rule" ("transfer_account_id");
