-- #196: the well-known merchants' default categories. `category.preset` says which child of the
-- default set a category is (packages/core, `CategoryPreset`), one per user, so that a well-known
-- merchant finds it however the user renamed it; `*_known_merchants_marks` marks the categories of
-- every user who exists already. `auth_user.known_merchant_defaults_given` says whether the user's
-- merchants of a well-known name were given their default category: a user made before has merchants
-- recognition made without one, and is marked false, for the next boot's merchants job to give
-- theirs once; a user made from now on gets it as recognition makes each, and is marked true.
-- Drizzle writes the column with its final default, true, which would mark every existing user too:
-- the column is added false, then its default set to true.
ALTER TABLE "auth_user" ADD COLUMN "known_merchant_defaults_given" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "auth_user" ALTER COLUMN "known_merchant_defaults_given" SET DEFAULT true;--> statement-breakpoint
ALTER TABLE "category" ADD COLUMN "preset" text;--> statement-breakpoint
CREATE UNIQUE INDEX "category_one_per_preset" ON "category" ("user_id","preset") WHERE "preset" is not null;
