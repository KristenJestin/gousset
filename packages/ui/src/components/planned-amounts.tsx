/** One amount of a planned payment, already worded by the page. */
export type PlannedAmountRow = {
  /** The day it took effect, a stable key. */
  id: string;
  /** That day, worded ("from 5 Apr. 2026"). */
  from: string;
  /** The amount, "about" when approximate ("€29.99"). */
  amount: string;
};

export type PlannedAmountsProps = {
  /** The list's accessible name. */
  label: string;
  /** The amounts in the order they took effect, the latest last. */
  rows: ReadonlyArray<PlannedAmountRow>;
};

/**
 * A planned payment's amounts over time on its page (#449): each with the day it took effect, the
 * first from its start. The occurrences before a change keep the amount they had.
 *
 * Motion: none; the rows change in place when the payment is read again.
 */
export function PlannedAmounts({ label, rows }: PlannedAmountsProps) {
  return (
    <ul
      aria-label={label}
      data-slot="planned-amounts"
      className="flex flex-col divide-y rounded-lg border"
    >
      {rows.map((row) => (
        <li
          key={row.id}
          className="flex items-baseline justify-between gap-3 px-3 py-2 text-sm"
          data-slot="planned-amount"
        >
          <span className="min-w-0 text-muted-foreground">{row.from}</span>
          <span className="shrink-0 tabular-nums text-foreground">{row.amount}</span>
        </li>
      ))}
    </ul>
  );
}
