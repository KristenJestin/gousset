-- The account that had an imported file's IBAN already (#458) is the user's own row: a composite
-- key on `user_id`, as every reference of a user's row, cleared on its own column when the account
-- is deleted (`on delete set null (iban_held_by_account_id)`), which never touches `user_id` nor
-- the import. Drizzle cannot write it. The statement does nothing more the second time.
DO $$
BEGIN
  ALTER TABLE "import" ADD CONSTRAINT "import_iban_held_by_fk" FOREIGN KEY ("user_id","iban_held_by_account_id") REFERENCES "account"("user_id","id") ON DELETE SET NULL ("iban_held_by_account_id");
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;
