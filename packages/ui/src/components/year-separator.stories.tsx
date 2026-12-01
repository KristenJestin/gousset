import type { Meta, StoryObj } from "@storybook/react-vite";

import { YearSeparator } from "./year-separator";

/**
 * Where a list of lines, newest first, crosses into another year (#288): the year the lines under
 * it belong to, over the first of them. `OperationsList` and `AccountLines` draw it from their
 * rows' `year`; see their `OverSeveralYears` stories. Hidden from screen readers (each line's day
 * says its year), never focused, no row of its own.
 *
 * Motion: none of its own; it comes and goes with the line under it.
 *
 * Don't: draw it over lines of the current year, or give it an action.
 */
const meta = {
  title: "Data/YearSeparator",
  component: YearSeparator,
  args: { year: "2024" },
  render: (args) => (
    <div className="w-96 rounded-lg border bg-card text-sm">
      <div className="flex h-12 items-center px-3">Dec 3 · SAVINGS DEPOSIT</div>
      <YearSeparator {...args} />
      <div className="flex h-12 items-center px-3">Dec 31, 2024 · SAVINGS INTEREST</div>
    </div>
  ),
} satisfies Meta<typeof YearSeparator>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { inset: true } };
