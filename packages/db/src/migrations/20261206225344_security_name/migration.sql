CREATE TABLE "security_name" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"isin" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_name_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "security_name_user_id_name_key" UNIQUE("user_id","name"),
	CONSTRAINT "security_name_not_empty" CHECK ("name" <> ''),
	CONSTRAINT "security_name_isin_format" CHECK ("isin" ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$')
);
--> statement-breakpoint
ALTER TABLE "security_name" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "import" ADD COLUMN "security_names_asked" text[];--> statement-breakpoint
ALTER TABLE "security_name" ADD CONSTRAINT "security_name_user_id_auth_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "security_name_own_rows_only" ON "security_name" AS PERMISSIVE FOR ALL TO public USING ("user_id" = current_setting('gousset.user_id', true)) WITH CHECK ("user_id" = current_setting('gousset.user_id', true));