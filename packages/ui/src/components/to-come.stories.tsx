import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { Block } from "./data-block";
import { TextLink } from "./text-link";
import { ToCome, ToComeSkeleton } from "./to-come";

const eur = (minor: number) => ({ minor, currency: "EUR" });

/**
 * What is still to come this month (#508, the Overview's decision 7), Morgan's December on its 7th
 * (invented): one list by day, a loan's instalment, a planned subscription and one detected, not
 * planned; each says under its name what it will be, its key in that colour (spent's blue, set
 * aside's teal, half of each for an instalment: its capital is set aside). Its two sums are the
 * only "to come" figures of the review. What was paid folds under a line that names it; the
 * footer leads to the planned payments and says an account's expected end of month.
 *
 * Loading: `ToComeSkeleton`, three rows and the sums.
 *
 * Motion: none; its figures do not roll and the paid payments open at once.
 *
 * Don't: count a late payment here: it is flagged elsewhere, and may never come.
 */
const meta = {
  title: "Money/ToCome",
  component: ToCome,
  args: {
    rows: [
      {
        id: "mortgage",
        day: "Dec 10",
        name: "Mortgage instalment",
        role: "both",
        split: "€426.42 spent · €596.86 set aside",
        amount: eur(102_328),
      },
      {
        id: "streamly",
        day: "Dec 15",
        name: "Streamly",
        role: "spent",
        split: "spent · planned",
        amount: eur(949),
      },
      {
        id: "gym",
        day: "Dec 17",
        name: "Riverside Gym",
        role: "spent",
        split: "spent · detected, not planned",
        amount: eur(3500),
      },
    ],
    toSpend: eur(47_091),
    toSetAside: eur(59_686),
    paid: {
      summary: "Salary Dec 2 · Rent Dec 5",
      rows: [
        { id: "salary", name: "Salary", day: "Dec 2" },
        { id: "rent", name: "Rent", day: "Dec 5" },
      ],
    },
    footer: (
      <>
        <TextLink href="#planned">Planned payments</TextLink>
        <span>Current account on Dec 31: ≈ €3,429.58</span>
      </>
    ),
    emptyText: "Nothing planned is still to come this month.",
  },
  render: (args) => (
    <div className="max-w-md">
      <Block title="Still to come" aside="until Dec 31">
        <ToCome {...args} />
      </Block>
    </div>
  ),
} satisfies Meta<typeof ToCome>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** An income to come: received, with its plus, and a third sum. */
export const WithIncome: Story = {
  args: {
    rows: [
      {
        id: "salary",
        day: "Dec 30",
        name: "Salary - Acme Consulting",
        role: "income",
        split: "received · planned",
        amount: eur(291_100),
      },
    ],
    toSpend: eur(0),
    toSetAside: eur(0),
    toReceive: eur(291_100),
    paid: undefined,
  },
};

/** Nothing still to come: a sentence, then what was paid. */
export const Empty: Story = { args: { rows: [] } };

/** What is still to come in another currency, said apart, never converted. */
export const OtherCurrencies: Story = {
  args: { notes: ["In USD, never converted: $12.00 to spend"] },
};

/** On a French page. */
export const French: Story = {
  render: (args) => (
    <InFrench>
      <div className="max-w-md">
        <ToCome {...args} />
      </div>
    </InFrench>
  ),
};

/** Loading: three rows and the sums. */
export const Loading: Story = { render: () => <ToComeSkeleton /> };

/** On a phone. */
export const Phone: Story = { globals: { viewport: { value: "mobile1", isRotated: false } } };
