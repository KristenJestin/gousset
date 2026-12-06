import type { Meta, StoryObj } from "@storybook/react-vite";

import { MonthSeparator } from "./month-separator";

/**
 * Where a month starts in a list of lines, newest first (#456): its name, with its year when it is
 * not the current one, over the first of its lines. `OperationsList` and `AccountLines` draw it from
 * their rows' `month`, already worded in the user's language; see their `OverSeveralMonths` and
 * `OverSeveralYears` stories. Hidden from screen readers (each line's day says its month), never
 * focused, no row of its own.
 *
 * Motion: none of its own; it comes and goes with the line under it.
 *
 * Don't: say the year apart from the month, or give it an action.
 */
const meta = {
  title: "Data/MonthSeparator",
  component: MonthSeparator,
  args: { month: "December 2025" },
  render: (args) => (
    <div className="w-96 rounded-lg border bg-card text-sm">
      <div className="flex h-12 items-center px-3">Jan 23 · SAVINGS DEPOSIT</div>
      <MonthSeparator {...args} />
      <div className="flex h-12 items-center px-3">Dec 31, 2025 · SAVINGS INTEREST</div>
    </div>
  ),
} satisfies Meta<typeof MonthSeparator>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { inset: true } };
