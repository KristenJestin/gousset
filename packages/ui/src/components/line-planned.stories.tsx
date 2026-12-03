import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { LinePlanned } from "./line-planned";
import { TextLink } from "./text-link";

const wait = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 600);
  });

/**
 * What a line paid (#282; docs/wireframes, screen 16), a block of its detail: the planned
 * payment's name (a link to its page), the occurrence's day, what was expected and the gap when
 * the amount changed, and Unlink. Left out for a line that paid none.
 *
 * Motion: none of its own; Unlink is busy while it is sent.
 */
const meta = {
  title: "Operations/LinePlanned",
  component: LinePlanned,
  args: {
    payment: <TextLink href="#car-insurance">Car insurance</TextLink>,
    day: "Mar 15",
    expected: "about €640.00 ±5% expected · changed +€12.10",
    onUnlink: wait,
  },
  decorators: [
    (Story) => (
      <div className="w-85 max-w-full">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof LinePlanned>;

export default meta;

type Story = StoryObj<typeof meta>;

/** #277's car insurance: 652.10 paid of about 640.00. */
export const Default: Story = {};

/** The phone's bill, paid as planned. */
export const Exact: Story = {
  args: {
    payment: <TextLink href="#phone">Phone - Mobileco</TextLink>,
    day: "Mar 1",
    expected: "€9.99 expected",
  },
};

export const French: Story = {
  render: (args) => (
    <InFrench>
      <LinePlanned {...args} expected="environ 640,00 € ±5 % attendus · modifié de +12,10 €" />
    </InFrench>
  ),
};
