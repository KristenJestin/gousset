-- A subject's loans (#295) kept apart as every user's table is (docs/data-model.md, "Ownership and
-- isolation"): row-level security forced, so that the policy binds the tables' owner too, and the
-- grant to `gousset_user` alone, never to `gousset_app`.
--
-- Then each subject's one loan before #295, `subject.loan_account_id`, is copied into the new table,
-- user by user, since subjects force row-level security on their owner too. Only the new table gets
-- rows: `subject.loan_account_id` stays as it was (dropped in the next release), and
-- `subject_account` is untouched, a loan also ticked among its linked accounts being shown once by
-- the read. Each statement does nothing more the second time.
GRANT SELECT, INSERT, UPDATE, DELETE ON "subject_loan" TO gousset_user;--> statement-breakpoint
ALTER TABLE "subject_loan" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
DECLARE
  each_user text;
BEGIN
  FOR each_user IN SELECT id FROM auth_user ORDER BY id LOOP
    PERFORM set_config('gousset.user_id', each_user, true);

    INSERT INTO subject_loan (subject_id, account_id, user_id)
    SELECT s.id, s.loan_account_id, s.user_id
    FROM subject s
    WHERE s.user_id = each_user AND s.loan_account_id IS NOT NULL
    ON CONFLICT DO NOTHING;
  END LOOP;

  PERFORM set_config('gousset.user_id', '', true);
END
$$;
