import { area, curveLinear, curveStepAfter } from "d3-shape";

import { useHydrated } from "../hooks/use-hydrated";
import { useUiMessages } from "../hooks/use-ui-messages";
import type { ValueDay, ValueRow } from "../lib/chart-amounts";
import { formatChartDay, valueRows } from "../lib/chart-amounts";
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

export type { ValueDay } from "../lib/chart-amounts";

export type ValueChartProps = {
  /** One point per day its value is told, oldest first, in integer minor units of `currency`. */
  days: ReadonlyArray<ValueDay>;
  currency: string;
  /** What the chart shows, for assistive technology: "Northbank PEA's value over time". */
  label: string;
  /** What an empty frame says, in the page's words: why no value is told yet. */
  emptyText: string;
  /** Above the chart, at its left, in the page's words: "Since Jan 12, 2025". */
  title?: string;
  /**
   * Without a value (#511, decision 6): `days` carry what was put in alone, which the chart draws
   * alone, and this sentence under it says when the value starts ("The value line starts once
   * each position has a price.").
   */
  valueMissing?: string;
};

/** Room for the amounts on the left and the months and years along the bottom. */
const MARGIN = { top: 12, right: 16, bottom: 40, left: 52 };

/** What was put in: dashed, so that it reads apart from the value without its colour. */
const DASHES = "4 3";

