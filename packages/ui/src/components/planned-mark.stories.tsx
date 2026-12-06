import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { PlannedMark } from "./planned-mark";

/**
 * What a row of a list says of a line that paid a planned payment's occurrence (#454): the icon of
 * planned payments, small and muted. Hover it or reach it with the keyboard: the planned payment's
 * name and the day the occurrence was due, with the gap and what was planned when the amount
 * differs. The same words name it for screen readers.
 *
 * Motion: none; the mark is static. Its tooltip fades in 150 ms, cut under reduced motion.
 *
 * Don't: put it beside a line that paid no occurrence, or make it a way into the payment: a press on
 * it is its row's, whose detail links to the payment (`LinePlanned`).
 */
const meta = {
  title: "Operations/PlannedMark",
  component: PlannedMark,
  args: { payment: "Phone - Mobileco", day: "Mar 1" },
  decorators: [
    (Story) => (
      <div className="flex w-85 max-w-full items-center gap-2 text-sm">
        <span className="truncate">PRLV MOBILECO</span>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof PlannedMark>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The phone's bill, paid as planned. */
export const Default: Story = {};

/** A salary paid above what was planned: the mark says the gap. */
export const Changed: Story = {
  args: {
    payment: "Salary - Example Corp",
    day: "Mar 31",
    change: { gap: "+€53.40", expected: "€2,150.00" },
  },
};

export const French: Story = {
  render: () => (
    <InFrench>
      <PlannedMark
        payment="Salary - Example Corp"
        day="31 mars"
        change={{ gap: "+53,40 €", expected: "2 150,00 €" }}
      />
    </InFrench>
  ),
};
