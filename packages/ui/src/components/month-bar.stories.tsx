import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import { MONTH_FIGURES, OVERSPENT_FIGURES } from "../stories/made-up";
import { Button } from "./button";
import { Block } from "./data-block";
import { MonthBar, MonthBarSkeleton } from "./month-bar";
import { TextLink } from "./text-link";

const eur = (minor: number) => ({ minor, currency: "EUR" });

/** Morgan's December on its 7th (the 1.0 wireframes, invented): a week in. */
const december = {
  received: eur(291_100),
  spent: eur(101_234),
  saved: eur(0),
  left: eur(189_866),
  note: "Salary · Acme Consulting",
  savedNote: "€1,196.86 planned",
  afterPlanned: {
    amount: eur(23_089),
    note: "left once €470.91 is spent and €1,196.86 set aside",
  },
  planned: eur(166_777),
  plannedLabel: "left, but planned before Dec 31",
  pace: [
    { id: "so-far", label: "Spent by the 7th:", amount: eur(101_234) },
    {
      id: "usually",
      label: "Usually by the 7th:",
      amount: eur(114_000),
      note: "(the last 12 months)",
    },
  ],
  restricted: (
    <>
      Also <strong>+€220.00 restricted</strong> to <TextLink href="#mealcard">MealCard</TextLink>:
      not in received.
    </>
  ),
};

const october = {
  received: MONTH_FIGURES.received,
  spent: MONTH_FIGURES.spent,
  saved: MONTH_FIGURES.saved,
  left: MONTH_FIGURES.left,
};

/** Switches between this month and the one before: the parts grow, the amounts roll. */
function SwitchingMonths() {
  const [current, setCurrent] = useState(true);
  const figures = current ? october : MONTH_FIGURES.previous;

  return (
    <div className="flex flex-col items-start gap-4">
      <div className="w-full">
        <MonthBar {...figures} note="Salary" />
      </div>
      <Button variant="secondary" onClick={() => setCurrent(!current)}>
        {current ? "Previous month" : "Next month"}
      </Button>
    </div>
  );
}

/**
 * The month (#508, the Overview's decision 2): its four figures, received, spent, set aside and
 * left, each with its key, and a fifth apart, what is left once what is planned is paid. Under
 * them one bar, the money received cut into spent (`--money-spent`), set aside (`--money-saved`)
 * and left (`--money-left`), the part of left already planned hatched in left's grey and outlined;
 * its key under it, and what it is "of" at its end. Then the pace in words, never a percentage nor
 * a colour ("Usually by the 7th"), and the restricted money apart, after a lock. On a phone the
 * figures are two a row, the fifth on a row of its own.
 *
 * Left below zero is a figure with its minus, never red: a salary may still come. When more went
 * out than came in, the bar stretches to what went out and a dark mark shows where the money
 * received ended. Money back that may be a refund (#208) is no income: a quiet line says how much
 * waits so.
 *
 * Loading: `MonthBarSkeleton`, shaped like a month under way with no money apart (`UnderWay`):
 * the five figures, the bar and its key, the pace, at the same heights.
 *
 * Motion: when the month changes, the parts grow or shrink to their new widths in 200 ms
 * (ease-out) and the amounts roll; cut under reduced motion. Widths are SVG attributes, so the
 * server's markup draws the bar with no style attribute.
 *
 * Don't: colour the pace green or red, add a part, or reorder the parts (they read in the order
 * money goes).
 */
const meta = {
  title: "Money/Month bar",
  component: MonthBar,
  args: december,
  render: (args) => (
    <Block title="December so far" aside="7 of 31 days">
      <MonthBar {...args} />
    </Block>
  ),
} satisfies Meta<typeof MonthBar>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A month a week in: the five figures, the planned part, the pace and the restricted money. */
export const Default: Story = {};

/** A month under way with no money apart: what the skeleton is shaped like. */
export const UnderWay: Story = { args: { restricted: undefined } };

