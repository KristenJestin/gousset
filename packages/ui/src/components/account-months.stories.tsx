import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { AccountMonths, AccountMonthsSkeleton } from "./account-months";
import type { AccountLineFold, AccountMonthLine } from "./account-months";

const eur = (minor: number) => ({ minor, currency: "EUR" });

const DECEMBER: ReadonlyArray<AccountMonthLine> = [
  {
    id: "fuel",
    day: "Dec 6",
    label: "Fuelstop",
    bankLabel: "CB FUELSTOP 0412 RIVERTON",
    toReview: true,
    amount: eur(-4509),
    avatar: { name: "Fuelstop", color: "teal" },
  },
  {
    id: "rent",
    day: "Dec 5",
    label: "Glycine Homes",
    category: "Housing › Rent",
    amount: eur(-69_000),
    avatar: { name: "Glycine Homes", color: "indigo" },
  },
  {
    id: "salary",
    day: "Dec 2",
    label: "Acme Consulting",
    category: "Salary › Pay",
    amount: eur(291_100),
    avatar: { name: "Acme Consulting", color: "blue" },
  },
];

const NOVEMBER: ReadonlyArray<AccountMonthLine> = [
  {
    id: "transfer",
    day: "Nov 20",
    label: "To Livret A",
    category: "Transfer",
    amount: eur(-25_000),
    icon: "transfer",
  },
  {
    id: "grocer",
    day: "Nov 18",
    label: "Corner Grocer",
    category: "Groceries",
    amount: eur(-4280),
    avatar: { name: "Corner Grocer", color: "olive" },
  },
];

/** November reads its lines when it opens, as the page does. */
function Reading() {
  const [read, setRead] = useState(false);

  const folds: ReadonlyArray<AccountLineFold> = [
    { id: "2026-12", title: "December 2026", summary: "+€2,175.91", rows: DECEMBER },
    {
      id: "2026-11",
      title: "November 2026",
      summary: "9 lines · +€70.52",
      rows: read ? NOVEMBER : undefined,
    },
    { id: "2026-10", title: "October 2026", summary: "11 lines · −€120.40" },
  ];

  return (
    <AccountMonths
      folds={folds}
      label="Lines of Current account"
      emptyText="No line yet."
      onOpen={(id) => setRead(read || id === "2026-11")}
    />
  );
}

/**
 * An account's lines folded by month (#509; docs/prototypes/1.0/02-account.html, decisions 5 and
 * 10): a line reads as the operations list reads it, its merchant with the bank's label (mono) or
 * its category under it, "To review" on the warning's fill, its amount with its sign, money in in
 * the green. The latest month is open; each older one is a row that says what it holds and reads
 * its lines when it opens. A savings account's folds are years.
 *
 * Loading: `AccountMonthsSkeleton`, rows at the same height.
 *
 * Motion: none; a fold opens in place at once.
 */
const meta = {
  title: "Accounts/AccountMonths",
  component: AccountMonths,
  args: {
    label: "Lines of Current account",
    emptyText: "No line yet.",
    folds: [
      { id: "2026-12", title: "December 2026", summary: "+€2,175.91", rows: DECEMBER },
      { id: "2026-11", title: "November 2026", summary: "9 lines · +€70.52" },
    ],
  },
} satisfies Meta<typeof AccountMonths>;

export default meta;

type Story = StoryObj<typeof meta>;

/** December open, November folded with what it holds. */
export const Default: Story = {};

/** A fold opened reads its lines. */
export const OpeningAMonth: Story = { render: () => <Reading /> };

/** A card's purchases: the block says the month, the list has no head. */
export const Headless: Story = { args: { headless: true } };

/** A fold whose lines could not be read. */
export const ReadFailed: Story = {
  args: {
    folds: [
      { id: "2026-12", title: "December 2026", summary: "+€2,175.91", rows: DECEMBER },
      {
        id: "2026-11",
        title: "November 2026",
        summary: "9 lines · +€70.52",
        error: "These lines could not be read.",
        onShowMore: () => undefined,
      },
    ],
  },
};

export const Empty: Story = { args: { folds: [] } };

export const Loading: Story = { render: () => <AccountMonthsSkeleton rows={3} /> };

export const Phone: Story = { globals: { viewport: { value: "mobile1", isRotated: false } } };
