import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { AccountLines, AccountLinesSkeleton } from "./account-lines";
import type { AccountLineRow } from "./account-lines";

const eur = (minor: number) => ({ minor, currency: "EUR" });

const ROWS: ReadonlyArray<AccountLineRow> = [
  {
    id: "1",
    day: "31 Oct.",
    label: "Wavely Mobile",
    amount: eur(-1600),
    balanceAfter: eur(186_000),
  },
  {
    id: "2",
    day: "30 Oct.",
    label: "Greenmarket",
    tag: "+ €28 MealCard",
    amount: eur(-5200),
    balanceAfter: eur(187_600),
  },
  {
    id: "3",
    day: "28 Oct.",
    label: "→ Northbank PEA",
    tag: "Transfer",
    muted: true,
    amount: eur(-35_000),
    balanceAfter: eur(192_800),
  },
  {
    id: "4",
    day: "27 Oct.",
    label: "Corner Pharmacy",
    tag: "refunded €8",
    amount: eur(-1960),
    balanceAfter: eur(227_800),
  },
];

/**
 * An account's lines (docs/wireframes, screen 7, block 5): day, label, amount and the balance once
 * the line is counted, newest first. A transfer is greyed, as the operations screen shows it.
 * `onShowOlder` adds a button; without it, every line is already shown. With `withSubjects`, what
 * each expense is for, as chips (#37), from a 576 px wide list.
 *
 * Motion: a subject's chip fades in and out in 150 ms, cut under reduced motion.
 *
 * Loading: `AccountLinesSkeleton`, the same number of rows.
 */
const meta = {
  title: "Accounts/AccountLines",
  component: AccountLines,
  args: { rows: ROWS },
} satisfies Meta<typeof AccountLines>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithShowOlder: Story = { args: { onShowOlder: () => undefined } };

/** Each line's subjects, by its place: two chips at most, "+N" for the others. */
const LINE_SUBJECTS = [
  [],
  [{ id: "house", name: "House" }],
  [],
  [
    { id: "van", name: "Van" },
    { id: "alps", name: "Alps 2026" },
    { id: "dog", name: "Dog" },
  ],
];

/** What each line's expense is for: a column of subject chips (#37), none on most lines. */
export const WithSubjects: Story = {
  args: {
    withSubjects: true,
    rows: ROWS.map((row, index) => ({ ...row, subjects: LINE_SUBJECTS[index] ?? [] })),
  },
};

export const ShowOlderLoading: Story = {
  args: { onShowOlder: () => undefined, loadingOlder: true },
};

export const ShowOlderFailed: Story = {
  args: { onShowOlder: () => undefined, olderError: "Older lines could not be loaded." },
};

/** An account kept by its balance: no balance-after column, since noted balances are what it holds. */
export const BalanceMode: Story = {
  args: {
    rows: ROWS.map(({ id, day, label, amount }) => ({ id, day, label, amount })),
  },
};

/** A balance-mode account with nothing entered yet. */
export const Empty: Story = { args: { rows: [] } };

export const EmptyWithText: Story = {
  args: { rows: [], emptyText: "Nothing noted yet: add this month's balance." },
};

export const Loading: Story = { render: () => <AccountLinesSkeleton /> };

export const French: Story = {
  render: (args) => (
    <InFrench>
      <AccountLines {...args} />
    </InFrench>
  ),
};

export const Phone: Story = { globals: { viewport: { value: "mobile1", isRotated: false } } };

/** Lines that paid a planned payment's occurrence (#454): a mark after the label. */
export const WithPlannedMarks: Story = {
  args: {
    rows: [
      {
        id: "salary",
        day: "Mar 31",
        label: "VIR EXAMPLE CORP",
        amount: eur(220_340),
        balanceAfter: eur(405_931),
        planned: {
          payment: "Salary - Example Corp",
          day: "Mar 31",
          change: { gap: "+€53.40", expected: "€2,150.00" },
        },
      },
      {
        id: "greenmarket",
        day: "Mar 2",
        label: "CB GREENMARKET",
        amount: eur(-4210),
        balanceAfter: eur(185_591),
      },
      {
        id: "mobileco",
        day: "Mar 1",
        label: "PRLV MOBILECO",
        amount: eur(-999),
        balanceAfter: eur(189_801),
        planned: { payment: "Phone - Mobileco", day: "Mar 1" },
      },
    ],
  },
};

