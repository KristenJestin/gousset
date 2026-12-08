import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { AccountEnvelope } from "./account-envelope";
import {
  AccountHeadline,
  AccountHeadlineSkeleton,
  AccountPart,
  ShareBar,
} from "./account-headline";
import { AccountQuestion } from "./account-question";
import { Button } from "./button";

const eur = (minor: number) => ({ minor, currency: "EUR" });

/**
 * The first block of an account's page (#509; docs/prototypes/1.0/02-account.html, decision 1):
 * the kind's own headline, large, one sentence under it, then up to three small figures with why
 * under each; a figure that is money in or out has its sign, money in in the green (decision 2).
 * What follows comes as `AccountPart`s under a rule: a loan's repaid part (`ShareBar`, in the
 * set-aside teal), a tax envelope (`AccountEnvelope`), a chart, a closed account's question
 * (`AccountQuestion`).
 *
 * Loading: `AccountHeadlineSkeleton`, the headline and three figures at the same heights.
 *
 * Motion: a figure that changes rolls its digits (200 ms, `Amount`), cut under reduced motion.
 *
 * Don't: colour a debt red or a gain green: owing on a schedule is no error, and a change in value
 * is money neither in nor out.
 */
const meta = {
  title: "Accounts/AccountHeadline",
  component: AccountHeadline,
  args: {
    label: "Balance today",
    value: eur(535_226),
    figures: [
      {
        label: "In, December so far",
        value: eur(291_100),
        signed: true,
        why: "Salary, Dec 2",
      },
      { label: "Out, December so far", value: eur(-73_509), signed: true, why: "3 lines" },
    ],
  },
} satisfies Meta<typeof AccountHeadline>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A current account: its balance today, what came in and went out this month. */
export const Current: Story = {};

/** A deferred card: what its current account will debit, and its last debits; no chart. */
export const Card: Story = {
  args: {
    label: "To be debited",
    value: eur(25_491),
    why: "from Current account, for 5 purchases since Dec 1",
    figures: [
      { label: "Purchases, December so far", value: eur(-25_491), signed: true, why: "5 lines" },
      {
        label: "Last debit",
        value: eur(-38_605),
        signed: true,
        why: "Nov 30, from Current account",
      },
      { label: "Before", value: { text: "−€440.35 · −€498.73" }, why: "Oct 31 · Sep 30" },
    ],
  },
};

/** A savings account under its cap, with its envelope. */
export const Savings: Story = {
  args: {
    label: "Balance",
    value: eur(1_825_000),
    why: "on Nov 30, its last statement",
    figures: [],
    children: (
      <AccountEnvelope
        name="Livret A"
        amounts="€18,250.00 of €22,950.00"
        share={18_250 / 22_950}
        left="€4,700.00 left under its cap"
        right="opened May 4, 2015"
        note="No deposit once the balance reaches the cap; interest may take it past."
      />
    ),
  },
};

/** A PEA with no opening date: it asks for it instead of stating a rule from nowhere. */
export const EnvelopeWithoutOpening: Story = {
  args: {
    label: "Value",
    value: eur(914_881),
    why: "€9,096.67 in 2 positions + €52.14 cash",
    figures: [],
    children: (
      <AccountEnvelope
        name="PEA"
        amounts="€8,050.00 of €150,000.00 paid in"
        share={8050 / 150_000}
        left="€141,950.00 left under its cap"
        missingOpening={{
          text: "Its key date counts from the day it opened.",
          actionLabel: "Set its opening date",
          onAction: () => undefined,
        }}
      />
    ),
  },
};

/** A loan: the capital owed, its repaid part in the set-aside teal, the next instalment split. */
export const Loan: Story = {
  args: {
    label: "Capital owed",
    value: eur(16_056_862),
    why: "of €180,000.00 borrowed · €19,431.38 repaid",
    figures: [
      {
        label: "Next instalment, Dec 10",
        value: eur(102_328),
        why: "€596.86 capital · €401.42 interest · €25.00 insurance",
      },
      { label: "Cost so far", value: eur(1_536_014), why: "34 instalments" },
      { label: "Ends", value: { text: "Jan 10, 2044" }, why: "206 instalments left" },
    ],
    children: (
      <AccountPart>
        <ShareBar share={0.108} label="10.8% repaid" />
      </AccountPart>
    ),
  },
};

/** A benefit account: what is usable, restricted, and when it expires, once. */
export const Benefit: Story = {
  args: {
    label: "Usable, for meals",
    value: eur(96_500),
    restricted: true,
    why: "restricted: not in your available money",
    figures: [
      { label: "Expires", value: { text: "€965.00 by Feb 28, 2027" }, why: "all of it" },
      { label: "Credited, December", value: eur(22_000), signed: true, why: "1 line" },
      { label: "Spent, December so far", value: eur(-2234), signed: true, why: "1 line" },
    ],
  },
};

/** A closed account with money left on it: where did it go? */
export const Closed: Story = {
  args: {
    label: "Closed on",
    value: { text: "Dec 7, 2026" },
    why: "out of every total since · opened Mar 2, 2021 · 64 lines",
    figures: [],
    children: (
      <AccountQuestion
        title="€1,200.00 was on it when it closed"
        question="No transfer out of it was found. Did it go to one of your accounts?"
        answers={<Button icon="transfer">Find its transfer</Button>}
      />
    ),
  },
};

export const Loading: Story = { render: () => <AccountHeadlineSkeleton /> };

/** On a French page (`<html lang="fr">`): amounts in French. */
export const French: Story = {
  render: (args) => (
    <InFrench>
      <AccountHeadline {...args} label="Solde aujourd'hui" />
    </InFrench>
  ),
};

/** On a phone, the figures one under another. */
export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  args: Loan.args,
};
