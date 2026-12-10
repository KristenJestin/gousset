ALTER TABLE "entry_part" ADD COLUMN "merchant_id" uuid;--> statement-breakpoint
CREATE INDEX "entry_part_merchant_id_idx" ON "entry_part" ("merchant_id");