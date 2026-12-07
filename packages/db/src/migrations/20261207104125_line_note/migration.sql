ALTER TABLE "statement_line" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "statement_line" ADD CONSTRAINT "statement_line_note_length" CHECK (char_length("note") between 1 and 500);