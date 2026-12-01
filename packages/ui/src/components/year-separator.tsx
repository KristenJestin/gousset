import { cn } from "../lib/utils";

export type YearSeparatorProps = {
  /** The year the lines under it belong to: "2024". */
  year: string;
  /** Room on each side, as the rows of the list it sits in have (the operations' `px-3`). */
  inset?: boolean;
};

/**
 * Where a list of lines, newest first, crosses into another year (#288): the year the lines under
 * it belong to, in a band 32 px tall over the first of them. Each line's day carries its year too;
 * the band is for the eye, hidden from screen readers so that the year is not read twice, and it
 * is no row of its own: never focused, never counted in the list's size. Drawn by the server with
 * the rows.
 *
 * Motion: none of its own; it comes and goes with the line under it.
 */
export function YearSeparator({ year, inset = false }: YearSeparatorProps) {
  return (
    <div
      aria-hidden="true"
      data-slot="year-separator"
      className={cn(
        "flex h-8 shrink-0 items-center border-b text-xs font-medium text-muted-foreground tabular-nums",
        inset && "px-3",
      )}
    >
      {year}
    </div>
  );
}
