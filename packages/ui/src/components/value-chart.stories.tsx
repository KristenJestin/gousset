import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { ValueChart, ValueChartSkeleton } from "./value-chart";
import type { ValueDay } from "./value-chart";

/** A day of the chart, as a bank day: UTC midnight. */
const dayOf = (day: string, valueMinor: number, contributedMinor: number): ValueDay => ({
  date: new Date(`${day}T00:00:00Z`),
  valueMinor,
  contributedMinor,
});

/**
 * #399's invented PEA at Northbank, kept by its balance: three balances noted, the last 812.30 EUR
 * on 20 November 2026, against 750.00 EUR paid in, 250.00 of it on 15 October, a day drawn between
 * two balances.
 */
const NOTED: ReadonlyArray<ValueDay> = [
  dayOf("2026-09-30", 51_200, 50_000),
  dayOf("2026-10-15", 63_877, 75_000),
  dayOf("2026-10-31", 77_400, 75_000),
  dayOf("2026-11-20", 81_230, 75_000),
];

/**
 * Two years of a PEA kept by its lines (#511): 4,050.00 EUR paid in since March 2025, worth
 * 4,317.94 EUR on 23 October 2026; the axis says 2025 and 2026 where each begins.
 */
const TWO_YEARS: ReadonlyArray<ValueDay> = [
  dayOf("2025-03-14", 100_000, 100_000),
  dayOf("2025-06-30", 152_380, 150_000),
  dayOf("2025-08-29", 208_900, 210_000),
  dayOf("2025-12-31", 271_520, 260_000),
  dayOf("2026-02-27", 318_040, 310_000),
  dayOf("2026-06-30", 371_830, 360_000),
  dayOf("2026-08-31", 404_480, 405_000),
  dayOf("2026-10-23", 431_794, 405_000),
];

/**
 * An investment's value over time, its net contributions as dashed steps beneath it (#399, #511):
 * Bklit's line chart, euros on its axis, months and the year where it turns. The gap between the
 * two lines is the gain; below the steps, a loss.
 *
 * Loading: `ValueChartSkeleton`, the chart's place at the same height.
 */
const meta = {
  title: "Charts/Value chart",
  component: ValueChart,
  args: {
    days: NOTED,
    currency: "EUR",
    label: "Value of Northbank PEA over time, with its net contributions",
    emptyText: "No balance noted yet: its value over time starts with the first one.",
    title: "Since Sept 30, 2026",
  },
} satisfies Meta<typeof ValueChart>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Over two years: the year written where each begins, the legend with the last figures. */
export const TwoYears: Story = { args: { days: TWO_YEARS, title: "Since Mar 14, 2025" } };

export const TwoYearsPhone: Story = {
  ...TwoYears,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/**
 * Without a price (#511, decision 6): what was put in alone, dashed, and when the value starts;
 * the legend names only what is drawn.
 */
export const WithoutValue: Story = {
  args: {
    days: TWO_YEARS.map((day) => ({ ...day, valueMinor: day.contributedMinor })),
    title: "Since Mar 14, 2025",
    valueMissing: "The value line starts once each position has a price.",
  },
};

/** One balance noted: a dot, its contributions beside it. */
export const SingleDay: Story = { args: { days: NOTED.slice(-1) } };

/** Nothing told yet: the frame says why, in the page's words. */
export const Empty: Story = { args: { days: [] } };

export const Loading: Story = { render: () => <ValueChartSkeleton /> };

/** The skeleton beside the chart it stands for, under it on a phone: the same height. */
export const LoadingBesideLoaded: Story = {
  render: (args) => (
    <div className="grid gap-6 sm:grid-cols-2">
      <div data-testid="skeleton">
        <ValueChartSkeleton />
      </div>
      <ValueChart {...args} />
    </div>
  ),
};

export const French: Story = {
  render: (args) => (
    <InFrench>
      <ValueChart {...args} />
    </InFrench>
  ),
};

export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
