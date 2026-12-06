import type { Meta, StoryObj } from "@storybook/react-vite";

import { PlannedAmounts } from "./planned-amounts";

/**
 * A planned payment's amounts over time (#449): each with the day it took effect, the first from its
 * start, the latest last. The occurrences before a change keep the amount they had. Invented: the
 * "Internet - Netco" box, 24.99 from its start, 29.99 from 5 April 2026.
 *
 * Motion: none; the rows change in place.
 *
 * Don't: list a payment whose amount never changed: its amount figure says it.
 */
const meta = {
  title: "Planned/PlannedAmounts",
  component: PlannedAmounts,
  args: {
    label: "Amounts",
    rows: [
      { id: "2023-01-05", from: "from Jan 5, 2023", amount: "€24.99" },
      { id: "2026-04-05", from: "from Apr 5, 2026", amount: "€29.99" },
    ],
  },
} satisfies Meta<typeof PlannedAmounts>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A price raised once. */
export const Default: Story = {};

/** A yearly insurance revised each year, about ±5 %. */
export const Yearly: Story = {
  args: {
    rows: [
      { id: "2024-03-15", from: "from Mar 15, 2024", amount: "about €412.00 ±5%" },
      { id: "2025-03-15", from: "from Mar 15, 2025", amount: "about €431.80 ±5%" },
      { id: "2026-03-15", from: "from Mar 15, 2026", amount: "about €455.10 ±5%" },
    ],
  },
};
