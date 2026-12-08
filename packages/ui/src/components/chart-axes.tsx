import { useChartStable } from "./charts/chart-context";

// The axes a money chart reads by (#511; docs/prototypes/1.0/04-investments.html, decision 3): its
// amounts on the left, in the currency, and its months along the bottom with the year where it
// turns, so that two Januaries are never read as one. Bklit's own axis has no year and no amount;
// these sit in its chart as its axes do, read its scales, and stay still while its lines are
// uncovered (their names are the ones Bklit keeps out of its reveal clip).

/** The steps between two month labels, the fewest that leave each label room. */
const MONTH_STEPS = [1, 3, 6] as const;

/** The room a month's short name needs, in pixels. */
const MONTH_ROOM = 64;

/** The amounts on the vertical axis: three on a short chart, five on a tall one. */
const tickCount = (innerHeight: number) => (innerHeight < 160 ? 3 : 5);

/**
 * The chart's amounts, on the left of its frame, in the page's language: "€0", "€2.5K", "€10K".
 * Drawn once the chart is sized; the frame's left margin holds them.
 */
export function MoneyAxis({ currency, locale }: { currency: string; locale: string }) {
  const { yScale, innerHeight } = useChartStable();

  const compact = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: 1,
  });

  return (
    <g aria-hidden="true" data-slot="money-axis" className="fill-current text-chart-label">
      {yScale.ticks(tickCount(innerHeight)).map((tick) => (
        <text
          key={tick}
          x={-8}
          y={yScale(tick)}
          dy="0.32em"
          textAnchor="end"
          className="text-xs tabular-nums"
        >
          {compact.format(tick)}
        </text>
      ))}
    </g>
  );
}

// Bklit keeps its axes out of the clip that uncovers the lines: by their name.
MoneyAxis.displayName = "YAxis";

/** The first day of each month from `start` to `end`, UTC, both bank days at midnight. */
function monthsBetween(start: Date, end: Date): ReadonlyArray<Date> {
  const months: Array<Date> = [];

  for (
    let month = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    month <= end;
    month = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1))
  ) {
    months.push(month);
  }

  return months;
}

/**
 * The chart's months along its bottom, every one, three or six as the width allows, and under them
 * the year: at the start of the chart, then a thin line and the year where each January begins.
 */
export function MonthAxis({ locale }: { locale: string }) {
  const { xScale, innerWidth, innerHeight } = useChartStable();
  const [start, end] = xScale.domain();

  if (start === undefined || end === undefined) {
    return null;
  }

  const months = monthsBetween(start, end);
  const perMonth = innerWidth / Math.max(months.length, 1);
  const step = MONTH_STEPS.find((each) => each * perMonth >= MONTH_ROOM);
  const name = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
  const turns = months.filter((month) => month.getUTCMonth() === 0);

  const labelled =
    step === undefined
      ? []
      : months.filter((month) => month.getUTCMonth() !== 0 && month.getUTCMonth() % step === 0);

  const years = [
    { at: start, year: start.getUTCFullYear() },
    ...turns.map((month) => ({ at: month, year: month.getUTCFullYear() })),
  ].filter((each, index, all) => index === 0 || all[index - 1]?.year !== each.year);

  return (
    <g aria-hidden="true" data-slot="month-axis" className="fill-current text-chart-label">
      {labelled.map((month) => (
        <text
          key={month.toISOString()}
          x={xScale(month)}
          y={innerHeight + 18}
          textAnchor="middle"
          className="text-xs"
        >
          {name.format(month)}
        </text>
      ))}
      {years.map((each) => {
        const x = xScale(each.at);

        return (
          <g key={each.year}>
            {each.at === start ? null : (
              <line
                x1={x}
                x2={x}
                y1={0}
                y2={innerHeight}
                strokeWidth={1}
                className="stroke-border"
              />
            )}
            <text
              x={x + 4}
              y={innerHeight + 34}
              data-slot="axis-year"
              className="text-xs font-medium"
            >
              {each.year}
            </text>
          </g>
        );
      })}
    </g>
  );
}

// As `MoneyAxis`: out of the reveal clip, still while the lines are uncovered.
MonthAxis.displayName = "XAxis";
