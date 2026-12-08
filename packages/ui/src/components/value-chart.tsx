import { curveLinear, curveStepAfter } from "d3-shape";

import { useHydrated } from "../hooks/use-hydrated";
import { useUiMessages } from "../hooks/use-ui-messages";
import type { ValueDay, ValueRow } from "../lib/chart-amounts";
import { formatChartDay, valueRows } from "../lib/chart-amounts";
import { formatMoney } from "../lib/money";
import { duration } from "../lib/motion";
import { Grid } from "./charts/grid";
import { Line } from "./charts/line";
import { LineChart } from "./charts/line-chart";
import { ChartTooltip } from "./charts/tooltip/chart-tooltip";
import { XAxis } from "./charts/x-axis";
import { Amount } from "./amount";
import { ChartFigures, ChartFiguresSkeleton } from "./chart-figures";
import { Skeleton, SkeletonFrame } from "./skeleton";

export type { ValueDay } from "../lib/chart-amounts";

export type ValueChartProps = {
  /** One point per day its value is told, oldest first, in integer minor units of `currency`. */
  days: ReadonlyArray<ValueDay>;
  currency: string;
  /** What the chart shows, for assistive technology: "Northbank PEA's value over time". */
  label: string;
  /** What an empty frame says, in the page's words: why no value is told yet. */
  emptyText: string;
};

const MARGIN = { top: 16, right: 16, bottom: 32, left: 16 };

/** A legend's mark: the value's line, solid, or the contributions' steps, thinner and muted. */
function LegendItem({ label, steps }: { label: string; steps: boolean }) {
  return (
    <li className="flex items-center gap-1.5">
      <svg aria-hidden="true" width="16" height="8" className="overflow-visible">
        {steps ? (
          <polyline
            points="0,7 8,7 8,1 16,1"
            fill="none"
            strokeWidth="1.5"
            className="stroke-chart-4"
          />
        ) : (
          <line x1="0" x2="16" y1="4" y2="4" strokeWidth="2" className="stroke-chart-1" />
        )}
      </svg>
      {label}
    </li>
  );
}

/** One line of the tooltip: what it is and its amount, whose digits roll as it changes. */
function TooltipAmount({
  label,
  minor,
  currency,
  locale,
  sign,
}: {
  label: string;
  minor: number;
  currency: string;
  locale: string;
  sign?: "always";
}) {
  const money = { minor, currency };

  return (
    <div className="flex items-center justify-between gap-6">
      <span className="text-chart-tooltip-muted">{label}</span>
      <span className="font-medium text-chart-tooltip-foreground tabular-nums">
        <span className="sr-only">{formatMoney(money, { locale, sign })}</span>
        {/* `Amount` rolls its digits without injecting a style (NumberFlow does, which the CSP forbids). */}
        <span aria-hidden="true">
          <Amount value={money} locale={locale} size="sm" sign={sign} />
        </span>
      </span>
    </div>
  );
}

function ValueTooltip({
  row,
  currency,
  locale,
}: {
  row: ValueRow;
  currency: string;
  locale: string;
}) {
  const messages = useUiMessages().investments;

  return (
    <div data-slot="value-tooltip" className="flex min-w-44 flex-col gap-1 px-3 py-2 text-sm">
      <span className="text-xs text-chart-tooltip-muted">
        {formatChartDay(row.date, locale, "UTC")}
      </span>
      <TooltipAmount
        label={messages.value}
        minor={row.valueMinor}
        currency={currency}
        locale={locale}
      />
      <TooltipAmount
        label={messages.contributed}
        minor={row.contributedMinor}
        currency={currency}
        locale={locale}
      />
      <TooltipAmount
        label={messages.gain}
        minor={row.valueMinor - row.contributedMinor}
        currency={currency}
        locale={locale}
        sign="always"
      />
    </div>
  );
}

/** The chart's frame when there is nothing to draw: the same size, why in a short sentence. */
function EmptyChart({ message }: { message: string }) {
  return (
    <div className="flex aspect-2/1 w-full items-center justify-center rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
      {message}
    </div>
  );
}

/**
 * An investment's value over time (#399): its value as a line, its net contributions cumulated as
 * steps beneath it, the gap between them its gain; Bklit's line chart, a crosshair on hover and a
 * sober tooltip with the day's value, contributions and gain, whose amounts roll. The value goes
 * straight from one day it is told to the next, as the core draws a day between. Its figures open
 * as a table for whoever does not read the lines.
 *
 * Drawn once the page has hydrated: Bklit sizes its frame with `style` attributes, which the
 * Content Security Policy drops from the server's markup. Until then, a blank frame of the same
 * size holds its place.
 *
 * Motion: the lines are uncovered from the left in 300 ms (the design's longest motion, not
 * Bklit's 1.1 s); cut under reduced motion, where they are drawn at once (`followReducedMotion`).
 */
export function ValueChart({ days, currency, label, emptyText }: ValueChartProps) {
  const messages = useUiMessages();
  const locale = messages.charts.locale;
  const words = messages.investments;
  const rows = valueRows(days, currency);
  const hydrated = useHydrated();

  return (
    <figure aria-label={label} data-slot="value-chart" className="flex w-full flex-col gap-3">
      {rows.length === 0 ? null : (
        <ul className="flex h-5 items-center gap-4 text-xs text-muted-foreground">
          <LegendItem label={words.value} steps={false} />
          <LegendItem label={words.contributed} steps />
        </ul>
      )}
      {rows.length === 0 ? (
        <EmptyChart message={emptyText} />
      ) : !hydrated ? (
        <div className="aspect-2/1 w-full" />
      ) : (
        <LineChart data={rows} margin={MARGIN} animationDuration={duration.slow * 1000}>
          <Grid />
          {/* What was put in moves on the day it moves: steps, never a slope between two days. */}
          <Line
            dataKey="contributed"
            curve={curveStepAfter}
            stroke="var(--chart-4)"
            strokeWidth={1.5}
            fadeEdges={false}
            showHighlight={false}
          />
          {/* Straight between two days told, as the core draws a day between: no overshoot. */}
          <Line
            dataKey="value"
            curve={curveLinear}
            stroke="var(--chart-1)"
            strokeWidth={2}
            fadeEdges={false}
            showMarkers={rows.length === 1}
          />
          <XAxis labels={rows.map((row) => formatChartDay(row.date, locale, "UTC"))} />
          <ChartTooltip
            showCrosshair
            showDatePill={false}
            content={({ index }) => {
              const row = rows[index];

              return row === undefined ? null : (
                <ValueTooltip row={row} currency={currency} locale={locale} />
              );
            }}
          />
        </LineChart>
      )}
      {rows.length === 0 ? null : (
        <ChartFigures
          caption={label}
          columns={[messages.charts.day, words.value, words.contributed]}
          rows={rows.map((row) => ({
            key: row.date.toISOString(),
            cells: [
              formatChartDay(row.date, locale, "UTC"),
              formatMoney({ minor: row.valueMinor, currency }, { locale }),
              formatMoney({ minor: row.contributedMinor, currency }, { locale }),
            ],
          }))}
        />
      )}
    </figure>
  );
}

/** The value chart on its way: the legend's place, the chart's and its figures' button. */
export function ValueChartSkeleton() {
  return (
    <SkeletonFrame>
      <div data-slot="value-chart-skeleton" className="flex w-full flex-col gap-3">
        <div className="flex h-5 items-center gap-4">
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-3 w-28" />
        </div>
        <Skeleton className="aspect-2/1 w-full" />
        <ChartFiguresSkeleton />
      </div>
    </SkeletonFrame>
  );
}
