-- One balance noted and one value of the cash alone a day (#253): `account_balance_one_noted_a_day`
-- adds `cash_only`, so that a balance noted while an investment account was kept by its balance
-- never blocks the day of a value of its cash once it is kept by its lines, nor the reverse. Rows
-- are untouched. Each statement leaves the same index the second time.
DROP INDEX IF EXISTS "account_balance_one_noted_a_day";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "account_balance_one_noted_a_day" ON "account_balance" ("account_id","day","cash_only") WHERE "source" = 'noted';
