ALTER TABLE "rule" ADD COLUMN IF NOT EXISTS "transfer_account_id" uuid;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rule_transfer_account_id_idx" ON "rule" ("transfer_account_id");