/**
 * A PEA's lines (#455): a trade's cash line reads as the trade, the security's name beneath, the
 * broker's avatar before it and "Investment" after; the last line, no operation's cash, keeps the
 * avatar's room.
 */
export const WithTrades: Story = {
  args: {
    rows: [
      {
        id: "sale",
        day: "Mar 20",
        label: "Sale · 5 units",
        amount: eur(3200),
        balanceAfter: eur(41_000),
        avatar: { name: "Northbroker" },
        trade: { security: "EXAMPLE WORLD INDEX UCITS ETF - Acc EUR ACC" },
      },
      {
        id: "purchase",
        day: "Mar 12",
        label: "Purchase · 20 units",
        amount: eur(-12_200),
        balanceAfter: eur(37_800),
        avatar: { name: "Northbroker" },
        trade: { security: "EXAMPLE WORLD INDEX UCITS ETF - Acc EUR ACC" },
      },
      {
        id: "deposit",
        day: "Mar 2",
        label: "VERSEMENT",
        amount: eur(50_000),
        balanceAfter: eur(50_000),
      },
    ],
  },
};

/**
 * A PEA's deposit and withdrawal (#482): each reads as the operation at the broker, with the other
 * account of its transfer, "Transfer" after it, or that none is paired yet.
 */
export const WithCashMoves: Story = {
  args: {
    rows: [
      {
        id: "withdrawal",
        day: "Mar 9",
        label: "Withdrawal",
        amount: eur(-5000),
        balanceAfter: eur(25_000),
        avatar: { name: "Northbroker" },
        cashMove: { transfer: "No transfer paired yet", paired: false },
      },
      {
        id: "deposit",
        day: "Mar 2",
        label: "Deposit",
        amount: eur(30_000),
        balanceAfter: eur(30_000),
        avatar: { name: "Northbroker" },
        cashMove: { transfer: "from Everyday account", paired: true },
      },
    ],
  },
};

/** Lines of one year, newest first, seen in March 2026 (#456): a separator at each month. */
const OVER_SEVERAL_MONTHS: ReadonlyArray<AccountLineRow> = [
  { day: "Mar 2", month: "March", label: "Corner Bakery", minor: -640 },
  { day: "Feb 27", month: "February", label: "Harbor Grocer", minor: -4320 },
  { day: "Feb 3", month: "February", label: "Nimbus Streaming", minor: -1899 },
  { day: "Jan 30", month: "January", label: "Savings deposit", minor: 15_000 },
].map((row, index, all) => ({
  id: `months-${String(index)}`,
  day: row.day,
  month: row.month,
  label: row.label,
  amount: eur(row.minor),
  balanceAfter: eur(all.slice(index).reduce((sum, each) => sum + each.minor, 0)),
}));

export const OverSeveralMonths: Story = { args: { rows: OVER_SEVERAL_MONTHS } };

/**
 * An old savings account's lines, newest first, seen in November 2026 (#456, #288): a separator at
 * each month, with its year in another than the current one, as the days of those years have.
 */
const OVER_SEVERAL_YEARS: ReadonlyArray<AccountLineRow> = [
  {
    day: "Nov 8",
    month: "November",
    label: "SEPA TRANSFER MONTHLY SAVINGS FROM RIVERSIDE BANK",
    minor: 5000,
  },
  { day: "Jan 23", month: "January", label: "Savings deposit", minor: 5000 },
  { day: "Dec 31, 2025", month: "December 2025", label: "Interest", minor: 1234 },
  { day: "Dec 3, 2025", month: "December 2025", label: "Savings deposit", minor: 5000 },
  { day: "Jan 25, 2024", month: "January 2024", label: "Savings deposit", minor: 5000 },
  { day: "Jan 24, 2016", month: "January 2016", label: "Opening deposit", minor: 15_000 },
].map((row, index, all) => ({
  id: `years-${String(index)}`,
  day: row.day,
  month: row.month,
  label: row.label,
  amount: eur(row.minor),
  balanceAfter: eur(all.slice(index).reduce((sum, each) => sum + each.minor, 0)),
}));

/** Lines over several years: each other year's months say it. */
export const OverSeveralYears: Story = { args: { rows: OVER_SEVERAL_YEARS } };

/** The same on the narrowest phone: the day column keeps its 96 px, the label gives way. */
export const OverSeveralYearsOnPhone: Story = {
  ...OverSeveralYears,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
