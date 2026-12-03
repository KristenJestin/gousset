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
 * An investment's value over time, its net contributions as steps beneath it (#399): Bklit's line
 * chart. The gap between the two lines is the gain; below the steps, a loss.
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
  },
} satisfies Meta<typeof ValueChart>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** One balance noted: a dot, its contributions beside it. */
export const SingleDay: Story = { args: { days: NOTED.slice(-1) } };

/** Nothing told yet: the frame says why, in the page's words. */
export const Empty: Story = { args: { days: [] } };

export const Loading: Story = { render: () => <ValueChartSkeleton /> };

/** The skeleton beside the chart it stands for: the same height. */
export const LoadingBesideLoaded: Story = {
  render: (args) => (
    <div className="grid grid-cols-2 gap-6">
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
