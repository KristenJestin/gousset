import { cn } from "../lib/utils";

export type MonthSeparatorProps = {
  /** The month the lines under it belong to, already worded: "March", "December 2025". */
  month: string;
  /** Room on each side, as the rows of the list it sits in have (the operations' `px-3`). */
  inset?: boolean;
};

/**
 * Where a month starts in a list of lines, newest first (#456): the month the lines under it belong
 * to, its year with it when it is not the current one, in a band 32 px tall over the first of them.
 * Each line's day says its month too; the band is for the eye, hidden from screen readers so that
 * the month is not read twice, and it is no row of its own: never focused, never counted in the
 * list's size. Drawn by the server with the rows.
 *
 * Motion: none of its own; it comes and goes with the line under it.
 */
export function MonthSeparator({ month, inset = false }: MonthSeparatorProps) {
  return (
    <div
      aria-hidden="true"
      data-slot="month-separator"
      className={cn(
        "flex h-8 shrink-0 items-center border-b text-xs font-medium text-muted-foreground tabular-nums",
        inset && "px-3",
      )}
    >
      {month}
    </div>
  );
}
