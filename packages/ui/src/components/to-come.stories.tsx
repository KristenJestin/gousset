import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { ToCome, ToComeSkeleton } from "./to-come";

const eur = (minor: number) => ({ minor, currency: "EUR" });

/**
 * What the planned payments still bring or take this month (#281): the incomes and the expenses
 * still to come, apart, then each account's expected end of month, its balance today beside it.
 * The invented March of #277 on the 20th: the salary, about €2,150.00 on the 31st, still to come;
 * the current account at −€656.30 today, €1,493.70 expected; a phone bill of €19.99 still to come
 * on the travel card.
 *
 * Loading: `ToComeSkeleton`, its two figures and a row.
 *
 * Motion: none; its figures do not roll.
 *
 * Don't: count a late payment here: it is flagged, and may never come.
 */
const meta = {
  title: "Money/ToCome",
  component: ToCome,
  args: {
    incomes: eur(215_000),
    expenses: eur(1999),
    accounts: [
      { id: "current", name: "Everyday account", balance: eur(-65_630), expected: eur(149_370) },
      { id: "card", name: "Travel card", balance: eur(12_000), expected: eur(10_001) },
    ],
    emptyText: "Nothing planned is still to come this month.",
  },
  render: (args) => (
    <div className="max-w-md">
      <ToCome {...args} />
    </div>
  ),
} satisfies Meta<typeof ToCome>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** What is still to come in another currency, said apart, never converted. */
export const OtherCurrencies: Story = {
  args: { notes: ["In USD: incomes +$500.00, expenses $0.00"] },
};

/** A month gone by: what is still to come, and no account's end of month. */
export const PastMonth: Story = { args: { incomes: eur(0), expenses: eur(999), accounts: [] } };

/** Nothing planned, and no account to expect: it says so. */
export const Empty: Story = { args: { incomes: eur(0), expenses: eur(0), accounts: [] } };

/** On a French page: words and amounts in French. */
export const French: Story = {
  render: (args) => (
    <InFrench>
      <div className="max-w-md">
        <ToCome {...args} />
      </div>
    </InFrench>
  ),
};

/** On a phone, the two figures side by side and the accounts under them. */
export const Phone: Story = { globals: { viewport: { value: "mobile1", isRotated: false } } };

export const Loading: Story = {
  render: () => (
    <div className="max-w-md">
      <ToComeSkeleton />
    </div>
  ),
};
