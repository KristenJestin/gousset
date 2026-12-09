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
 * What there is to heed of a payment is said on its row, on the warning's fill (#515): a planned
 * one late or a subscription stopped (neither in the sums), a paid one of another amount or at a
 * risen price, which open the paid payments. A month over has its warnings and no sums.
 *
 * Loading: `ToComeSkeleton`, three rows and the sums.
 *
 * Motion: none; its figures do not roll and the paid payments open at once.
 *
 * Don't: count a late payment in the sums: it may never come.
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

/** What did not come, as its rows say it (#515). */
const MISSED = [
  {
    id: "phone",
    day: "Dec 1",
    name: "Phone - Mobileco",
    role: "spent",
    split: "planned",
    warning: "Late, not counted",
    amount: eur(999),
  },
  {
    id: "news",
    day: "Dec 3",
    name: "Newsdaily",
    role: "spent",
    split: "detected",
    warning: "Stopped: last paid Nov 3",
    amount: eur(499),
  },
] as const;

/** What was paid, with what there is to heed of two of them (#515). */
const PAID_WARNED = {
  summary: "Cloudbox Dec 3 · Car insurance Dec 4 · Rent Dec 5",
  rows: [
    { id: "cloudbox", name: "Cloudbox", day: "Dec 3", warning: "Up from €9.99 to €11.99" },
    { id: "car", name: "Car insurance", day: "Dec 4", warning: "+€12.10 on €640.00 planned" },
    { id: "rent", name: "Rent", day: "Dec 5" },
  ],
};

/** A payment late, a subscription stopped, another amount and a risen price (#515). */
export const Warnings: Story = { args: { rows: MISSED, paid: PAID_WARNED } };

export const PhoneWarnings: Story = {
  args: { rows: MISSED, paid: PAID_WARNED },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** A month over: what did not come and what was paid, no sums (#515). */
export const MonthOver: Story = {
  args: { rows: MISSED, paid: PAID_WARNED },
  render: ({ rows, paid }) => (
    <div className="max-w-md">
      <Block title="Due and paid">
        <ToCome rows={rows} paid={paid} label="Due and paid" />
      </Block>
    </div>
  ),
};

/** Loading: three rows and the sums. */
export const Loading: Story = { render: () => <ToComeSkeleton /> };

/** On a phone. */
export const Phone: Story = { globals: { viewport: { value: "mobile1", isRotated: false } } };
