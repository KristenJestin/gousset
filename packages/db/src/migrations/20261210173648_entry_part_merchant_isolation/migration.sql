-- Who paid back a refund linked into another line's expense (#560), kept on its part: a merchant of
-- the user's own, by a composite key on `user_id`, cleared on its own column when the merchant is
-- deleted (`on delete set null (merchant_id)`, Postgres 15 and later), which never touches
-- `user_id`, as `entry.merchant_id`'s. Drizzle cannot write it. No row is written: the merchant a
-- line had before it was linked is not kept anywhere, so the refunds linked already stay without
-- one, read from their label as before. Does nothing more the second time.
DO $$
BEGIN
  ALTER TABLE "entry_part" ADD CONSTRAINT "entry_part_merchant_fk" FOREIGN KEY ("user_id","merchant_id") REFERENCES "merchant"("user_id","id") ON DELETE SET NULL ("merchant_id");
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;
