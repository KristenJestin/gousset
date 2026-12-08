import { area, curveStepAfter } from "d3-shape";

import { useHydrated } from "../hooks/use-hydrated";
import { useUiMessages } from "../hooks/use-ui-messages";
import type { BalanceDay, BalanceRow } from "../lib/chart-amounts";
import { balanceRows, formatChartDay, toChartValue } from "../lib/chart-amounts";
import { formatMoney } from "../lib/money";
import { duration } from "../lib/motion";
import { useChartStable } from "./charts/chart-context";
import { Grid } from "./charts/grid";
import { Line } from "./charts/line";
import { LineChart } from "./charts/line-chart";
import { ChartTooltip } from "./charts/tooltip/chart-tooltip";
import { Amount } from "./amount";
import { MoneyAxis, MonthAxis } from "./chart-axes";
import { ChartFigures, ChartFiguresSkeleton } from "./chart-figures";
import { Skeleton, SkeletonFrame } from "./skeleton";

export type { BalanceDay } from "../lib/chart-amounts";

export type BalanceChartProps = {
  /** One point per day, in integer minor units; negative for a loan. */
  days: ReadonlyArray<BalanceDay>;
  currency: string;
  /** What the chart shows, for assistive technology: "The current account's balance over time". */
  label: string;
  /** What the line holds, in the tooltip: "Balance". */
  valueLabel: string;
  /** Above the chart, at its left, already worded: "Balance, the last 12 months". */
  title?: string;
  /** At the end of the title's line, small and grey: "from €5,386.88 on Dec 8, 2025". */
  aside?: string;
  /**
   * A reference dotted across the chart in the muted grey (decision 3): a Livret A's cap, in minor
   * units, with its words in the legend ("cap, €22,950.00"), beside the line's (`valueLabel`).
   */
  cap?: { minor: number; label: string };
  /** A chart that goes past today (a loan's schedule): a thin line marks today. */
  today?: Date;
};

/** Room for the amounts on the left and the months and years along the bottom. */
const MARGIN = { top: 12, right: 16, bottom: 40, left: 56 };

/** A reference's dots: short, so that they never read as the line. */
const DOTS = "2 3";

/** One day as drawn, with the cap's height when there is one. */
type DrawnRow = BalanceRow & { cap?: number };

/** The balance's area, the ink at a few percent under its steps, down to the axis. */
function BalanceArea({ rows }: { rows: ReadonlyArray<DrawnRow> }) {
  const { xScale, yScale } = useChartStable();
  const [bottom = 0] = yScale.domain();

  const path = area<DrawnRow>()
    .x((row) => xScale(row.date))
    .y0(yScale(Math.max(bottom, 0)))
    .y1((row) => yScale(row.value))
    .curve(curveStepAfter)(rows);

  return path === null ? null : <path d={path} className="fill-chart-1/7" />;
}

/** Today, on a chart that goes past it: a thin line from top to bottom. */
function TodayLine({ today }: { today: Date }) {
  const { xScale, innerHeight } = useChartStable();
  const x = xScale(today);

  return (
    <line
      data-slot="balance-chart-today"
      x1={x}
      x2={x}
      y1={0}
      y2={innerHeight}
      strokeWidth={1}
      className="stroke-foreground"
    />
  );
}

/** A legend's mark and its words: the line, solid, or a reference, dotted. */
function LegendItem({ label, dotted }: { label: string; dotted: boolean }) {
  return (
    <li className="flex items-center gap-1.5">
      <svg aria-hidden="true" width="16" height="8" className="overflow-visible">
        <line
          x1="0"
          x2="16"
          y1="4"
          y2="4"
          strokeWidth="2"
          strokeDasharray={dotted ? DOTS : undefined}
          className={dotted ? "stroke-chart-2" : "stroke-chart-1"}
        />
      </svg>
      {label}
    </li>
  );
}

function BalanceTooltip({
  row,
  currency,
  locale,
  valueLabel,
}: {
  row: BalanceRow;
  currency: string;
  locale: string;
  valueLabel: string;
}) {
  const money = { minor: row.minor, currency };

  return (
    <div data-slot="balance-tooltip" className="flex min-w-40 flex-col gap-1 px-3 py-2 text-sm">
      <span className="text-xs text-chart-tooltip-muted">
        {formatChartDay(row.date, locale, "UTC")}
      </span>
      <div className="flex items-center justify-between gap-6">
        <span className="text-chart-tooltip-muted">{valueLabel}</span>
        <span className="font-medium text-chart-tooltip-foreground tabular-nums">
          <span className="sr-only">{formatMoney(money, { locale })}</span>
          {/* `Amount` rolls its digits without injecting a style (NumberFlow does, which the CSP forbids). */}
          <span aria-hidden="true">
            <Amount value={money} locale={locale} size="sm" />
          </span>
        </span>
      </div>
    </div>
  );
}

/** The chart's frame when there is nothing to draw: the same size, a short message. */
function EmptyChart({ message }: { message: string }) {
  return (
    <div className="flex aspect-2/1 w-full items-center justify-center rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground lg:aspect-4/1">
      {message}
    </div>
  );
}

