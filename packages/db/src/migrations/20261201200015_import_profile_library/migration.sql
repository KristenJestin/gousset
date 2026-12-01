ALTER TABLE "import_profile" ADD COLUMN "library_key" text;--> statement-breakpoint
ALTER TABLE "import_profile" ADD COLUMN "library_version" integer;--> statement-breakpoint
ALTER TABLE "import_profile" ADD COLUMN "library_definition" jsonb;--> statement-breakpoint
ALTER TABLE "import_profile" ADD COLUMN "library_updated_from" integer;--> statement-breakpoint
ALTER TABLE "import_profile" ADD COLUMN "library_kept_version" integer;--> statement-breakpoint
ALTER TABLE "import_profile" ADD CONSTRAINT "import_profile_library_whole" CHECK (("library_key" is null) = ("library_version" is null) and ("library_key" is null) = ("library_definition" is null));--> statement-breakpoint
ALTER TABLE "import_profile" ADD CONSTRAINT "import_profile_library_notes" CHECK ("library_key" is not null or ("library_updated_from" is null and "library_kept_version" is null));
