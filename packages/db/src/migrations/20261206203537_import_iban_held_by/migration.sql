ALTER TABLE "import" ADD COLUMN "iban_held_by_account_id" uuid;--> statement-breakpoint
CREATE INDEX "import_iban_held_by_account_id_idx" ON "import" ("iban_held_by_account_id");