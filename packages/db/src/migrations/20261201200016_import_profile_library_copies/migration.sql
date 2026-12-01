-- Gousset ships no import profile any more (#258; docs/data-model.md, "Import profiles"): the five
-- it shipped until 0.6 are profiles of the library, under the same keys. Every one a user has
-- already used, one of his imports recording its key (`import.shipped_profile`, whatever the
-- import's status), becomes one of his own profiles, so that his next files read as before: the
-- same name, the same header, the library's version 1 as its definition and as the definition it
-- was copied from (what the profile shipped read, with the description the library's file adds),
-- linked to the library by its key. Imports are untouched: each keeps the key it was read with.
--
-- The user's profiles are tried on a file the most recently updated first, and his own came
-- before the shipped ones: each copy is dated just before the oldest of his own (now when he has
-- none), a millisecond apart in the order the shipped ones were tried, so that a file both his own
-- and a copy recognise is still read with his own. A copy may take a user past the 50 profiles
-- he may keep, by five at most: the import tries 55 (`MAX_PROFILES_TRIED`).
--
-- Safe to run again: a user who has a profile linked to a key gets no second copy of it. Profiles
-- and imports force row-level security on their owner too: each user is set in turn. The
-- definitions are written as `packages/import/profiles/statements/<key>.json` holds them (a test of
-- packages/core reads them here); characters beyond ASCII as escapes.
DO $$
DECLARE
  each_user text;
BEGIN
  FOR each_user IN SELECT id FROM auth_user ORDER BY id LOOP
    PERFORM set_config('gousset.user_id', each_user, true);

    WITH shipped (key, rank, name, header, definition) AS (
      VALUES
        ('fr-debit-credit', 1, 'French style: debit and credit columns', U&'date;date de valeur;libell\00e9;d\00e9bit;cr\00e9dit', '{"version":1,"description":"Guessed: a common style of French bank export, shipped with Gousset until 0.6, never checked on a real export. Three lines above the table (the account''s name, its number, the period), Windows-1252, a value date, money out and money in in two columns.","separator":";","encoding":"windows-1252","skipRows":3,"headerRow":true,"dateFormat":"DD/MM/YYYY","decimalMark":",","columns":{"bookedOn":1,"valueOn":2,"amount":{"kind":"debit-credit","debit":4,"credit":5},"label":3,"memo":null,"bankId":null,"currency":null}}'::jsonb),
        ('de-signed', 2, 'German style: one signed amount, value date', U&'buchungstag;wertstellung;verwendungszweck;betrag;w\00e4hrung', '{"version":1,"description":"Guessed: a common style of German bank export, shipped with Gousset until 0.6, never checked on a real export. Windows-1252, day.month.year, a value date, one signed amount and its currency.","separator":";","encoding":"windows-1252","skipRows":0,"headerRow":true,"dateFormat":"DD.MM.YYYY","decimalMark":",","columns":{"bookedOn":1,"valueOn":2,"amount":{"kind":"signed","column":4},"label":3,"memo":null,"bankId":null,"currency":5}}'::jsonb),
        ('uk-paid-out-in', 3, 'British style: paid out and paid in columns', 'date;type;description;paid out;paid in;balance', '{"version":1,"description":"Guessed: a common style of British bank export, shipped with Gousset until 0.6, never checked on a real export. Day first, money paid out and paid in in two columns; the balance column is left aside.","separator":",","encoding":"utf8","skipRows":0,"headerRow":true,"dateFormat":"DD/MM/YYYY","decimalMark":".","columns":{"bookedOn":1,"valueOn":null,"amount":{"kind":"debit-credit","debit":4,"credit":5},"label":3,"memo":null,"bankId":null,"currency":null}}'::jsonb),
        ('us-signed', 4, 'US style: one signed amount, month first', 'date;description;amount;running bal.', '{"version":1,"description":"Guessed: a common style of US bank export, shipped with Gousset until 0.6, never checked on a real export. Month first, one signed amount; the running balance is left aside.","separator":",","encoding":"utf8","skipRows":0,"headerRow":true,"dateFormat":"MM/DD/YYYY","decimalMark":".","columns":{"bookedOn":1,"valueOn":null,"amount":{"kind":"signed","column":3},"label":2,"memo":null,"bankId":null,"currency":null}}'::jsonb),
        ('paypal-activity', 5, 'PayPal activity', 'date;time;timezone;name;type;status;currency;gross;fee;net;from email address;to email address;transaction id;reference txn id;receipt id', '{"version":1,"description":"Guessed: PayPal''s Activity Download report, as PayPal''s public description of it tells, shipped with Gousset until 0.6, never checked on a real export. Its columns are found by their names, whichever others are selected; only the rows that moved the balance in the account''s currency count.","separator":",","encoding":"utf8","skipRows":0,"headerRow":true,"dateFormat":"MM/DD/YYYY","decimalMark":".","columns":{"bookedOn":1,"valueOn":null,"amount":{"kind":"signed","column":10},"label":4,"memo":5,"bankId":13,"currency":7},"layout":"paypal-activity"}'::jsonb)
    ), used AS (
      SELECT s.key, s.rank, s.name, s.header, s.definition
      FROM shipped s
      WHERE EXISTS (
          SELECT 1 FROM "import" i WHERE i.user_id = each_user AND i.shipped_profile = s.key
        )
        AND NOT EXISTS (
          SELECT 1 FROM import_profile p WHERE p.user_id = each_user AND p.library_key = s.key
        )
    ), oldest AS (
      SELECT coalesce(min(p.updated_at), now()) AS at
      FROM import_profile p
      WHERE p.user_id = each_user AND p.library_key IS NULL
    )
    INSERT INTO import_profile (
      user_id, name, kind, definition, header,
      library_key, library_version, library_definition, updated_at
    )
    SELECT each_user, u.name, 'statement', u.definition, u.header,
      u.key, 1, u.definition, o.at - make_interval(secs => u.rank / 1000.0)
    FROM used u CROSS JOIN oldest o;
  END LOOP;

  PERFORM set_config('gousset.user_id', '', true);
END
$$;
