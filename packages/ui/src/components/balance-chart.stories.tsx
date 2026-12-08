import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { BalanceChart, BalanceChartSkeleton } from "./balance-chart";
import type { BalanceDay } from "./balance-chart";

/** A month of a current account's balance, a dip around the rent then climbing back. */
const DAYS: ReadonlyArray<BalanceDay> = Array.from({ length: 31 }, (_, index) => {
  const day = index + 1;

  return {
    date: new Date(2026, 9, day),
    balanceMinor: 236_000 - Math.max(0, 30 - day) * 1800 - (day >= 5 ? 61_000 : 0),
  };
});

/** A loan's balance over a year: negative throughout, repaid down towards zero. */
const LOAN_DAYS: ReadonlyArray<BalanceDay> = Array.from({ length: 12 }, (_, month) => ({
  date: new Date(2026, month, 1),
  balanceMinor: -7_500_000 + month * 55_000,
}));

/** An investment account's cash: a deposit spent two days later, another on the last day. */
const CASH_DAYS: ReadonlyArray<BalanceDay> = Array.from({ length: 20 }, (_, index) => {
  const day = index + 1;
  const balanceMinor = day < 12 ? 5100 : day < 14 ? 40_100 : day < 20 ? 5400 : 40_400;

  return { date: new Date(Date.UTC(2026, 9, day)), balanceMinor };
});

/** A current account over twelve months, Dec 8, 2025 to Dec 7, 2026: paid on the 2nd, spent after. */
const YEAR_DAYS: ReadonlyArray<BalanceDay> = Array.from({ length: 365 }, (_, index) => {
  const date = new Date(Date.UTC(2025, 11, 8 + index));
  const day = date.getUTCDate();

  return { date, balanceMinor: 260_000 + (day >= 2 ? 291_100 : 0) - Math.min(day, 28) * 9500 };
});

/** A Livret A over twelve months, €250.00 paid in on the 20th of each month, under its cap. */
const LIVRET_DAYS: ReadonlyArray<BalanceDay> = Array.from({ length: 12 }, (_, month) => ({
  date: new Date(Date.UTC(2025, 11 + month, 20)),
  balanceMinor: 1_550_000 + month * 25_000,
}));

/** A home loan's capital owed, from 2024 to 2044, a point a year. */
const OWED_DAYS: ReadonlyArray<BalanceDay> = Array.from({ length: 21 }, (_, year) => ({
  date: new Date(Date.UTC(2024 + year, 0, 10)),
  balanceMinor: Math.round(18_000_000 * (1 - (year / 20) ** 1.3)),
}));

/**
 * An account's balance day by day (#509, decision 3): Bklit's line chart in steps, in the ink over
 * its area, euros on its axis and the year where it turns. A cap dotted, today marked on a chart
 * that goes past it. A loan's negative balance draws below zero.
 *
 * Loading: `BalanceChartSkeleton`, the chart's place at the same height.
 */
const meta = {
  title: "Accounts/BalanceChart",
  component: BalanceChart,
  args: {
    days: DAYS,
    currency: "EUR",
    label: "The current account's balance in October",
    valueLabel: "Balance",
  },
} satisfies Meta<typeof BalanceChart>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** A loan: the line sits below zero throughout. */
export const Loan: Story = {
  args: { days: LOAN_DAYS, label: "The home loan's balance over 2026", valueLabel: "Balance" },
};

/** A balance that jumps and comes back: flat from one day to the next, each change a step. */
export const Steps: Story = {
  args: { days: CASH_DAYS, label: "The PEA's cash in October" },
};

/** Twelve months of a current account, with its title and where it started. */
export const LastTwelveMonths: Story = {
  args: {
    days: YEAR_DAYS,
    label: "Balance of the current account, the last 12 months",
    title: "Balance, the last 12 months",
    aside: "from €5,386.88 on Dec 8, 2025",
  },
};

/** A Livret A under its cap: the cap dotted, named in the legend beside the balance. */
export const UnderItsCap: Story = {
  args: {
    days: LIVRET_DAYS,
    label: "Livret A, the last 12 months",
    title: "Balance, the last 12 months",
    valueLabel: "balance",
    cap: { minor: 2_295_000, label: "cap, €22,950.00" },
  },
};

/** A loan's capital owed to its end, today marked. */
export const CapitalOwed: Story = {
  args: {
    days: OWED_DAYS,
    label: "Capital owed, 2024 to 2044",
    title: "Capital owed, 2024 to 2044",
    aside: "today marked",
    valueLabel: "Capital owed",
    today: new Date(Date.UTC(2026, 11, 7)),
  },
};

export const Empty: Story = { args: { days: [] } };

export const Loading: Story = { render: () => <BalanceChartSkeleton /> };

export const French: Story = {
  render: (args) => (
    <InFrench>
      <BalanceChart {...args} />
    </InFrench>
  ),
};

export const Phone: Story = { globals: { viewport: { value: "mobile1", isRotated: false } } };
