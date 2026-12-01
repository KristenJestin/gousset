ALTER TABLE "account" ADD COLUMN IF NOT EXISTS "issuer_aliases" text[] DEFAULT '{}'::text[] NOT NULL;
