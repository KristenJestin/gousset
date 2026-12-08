import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { AccountFigures, AccountFiguresSkeleton } from "./account-figures";

const eur = (minor: number) => ({ minor, currency: "EUR" });

/**
 * An account page's header figures (docs/wireframes, screen 7, block 1): the institution and
 * group as chips, then the balance on a day, what came in and what went out over a period. A
 * benefit account's balance (`restricted`) sits on a hatched chip. An investment account's
 * (`valued`, #491) is its value, or "Value unknown" and why. No motion of its own.
 *
 * Loading: `AccountFiguresSkeleton`, the chips' place and the three figures at the same heights.
 */
const meta = {
  title: "Accounts/AccountFigures",
  component: AccountFigures,
  args: {
    balanceDay: "31 Oct.",
    balance: eur(186_000),
    period: "October",
    in: eur(290_000),
    out: eur(261_000),
    institution: "Northbank",
    groupLabel: "Available",
  },
} satisfies Meta<typeof AccountFigures>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** A loan: a negative balance, no "in" to speak of. */
export const Loan: Story = {
  args: {
    balanceDay: "5 Oct.",
    balance: eur(-6_890_000),
    period: "October",
    in: eur(0),
    out: eur(61_000),
    institution: "Harbor Savings",
    groupLabel: "Loans",
  },
};

/** A benefit account: its balance is restricted money, hatched. */
export const Restricted: Story = {
  args: {
    balanceDay: "31 Oct.",
    balance: eur(33_240),
    period: "October",
    in: eur(20_000),
    out: eur(14_760),
    institution: "PerksHub",
    groupLabel: "Restricted use",
    restricted: true,
  },
};

/** An investment account (#491): its value, its positions at their latest prices with its cash. */
export const Investment: Story = {
  args: {
    balanceDay: "7 Dec.",
    balance: eur(914_881),
    valued: true,
    period: "December",
    in: eur(0),
    out: eur(0),
    institution: "Northbank",
    groupLabel: "Savings and investments",
  },
};

/** An investment account a position of which has no price: its value is unknown, and why. */
export const InvestmentValueUnknown: Story = {
  args: {
    balanceDay: "7 Dec.",
    balance: { unknown: "1 position has no price in EUR" },
    valued: true,
    period: "December",
    in: eur(0),
    out: eur(0),
    institution: "Northbank",
    groupLabel: "Savings and investments",
  },
};

export const Loading: Story = { render: () => <AccountFiguresSkeleton /> };

export const French: Story = {
  render: (args) => (
    <InFrench>
      <AccountFigures {...args} />
    </InFrench>
  ),
};

export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
