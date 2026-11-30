CREATE TABLE "security_manual_price" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"user_id" text NOT NULL,
	"security_id" uuid NOT NULL,
	"day" date NOT NULL,
	"price" numeric NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_manual_price_user_id_id_key" UNIQUE("user_id","id"),
	CONSTRAINT "security_manual_price_user_id_security_id_day_key" UNIQUE("user_id","security_id","day"),
	CONSTRAINT "security_manual_price_positive" CHECK ("price" > 0)
);
--> statement-breakpoint
ALTER TABLE "security_manual_price" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "security_price" (
	"isin" text NOT NULL,
	"day" date NOT NULL,
	"price" numeric NOT NULL,
	"currency" text NOT NULL,
	"source" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_price_pkey" PRIMARY KEY("isin","day"),
	CONSTRAINT "security_price_isin_format" CHECK ("isin" ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'),
	CONSTRAINT "security_price_currency_iso_4217" CHECK ("currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "security_price_positive" CHECK ("price" > 0)
);
--> statement-breakpoint
ALTER TABLE "security_price" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "security_symbol" (
	"source" text NOT NULL,
	"isin" text NOT NULL,
	"symbol" text,
	"looked_up_at" timestamp with time zone DEFAULT now() NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"failed_at" timestamp with time zone,
	CONSTRAINT "security_symbol_pkey" PRIMARY KEY("source","isin"),
	CONSTRAINT "security_symbol_isin_format" CHECK ("isin" ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$')
);
--> statement-breakpoint
ALTER TABLE "security_symbol" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "installation_settings" ADD COLUMN "prices_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "installation_settings" ADD COLUMN "price_source" text;--> statement-breakpoint
ALTER TABLE "installation_settings" ADD COLUMN "prices_succeeded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "installation_settings" ADD COLUMN "prices_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "security_manual_price" ADD CONSTRAINT "security_manual_price_user_id_auth_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "security_manual_price" ADD CONSTRAINT "security_manual_price_security_fk" FOREIGN KEY ("user_id","security_id") REFERENCES "security"("user_id","id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "security_manual_price_own_rows_only" ON "security_manual_price" AS PERMISSIVE FOR ALL TO public USING ("user_id" = current_setting('gousset.user_id', true)) WITH CHECK ("user_id" = current_setting('gousset.user_id', true));
