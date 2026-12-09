import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { BenefitCredits, BenefitCreditsSkeleton } from "./benefit-credits";
import type { BenefitCredit } from "./benefit-credits";

const eur = (minor: number) => ({ minor, currency: "EUR" });

/** MealCard's five credits of 2026 with something left, the oldest partly used. */
const CREDITS: ReadonlyArray<BenefitCredit> = [
  ["aug", "Aug 1, 2026", 8500],
  ["sep", "Sep 1, 2026", 22_000],
  ["oct", "Oct 1, 2026", 22_000],
  ["nov", "Nov 1, 2026", 22_000],
  ["dec", "Dec 1, 2026", 22_000],
].map(([id, credited, left]) => ({
  id: String(id),
  credited: String(credited),
  amount: eur(22_000),
  left: eur(Number(left)),
  expires: "Feb 28, 2027",
  expired: false,
}));

/** An opening balance, which never expires, and a credit past its day, still counted. */
const OLDER: ReadonlyArray<BenefitCredit> = [
  {
    id: "opening",
    credited: "Balance when the account was added",
    amount: eur(5000),
    left: eur(1240),
    expires: null,
    expired: false,
  },
  {
    id: "sep",
    credited: "Sep 3",
    amount: eur(20_000),
    left: eur(12_000),
    expires: "Oct 31",
    expired: true,
  },
];

/**
 * A benefit account's credits (#509; docs/prototypes/1.0/02-account.html, decision 6), in their
 * order of use: one table of the day credited, the amount, what is left and, from a tablet up, the
 * expiry. When the money expires is said once in the first block, not on each row; no button per
 * row: a credit's expiry is set in the account's details. `uncovered` warns of spending beyond the
 * credits. Every word about the data comes from the page.
 *
 * Loading: `BenefitCreditsSkeleton`, the same rows at the same heights.
 *
 * Motion: none.
 *
 * Don't: colour restricted money with a `--money-*` role; the headline hatches it.
 */
const meta = {
  title: "Accounts/BenefitCredits",
  component: BenefitCredits,
  args: { credits: CREDITS },
} satisfies Meta<typeof BenefitCredits>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Five credits of the year, the oldest used first. */
export const Default: Story = {};

/** The opening balance never expires; a credit past its day is still counted. */
export const ExpiredAndOpening: Story = { args: { credits: OLDER } };

/** Spending went beyond the credits: a warning line. */
export const Uncovered: Story = { args: { credits: OLDER, uncovered: eur(3550) } };

/** Nothing left on any credit. */
export const Empty: Story = { args: { credits: [] } };

export const Loading: Story = { render: () => <BenefitCreditsSkeleton credits={5} /> };

/** On a French page (`<html lang="fr">`): amounts and words in French. */
export const French: Story = {
  args: {
    credits: OLDER.map((credit) =>
      credit.id === "opening" ? { ...credit, credited: "Solde à l'ajout du compte" } : credit,
    ),
    uncovered: eur(3550),
  },
  render: (args) => (
    <InFrench>
      <BenefitCredits {...args} />
    </InFrench>
  ),
};

/** On a phone, the expiry column gives way: the first block says it once. */
export const Phone: Story = { globals: { viewport: { value: "mobile1", isRotated: false } } };
