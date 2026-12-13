import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { LinePurchase } from "./line-purchase";
import { TextLink } from "./text-link";

/**
 * The purchase paid in instalments a line pays one of (#576), a block of its detail: which
 * instalment (a link to the purchase), and how far it is paid with its total so far. Left out for
 * every other line.
 *
 * Motion: none of its own.
 */
const meta = {
  title: "Operations/LinePurchase",
  component: LinePurchase,
  args: {
    instalment: <TextLink href="#nordtech">Instalment 2 · NordTech</TextLink>,
    paid: "3 paid · count unknown · €123.90 so far",
  },
  decorators: [
    (Story) => (
      <div className="w-85 max-w-full">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof LinePurchase>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The issue's monitor, its count unknown: three instalments of 41.30 paid. */
export const Default: Story = {};

/** Its count given from the invoice: the second of four. */
export const Counted: Story = {
  args: {
    instalment: <TextLink href="#nordtech">Instalment 2 of 4 · NordTech</TextLink>,
    paid: "3 of 4 paid · €123.90 so far · last one Jun 15",
  },
};

export const French: Story = {
  render: () => (
    <InFrench>
      <LinePurchase
        instalment={<TextLink href="#nordtech">Échéance 2 · NordTech</TextLink>}
        paid="3 payées · nombre inconnu · 123,90 € jusqu'ici"
      />
    </InFrench>
  ),
};
