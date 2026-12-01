-- The migrator runs every pending migration in one transaction: an earlier one may leave checks of
-- deferred keys waiting (`entry`'s), and Postgres refuses to alter a table while they wait, as
-- `*_subjects` says. They are run now; it changes nothing the second time.
SET CONSTRAINTS ALL IMMEDIATE;--> statement-breakpoint
CREATE TABLE "institution" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"color" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "institution_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "institution_user_id_name_key" UNIQUE("user_id","name")
);
--> statement-breakpoint
ALTER TABLE "institution" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "institution_logo" (
	"institution_id" uuid PRIMARY KEY,
	"user_id" text NOT NULL,
	"media_type" text NOT NULL,
	"content" bytea NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "institution_logo_media_type" CHECK ("media_type" in ('image/png', 'image/jpeg', 'image/webp')),
	CONSTRAINT "institution_logo_size" CHECK (octet_length("content") between 1 and 262144)
);
--> statement-breakpoint
ALTER TABLE "institution_logo" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "account" ADD COLUMN "institution_id" uuid;--> statement-breakpoint
ALTER TABLE "institution" ADD CONSTRAINT "institution_user_id_auth_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "institution_logo" ADD CONSTRAINT "institution_logo_user_id_auth_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "institution_logo" ADD CONSTRAINT "institution_logo_institution_fk" FOREIGN KEY ("user_id","institution_id") REFERENCES "institution"("user_id","id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "institution_own_rows_only" ON "institution" AS PERMISSIVE FOR ALL TO public USING ("user_id" = current_setting('gousset.user_id', true)) WITH CHECK ("user_id" = current_setting('gousset.user_id', true));--> statement-breakpoint
CREATE POLICY "institution_logo_own_rows_only" ON "institution_logo" AS PERMISSIVE FOR ALL TO public USING ("user_id" = current_setting('gousset.user_id', true)) WITH CHECK ("user_id" = current_setting('gousset.user_id', true));
