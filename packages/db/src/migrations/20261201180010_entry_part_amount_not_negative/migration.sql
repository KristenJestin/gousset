-- A part of nothing (#286): the expense of a loan's instalment of capital alone, a zero-rate loan's,
-- keeps its entry (its category, its subjects) with a payment part of nothing, while the capital is
-- set aside; packages/core writes it nowhere else. The check is widened from `> 0` to `>= 0`: every
-- row it held still holds, none is changed. Each statement does nothing more the second time.
ALTER TABLE "entry_part" DROP CONSTRAINT IF EXISTS "entry_part_amount_positive";--> statement-breakpoint
ALTER TABLE "entry_part" DROP CONSTRAINT IF EXISTS "entry_part_amount_not_negative";--> statement-breakpoint
ALTER TABLE "entry_part" ADD CONSTRAINT "entry_part_amount_not_negative" CHECK ("amount_minor" >= 0);