/** A legend's mark and its words: the value's line, solid, or what was put in, dashed. */
function LegendItem({ label, dashed }: { label: string; dashed: boolean }) {
  return (
    <li className="flex items-center gap-1.5">
      <svg aria-hidden="true" width="16" height="8" className="overflow-visible">
        {dashed ? (
          <line
            x1="0"
            x2="16"
            y1="4"
            y2="4"
            strokeWidth="2"
            strokeDasharray={DASHES}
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

/** The value's area, the ink at a few percent under its line, down to the axis. */
function ValueArea({ rows }: { rows: ReadonlyArray<ValueRow> }) {
  const { xScale, yScale } = useChartStable();
  const [bottom = 0] = yScale.domain();

  const path = area<ValueRow>()
    .x((row) => xScale(row.date))
    .y0(yScale(bottom))
    .y1((row) => yScale(row.value))
    .curve(curveLinear)(rows);

  return path === null ? null : <path d={path} className="fill-chart-1/7" />;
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
  valueKnown,
}: {
  row: ValueRow;
  currency: string;
  locale: string;
  valueKnown: boolean;
}) {
  const messages = useUiMessages().investments;

  return (
    <div data-slot="value-tooltip" className="flex min-w-44 flex-col gap-1 px-3 py-2 text-sm">
      <span className="text-xs text-chart-tooltip-muted">
        {formatChartDay(row.date, locale, "UTC")}
      </span>
      {valueKnown ? (
        <TooltipAmount
          label={messages.value}
          minor={row.valueMinor}
          currency={currency}
          locale={locale}
        />
      ) : null}
      <TooltipAmount
        label={messages.putIn}
        minor={row.contributedMinor}
        currency={currency}
        locale={locale}
      />
      {valueKnown ? (
        <TooltipAmount
          label={messages.gain}
          minor={row.valueMinor - row.contributedMinor}
          currency={currency}
          locale={locale}
          sign="always"
        />
      ) : null}
    </div>
  );
}

/** The chart's frame when there is nothing to draw: the same size, why in a short sentence. */
function EmptyChart({ message }: { message: string }) {
  return (
    <div className="flex aspect-2/1 w-full items-center justify-center rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground lg:aspect-4/1">
      {message}
    </div>
  );
}

/**
 * An investment's value over time (#399, #511): its value as a solid line in the ink over its area,
 * what was put in, net, as dashed steps in the set-aside teal beneath it, the gap between them its
 * gain; euros on the left axis, months along the bottom with the year where it turns (decision 3).
 * Above it, its title and a legend that names each line with its last figure ("value, €9,148.81").
 * Bklit's line chart, a crosshair on hover and a sober tooltip with the day's figures, whose
 * amounts roll. The value goes straight from one day it is told to the next, as the core draws a
 * day between. Without a value (`valueMissing`), what was put in is drawn alone, and a sentence
 * says when the value starts (decision 6). Its figures open as a table for whoever does not read
 * the lines.
 *
 * Drawn once the page has hydrated: Bklit sizes its frame with `style` attributes, which the
 * Content Security Policy drops from the server's markup. Until then, a blank frame of the same
 * size holds its place: twice as wide as tall, four times from a large screen up.
 *
 * Motion: the lines are uncovered from the left in 300 ms (the design's longest motion, not
 * Bklit's 1.1 s), the axes staying still; hovering, the crosshair follows the pointer. Cut under
 * reduced motion, where the lines are drawn at once (`followReducedMotion`) and the crosshair
 * jumps.
 */
export function ValueChart({
  days,
  currency,
  label,
  emptyText,
  title,
  valueMissing,
}: ValueChartProps) {
  const messages = useUiMessages();
  const locale = messages.charts.locale;
  const words = messages.investments;
  const rows = valueRows(days, currency);
  const hydrated = useHydrated();
  const valueKnown = valueMissing === undefined;
  const last = rows.at(-1);
  const money = (minor: number) => formatMoney({ minor, currency }, { locale });

  return (
    <figure aria-label={label} data-slot="value-chart" className="flex w-full flex-col gap-2">
      {last === undefined ? null : (
        // On a phone the legend has a line of its own, under the title, as in the skeleton.
        <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4">
          {title === undefined ? null : <span className="text-sm font-medium">{title}</span>}
          <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground sm:ml-auto">
            {valueKnown ? (
              <LegendItem label={words.legendValue(money(last.valueMinor))} dashed={false} />
            ) : null}
            <LegendItem label={words.legendPutIn(money(last.contributedMinor))} dashed />
          </ul>
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyChart message={emptyText} />
      ) : !hydrated ? (
        <div className="aspect-2/1 w-full lg:aspect-4/1" />
      ) : (
        <LineChart
          data={rows}
          margin={MARGIN}
          animationDuration={duration.slow * 1000}
          aspectRatio=""
          className="aspect-2/1 lg:aspect-4/1"
        >
          <Grid />
          <MoneyAxis currency={currency} locale={locale} />
          <MonthAxis locale={locale} />
          {valueKnown ? <ValueArea rows={rows} /> : null}
          {/* What was put in moves on the day it moves: steps, never a slope between two days. */}
          <Line
            dataKey="contributed"
            curve={curveStepAfter}
            stroke="var(--chart-4)"
            strokeWidth={valueKnown ? 1.75 : 2}
            // Bklit dashes a line from an index on: from its first day, the whole of it.
            dashFromIndex={0}
            dashArray={DASHES}
            fadeEdges={false}
            showHighlight={false}
            showMarkers={rows.length === 1}
          />
          {/* Straight between two days told, as the core draws a day between: no overshoot. */}
          {valueKnown ? (
            <Line
              dataKey="value"
              curve={curveLinear}
              stroke="var(--chart-1)"
              strokeWidth={2}
              fadeEdges={false}
              showMarkers={rows.length === 1}
            />
          ) : null}
          <ChartTooltip
            showCrosshair
            showDatePill={false}
            content={({ index }) => {
              const row = rows[index];

              return row === undefined ? null : (
                <ValueTooltip
                  row={row}
                  currency={currency}
                  locale={locale}
                  valueKnown={valueKnown}
                />
              );
            }}
          />
        </LineChart>
      )}
      {valueMissing === undefined || rows.length === 0 ? null : (
        <p className="text-xs text-muted-foreground">{valueMissing}</p>
      )}
      {rows.length === 0 ? null : (
        <ChartFigures
          caption={label}
          columns={
            valueKnown
              ? [messages.charts.day, words.value, words.putIn]
              : [messages.charts.day, words.putIn]
          }
          rows={rows.map((row) => ({
            key: row.date.toISOString(),
            cells: valueKnown
              ? [
                  formatChartDay(row.date, locale, "UTC"),
                  money(row.valueMinor),
                  money(row.contributedMinor),
                ]
              : [formatChartDay(row.date, locale, "UTC"), money(row.contributedMinor)],
          }))}
        />
      )}
    </figure>
  );
}

/** The value chart on its way: its title and legend, the chart's place and its figures' button. */
export function ValueChartSkeleton() {
  return (
    <SkeletonFrame>
      <div data-slot="value-chart-skeleton" className="flex w-full flex-col gap-2">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex h-5 items-center">
            <Skeleton className="h-3 w-32" />
          </div>
          <div className="flex h-4 items-center gap-4">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-28" />
          </div>
        </div>
        <Skeleton className="aspect-2/1 w-full lg:aspect-4/1" />
        <ChartFiguresSkeleton />
      </div>
    </SkeletonFrame>
  );
}
