-- A rule's transfer account (#214) referenced as every reference of a user's row is, composite on
-- `user_id` (docs/data-model.md, "Ownership and isolation"), and cleared on its own column when the
-- account is deleted (`on delete set null (transfer_account_id)`), which never touches `user_id`
-- and which Drizzle cannot write. `set_transfer` stays: the rule is still one that makes transfers,
-- with no account, which the user is asked for. Only such a rule names an account to transfer to.
-- Each statement does nothing more the second time.
DO $$
BEGIN
  ALTER TABLE "rule" ADD CONSTRAINT "rule_transfer_account_fk" FOREIGN KEY ("user_id","transfer_account_id") REFERENCES "account"("user_id","id") ON DELETE SET NULL ("transfer_account_id");
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "rule" ADD CONSTRAINT "rule_transfer_account_check" CHECK ("set_transfer" OR "transfer_account_id" IS NULL);
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;
