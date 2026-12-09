import type { AccountMonth } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import type { Money } from "@gousset/ui/lib/money";

// An account's lines folded by month (#509; docs/prototypes/1.0/02-account.html, decisions 5 and
// 10): the latest month open, the two before it a fold each, the rest of their year one fold
// ("Earlier in 2026"), each older year one; a savings account's, whose lines are few, a year at a
// time. Each fold knows the days it covers, which the page reads when it opens.

/** A fold of the lines and the days it covers, both included, `YYYY-MM-DD`. */
export type AccountFoldPeriod = {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly from: string;
  readonly to: string;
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

/** "December 2026". */
function monthTitle(month: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`));
}

/** The months of each year, summed: how many lines and their sum, newest year first. */
function byYear(months: ReadonlyArray<AccountMonth>) {
  const years = new Map<string, { lines: number; net: Money }>();

  for (const each of months) {
    const year = each.month.slice(0, 4);
    const counted = years.get(year) ?? { lines: 0, net: { minor: 0, currency: each.net.currency } };

    years.set(year, {
      lines: counted.lines + each.lines,
      net: { ...counted.net, minor: counted.net.minor + each.net.minor },
    });
  }

  return [...years];
}

/**
 * The folds of an account's lines from its months (newest first), by month or by year, each with
 * what it holds as `summary` words it ("9 lines · +€70.52").
 */
export function accountFolds(
  months: ReadonlyArray<AccountMonth>,
  by: "month" | "year",
  locale: string,
  summary: (count: number, net: Money) => string,
): ReadonlyArray<AccountFoldPeriod> {
  if (by === "year") {
    return byYear(months).map(([year, counted]) => ({
      id: year,
      title: year,
      summary: summary(counted.lines, counted.net),
      from: `${year}-01-01`,
      to: `${year}-12-31`,
    }));
  }

  const alone = months.slice(0, MONTHS_ALONE);

  const rest = byYear(months.slice(MONTHS_ALONE)).map(([year, counted]): AccountFoldPeriod => {
    // A year with a month shown alone: its fold is the rest of it, up to that month.
    const shown = alone.findLast((each) => each.month.startsWith(year));

    return {
      id: shown === undefined ? year : `earlier-${year}`,
      title: shown === undefined ? year : m.accountFoldEarlierIn({ year }),
      summary: summary(counted.lines, counted.net),
      from: `${year}-01-01`,
      to: shown === undefined ? `${year}-12-31` : lastDayOf(monthBefore(shown.month)),
    };
  });

  return [
    ...alone.map((each) => ({
      id: each.month,
      title: monthTitle(each.month, locale),
      summary: summary(each.lines, each.net),
      from: `${each.month}-01`,
      to: lastDayOf(each.month),
    })),
    ...rest,
  ];
}