/** A month over: no figure after what is planned, the whole month against the average. */
export const MonthOver: Story = {
  args: {
    ...october,
    note: "Salary",
    savedNote: undefined,
    afterPlanned: undefined,
    planned: undefined,
    plannedLabel: undefined,
    restricted: undefined,
    pace: [
      { id: "so-far", label: "Spent:", amount: october.spent },
      {
        id: "usually",
        label: "On average:",
        amount: eur(193_400),
        note: "(the last 12 months)",
      },
    ],
  },
};

/**
 * A sliver set aside, most of left already planned: the key keeps its words side by side, never
 * squeezed under a part too narrow for them.
 */
export const NarrowPart: Story = {
  args: {
    received: eur(312_000),
    spent: eur(288_000),
    saved: eur(4000),
    left: eur(20_000),
    planned: eur(15_300),
  },
};

/**
 * A purchase's money back that may be a refund (#208), not answered: left out of what was received,
 * said apart under the figures.
 */
export const MaybeRefunds: Story = {
  args: { maybeRefunds: { count: 1, amount: eur(3000) } },
};

/** The same on a French page, several lines. */
export const MaybeRefundsFrench: Story = {
  args: { maybeRefunds: { count: 2, amount: eur(5450) } },
  render: (args) => (
    <InFrench>
      <MonthBar {...args} />
    </InFrench>
  ),
};

/** More went out than came in: left is a figure with its minus, in the ink, never red. */
export const Overspent: Story = {
  args: {
    ...OVERSPENT_FIGURES,
    afterPlanned: { amount: eur(-50_000), note: "left once €125.00 is spent" },
    planned: undefined,
    savedNote: undefined,
  },
};

/**
 * Money taken back from savings: set aside is less than nothing. The bar draws no part for the
 * savings, and their figure reads "taken from savings".
 */
export const TakenFromSavings: Story = {
  args: {
    received: eur(200_000),
    spent: eur(230_000),
    saved: eur(-50_000),
    left: eur(20_000),
    planned: undefined,
    savedNote: undefined,
  },
};

/** The month in another currency, apart and never converted: a quiet line at the end. */
export const OtherCurrencies: Story = {
  args: { notes: ["In USD: received $0.00, spent $25.00, set aside $0.00, left −$25.00"] },
};

/** A month with nothing yet: an empty bar, zeros. */
export const Empty: Story = {
  args: {
    received: eur(0),
    spent: eur(0),
    saved: eur(0),
    left: eur(0),
    note: undefined,
    savedNote: undefined,
    afterPlanned: undefined,
    planned: undefined,
    pace: undefined,
    restricted: undefined,
  },
};

/** The month changes: the parts grow to their new widths. */
export const ChangingMonth: Story = { render: () => <SwitchingMonths /> };

/** On a French page (`<html lang="fr">`): amounts and words in French. */
export const French: Story = {
  args: {
    note: "Salaire · Acme Consulting",
    savedNote: "1 196,86 € prévus",
    afterPlanned: {
      amount: eur(23_089),
      note: "restant une fois 470,91 € dépensés et 1 196,86 € mis de côté",
    },
    plannedLabel: "restant, mais prévu avant le 31 déc.",
    pace: [
      { id: "so-far", label: "Dépensé au 7 :", amount: eur(101_234) },
      {
        id: "usually",
        label: "D'habitude au 7 :",
        amount: eur(114_000),
        note: "(les 12 derniers mois)",
      },
    ],
    restricted: undefined,
  },
  render: (args) => (
    <InFrench>
      <MonthBar {...args} />
    </InFrench>
  ),
};

/** Loading: the skeleton, shaped like `UnderWay`, in the same block. */
export const Loading: Story = {
  render: () => (
    <Block title="December so far" aside="7 of 31 days">
      <MonthBarSkeleton />
    </Block>
  ),
};

/** On the narrowest phone, in its block: the figures two a row, the fifth on its own. */
export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
