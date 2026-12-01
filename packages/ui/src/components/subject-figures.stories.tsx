import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import { Button } from "./button";
import { SubjectFigures, SubjectFiguresSkeleton } from "./subject-figures";

const eur = (minor: number) => ({ minor, currency: "EUR" });

/** The van: worth 12,000, no loan, owned whole. */
const VAN = { value: eur(1_200_000), owed: [], owned: [eur(1_200_000)], loans: [] };

/**
 * A subject's figures (docs/wireframes, screen 5, block 2): its cost in the period and per month;
 * for a subject that has a value, its estimated value, what is owed on its loans and what its owner
 * owns in it (#295), per currency. Other currencies are said apart, never converted. A note under
 * the cost says what a group's cost counts, or when the last expense was for a period without one
 * (#300).
 *
 * Loading: `SubjectFiguresSkeleton`, two figures or five.
 *
 * Motion: when the period changes the amounts roll to their new values in 200 ms (`Amount`), as
 * the review's do; cut under reduced motion.
 *
 * Don't: add another currency to the cost, nor to what is owed or owned: it is said apart.
 */
const meta = {
  title: "Subjects/SubjectFigures",
  component: SubjectFigures,
  args: {
    costLabel: "cost in 2026",
    cost: eur(198_000),
    perMonth: eur(16_500),
    asset: VAN,
  },
} satisfies Meta<typeof SubjectFigures>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The van: a value, no loan. */
export const Default: Story = {};

/** The house: a value and the loan it is bought with. */
export const WithLoan: Story = {
  args: {
    cost: eur(888_000),
    perMonth: eur(74_000),
    asset: {
      value: eur(32_000_000),
      owed: [eur(18_450_000)],
      owned: [eur(13_550_000)],
      loans: ["Harbor Savings loan"],
    },
  },
};

/** A flat bought with a home loan and a zero-rate loan (#295): what both owe together. */
export const WithLoans: Story = {
  args: {
    cost: eur(234_000),
    perMonth: eur(21_300),
    asset: {
      value: eur(15_000_000),
      owed: [eur(11_000_000)],
      owned: [eur(4_000_000)],
      loans: ["Home loan", "Zero-rate loan"],
    },
  },
};

/** A loan in another currency: what it owes said apart, never converted. */
export const LoanElsewhere: Story = {
  args: {
    cost: eur(234_000),
    perMonth: eur(21_300),
    asset: {
      value: eur(15_000_000),
      owed: [eur(11_000_000), { minor: 500_000, currency: "USD" }],
      owned: [eur(4_000_000), { minor: -500_000, currency: "USD" }],
      loans: ["Home loan", "Zero-rate loan", "Harbor dollar loan"],
    },
  },
};

/** A trip: no value, a part paid in another currency. */
export const Dated: Story = {
  args: {
    costLabel: "cost in 2028",
    cost: eur(124_000),
    perMonth: eur(124_000),
    asset: undefined,
    elsewhere: [{ minor: 18_000, currency: "CHF" }],
  },
};

/** Nothing spent in the period. */
export const NoExpense: Story = {
  args: { cost: eur(0), perMonth: null, asset: undefined },
};

/** Nothing in the year, an expense before it (#300): the note says when the last one was. */
export const LastExpense: Story = {
  args: {
    cost: eur(0),
    perMonth: null,
    asset: undefined,
    note: "nothing in 2026 · last expense Jun 2022",
  },
};

/** A group (#300): its cost counts its subjects together, said under it. */
export const Group: Story = {
  args: {
    cost: eur(81_600),
    perMonth: eur(6800),
    asset: undefined,
    note: "its 2 subjects together, each expense once",
  },
};

/** The van's figures, a button switching between 2026 and all time. */
function PeriodSwitch() {
  const [all, setAll] = useState(false);

  return (
    <div className="flex flex-col items-start gap-3">
      <Button variant="secondary" onClick={() => setAll(!all)}>
        {all ? "Show 2026" : "Show all time"}
      </Button>
      <SubjectFigures
        costLabel={all ? "cost, all time" : "cost in 2026"}
        cost={eur(all ? 742_500 : 198_000)}
        perMonth={eur(all ? 15_800 : 16_500)}
        asset={VAN}
      />
    </div>
  );
}

/** Changing the period: the amounts roll from one to the next. */
export const ChangingPeriod: Story = { render: () => <PeriodSwitch /> };

export const Loading: Story = { render: () => <SubjectFiguresSkeleton asset /> };

export const French: Story = {
  args: { costLabel: "coût en 2026" },
  render: (args) => (
    <InFrench>
      <SubjectFigures {...args} />
    </InFrench>
  ),
};

/** A phone: the flat's five figures wrap, two by two. */
export const Phone: Story = {
  args: { ...WithLoans.args },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