/**
 * An account's balance day by day (#509; docs/prototypes/1.0/02-account.html, decision 3): Bklit's
 * line chart in steps, since a balance changes on a day and stays, drawn in the ink over its area;
 * euros on the left axis, months along the bottom with the year where it turns. A `cap` (a Livret
 * A's) is dotted across it in the muted grey and named in the legend; `today` marks today on a
 * chart that goes past it (a loan's capital owed). A crosshair on hover and a sober tooltip whose
 * amount rolls. A loan's balance, negative, draws below zero (Bklit's y-domain pads a negative
 * minimum, no special casing needed here). Its figures open as a table for whoever does not read
 * the line.
 *
 * Drawn once the page has hydrated: Bklit sizes its frame with `style` attributes, which the
 * Content Security Policy drops from the server's markup. Until then, a blank frame of the same
 * size holds its place: twice as wide as tall, four times from a large screen up.
 *
 * Motion: the line is uncovered from the left in 300 ms, the axes staying still; the crosshair
 * follows the pointer. Cut under reduced motion, where the line is drawn at once.
 */
export function BalanceChart({
  days,
  currency,
  label,
  valueLabel,
  title,
  aside,
  cap,
  today,
}: BalanceChartProps) {
  const messages = useUiMessages();
  const locale = messages.charts.locale;
  const capMajor = cap === undefined ? undefined : toChartValue({ minor: cap.minor, currency });

  const rows: ReadonlyArray<DrawnRow> = balanceRows(days, currency).map((row) =>
    capMajor === undefined ? row : { ...row, cap: capMajor },
  );

  const hydrated = useHydrated();
  const headed = title !== undefined || aside !== undefined || cap !== undefined;

  return (
    <figure aria-label={label} data-slot="balance-chart" className="flex w-full flex-col gap-3">
      {headed ? (
        <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4">
          {title === undefined ? null : <span className="text-sm font-medium">{title}</span>}
          {cap === undefined ? (
            aside === undefined ? null : (
              <span className="text-xs text-muted-foreground sm:ml-auto">{aside}</span>
            )
          ) : (
            <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground sm:ml-auto">
              <LegendItem label={valueLabel} dotted={false} />
              <LegendItem label={cap.label} dotted />
            </ul>
          )}
        </div>
      ) : null}
      {rows.length === 0 ? (
        <EmptyChart message={messages.charts.empty} />
      ) : !hydrated ? (
        <div className="aspect-2/1 w-full lg:aspect-4/1" />
      ) : (
        <LineChart
          data={[...rows]}
          margin={MARGIN}
          aspectRatio=""
          className="aspect-2/1 lg:aspect-4/1"
          // The design's longest motion (300 ms), not Bklit's 1.1 s; reduced motion skips it
          // (`followReducedMotion`).
          animationDuration={duration.slow * 1000}
        >
          <Grid />
          <MoneyAxis currency={currency} locale={locale} />
          <MonthAxis locale={locale} />
          <BalanceArea rows={rows} />
          {capMajor === undefined ? null : (
            <Line
              dataKey="cap"
              curve={curveStepAfter}
              stroke="var(--chart-2)"
              strokeWidth={1.5}
              // Bklit dashes a line from an index on: from its first day, the whole of it.
              dashFromIndex={0}
              dashArray={DOTS}
              fadeEdges={false}
              showHighlight={false}
              showMarkers={false}
            />
          )}
          {/* A day's balance holds until the next: a step, never a value the account never had. */}
          <Line
            dataKey="value"
            curve={curveStepAfter}
            stroke="var(--chart-1)"
            strokeWidth={2}
            fadeEdges={false}
            showMarkers={rows.length === 1}
          />
          {today === undefined ? null : <TodayLine today={today} />}
          <ChartTooltip
            showCrosshair
            showDatePill={false}
            content={({ index }) => {
              const row = rows[index];

              return row === undefined ? null : (
                <BalanceTooltip
                  row={row}
                  currency={currency}
                  locale={locale}
                  valueLabel={valueLabel}
                />
              );
            }}
          />
        </LineChart>
      )}
      {rows.length === 0 ? null : (
        <ChartFigures
          caption={label}
          columns={[messages.charts.day, valueLabel]}
          rows={rows.map((row) => ({
            key: row.date.toISOString(),
            cells: [
              formatChartDay(row.date, locale, "UTC"),
              formatMoney({ minor: row.minor, currency }, { locale }),
            ],
          }))}
        />
      )}
    </figure>
  );
}

/** The balance chart on its way: the legend's place and the chart's, at the same height. */
export function BalanceChartSkeleton() {
  return (
    <SkeletonFrame>
      <div data-slot="balance-chart-skeleton" className="flex w-full flex-col gap-3">
        <Skeleton className="aspect-2/1 w-full lg:aspect-4/1" />
        <ChartFiguresSkeleton />
      </div>
    </SkeletonFrame>
  );
}
