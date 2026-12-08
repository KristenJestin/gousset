// An investment account's operations folded by month (#511; docs/prototypes/1.0/04-investments.html,
// decision 5): months are the user's unit, so the latest month with operations is open, each of
// the two before it is one row, the rest of their year one row ("Earlier in 2026"), and each older
// year one row. Each row knows the days it covers, which the page reads when it opens.

/** How many operations an account has in one month, and how many of them are dividends. */
export type OperationMonthCount = {
  /** `YYYY-MM`. */
  readonly month: string;
  readonly operations: number;
  readonly dividends: number;
};

/** One row of the folded list: a month, the rest of a year, or a whole year. */
export type OperationFold = {
  readonly id: string;
  readonly kind: "month" | "earlier" | "year";
  readonly year: string;
  /** `YYYY-MM` for a month; null for a year or the rest of one. */
  readonly month: string | null;
  /** The days it covers, both included, `YYYY-MM-DD`. */
  readonly from: string;
  readonly to: string;
  readonly operations: number;
  readonly dividends: number;
};

/** The rows of an account's operations, and the month under way when it has none yet. */
export type OperationFolds = {
  readonly current: string | null;
  readonly folds: ReadonlyArray<OperationFold>;
};

/** How many months show alone, the latest of them open. */
const MONTHS_ALONE = 3;

/** The last day of a month `YYYY-MM`. */
function lastDayOf(month: string): string {
  const [year = 0, number = 1] = month.split("-").map(Number);

  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}

/** The month before `YYYY-MM`, as `YYYY-MM`. */
function monthBefore(month: string): string {
  const [year = 0, number = 1] = month.split("-").map(Number);

  return new Date(Date.UTC(year, number - 2, 1)).toISOString().slice(0, 7);
}

/**
 * The rows of an account's operations, newest first, from its months (newest first) and today
 * (`YYYY-MM-DD`); `current` is the month under way when it has no operation yet, which the list
 * says so above the rest ("December 2026 · none yet"), null otherwise.
 */
export function operationFolds(
  months: ReadonlyArray<OperationMonthCount>,
  today: string,
): OperationFolds {
  const under = today.slice(0, 7);
  const latest = months[0];

  if (latest === undefined) {
    return { current: null, folds: [] };
  }

  const alone = months.slice(0, MONTHS_ALONE).map((each): OperationFold => ({
    id: each.month,
    kind: "month",
    year: each.month.slice(0, 4),
    month: each.month,
    from: `${each.month}-01`,
    to: lastDayOf(each.month),
    operations: each.operations,
    dividends: each.dividends,
  }));

  const years = new Map<string, { operations: number; dividends: number }>();

  for (const each of months.slice(MONTHS_ALONE)) {
    const year = each.month.slice(0, 4);
    const counted = years.get(year) ?? { operations: 0, dividends: 0 };

    years.set(year, {
      operations: counted.operations + each.operations,
      dividends: counted.dividends + each.dividends,
    });
  }

  const rest = [...years].map(([year, counted]): OperationFold => {
    // A year with a month shown alone: its row is the rest of it, up to that month.
    const shown = alone.findLast((each) => each.year === year);

    return {
      id: shown === undefined ? year : `earlier-${year}`,
      kind: shown === undefined ? "year" : "earlier",
      year,
      month: null,
      from: `${year}-01-01`,
      to:
        shown?.month === null || shown === undefined
          ? `${year}-12-31`
          : lastDayOf(monthBefore(shown.month)),
      ...counted,
    };
  });

  return { current: latest.month < under ? under : null, folds: [...alone, ...rest] };
}
