-- The banks the users typed (#209; docs/data-model.md, "Accounts", "institution"): each distinct
-- `account.institution` of a user's, compared exactly, becomes one institution of theirs, and every
-- account of that name is linked to it. Names that only look alike ("Northbank", "NorthBank") stay
-- two institutions, which the user merges. `account.institution` stays as it was, read by nothing
-- from now on, until the next version drops it; no other column of an account changes, `updated_at`
-- included: nothing the user did changed. Accounts force row-level security on their owner: each
-- user is set in turn. Every statement does nothing the second time: an institution already made is
-- kept, and an account already linked is left as it is.
DO $$
DECLARE
  each_user text;
BEGIN
  FOR each_user IN SELECT id FROM auth_user ORDER BY id LOOP
    PERFORM set_config('gousset.user_id', each_user, true);

    INSERT INTO institution (user_id, name)
    SELECT DISTINCT a.user_id, a.institution
    FROM account a
    WHERE a.user_id = each_user AND a.institution IS NOT NULL
    ORDER BY a.institution
    ON CONFLICT (user_id, name) DO NOTHING;

    UPDATE account a
    SET institution_id = i.id
    FROM institution i
    WHERE a.user_id = each_user
      AND a.institution_id IS NULL
      AND i.user_id = a.user_id
      AND i.name = a.institution;
  END LOOP;

  PERFORM set_config('gousset.user_id', '', true);
END
$$;
