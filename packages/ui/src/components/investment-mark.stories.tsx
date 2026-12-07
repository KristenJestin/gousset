import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { InvestmentMark } from "./investment-mark";

/**
 * What a row of a list says in place of a category for a trade's cash line (#455): "Investment",
 * muted. Hover it or reach it with the keyboard: it counts in no month's figure. The same words name
 * it for screen readers.
 *
 * Motion: none; the word is static. Its tooltip fades in 150 ms, cut under reduced motion.
 *
 * Don't: put it on a deposit's or a withdrawal's line, which count as any line does, or make it a
 * filter: it is no category.
 */
const meta = {
  title: "Operations/InvestmentMark",
  component: InvestmentMark,
  decorators: [
    (Story) => (
      <div className="flex w-85 max-w-full items-center gap-2 text-sm">
        <span className="truncate">Purchase · 20 units</span>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof InvestmentMark>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const French: Story = {
  render: () => (
    <InFrench>
      <InvestmentMark />
    </InFrench>
  ),
};
