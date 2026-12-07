import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { Block } from "./app-shell";
import { PlannedList, PlannedListItem } from "./planned-list";

/** #277's invented four, on 20 March 2026. */
function Four() {
  return (
    <div className="max-w-6xl">
      <PlannedList label="Your planned payments">
        <PlannedListItem
          href="#salary"
          name="Salary - Example Corp"
          avatar={{ name: "Example Corp" }}
          income
          account="Current account"
          rhythm="monthly, on the last business day"
          next="Mar 31"
          amount="about +€2,150.00 ±5%"
          latest={{ label: "paid", tone: "done", detail: "Feb 27 · €2,148.60" }}
        />
        <PlannedListItem
          href="#phone"
          name="Phone - Mobileco"
          avatar={{ name: "Mobileco" }}
          account="Current account"
          rhythm="monthly, on the 1st"
          next="Apr 1"
          amount="€9.99"
          latest={{ label: "late", tone: "error", detail: "expected Mar 1" }}
        />
        <PlannedListItem
          href="#loan"
          name="Home loan"
          account="Current account"
          rhythm="monthly, on the 10th · until Jun 10, 2045"
          next="Apr 10"
          amount="€612.40"
          latest={{ label: "paid", tone: "done", detail: "Mar 10 · €612.40" }}
        />
        <PlannedListItem
          href="#insurance"
          name="Car insurance"
          avatar={{ name: "Example Mutual" }}
          account="Current account"
          rhythm="yearly, on Mar 15"
          next="Mar 15, 2027"
          amount="about €640.00 ±5%"
          latest={{ label: "changed", tone: "action", detail: "€652.10 on Mar 16 (+€12.10)" }}
        />
      </PlannedList>
    </div>
  );
}

/**
 * Two incomes whose names are too long for their column, in a block as on the page, so that the
 * list is as wide as there: 984 px of window here is the app's 1240, its sidebar taken off.
 */
function LongNamed({ french = false }: { french?: boolean }) {
  const words = french
    ? {
        title: "Vos paiements prévus",
        account: "Compte courant",
        rhythm: "chaque mois, le dernier jour ouvré",
        next: "31 mars",
        amount: "environ +2 150,00 € ±5 %",
        latest: { label: "payé", tone: "done", detail: "27 févr. · 2 148,60 €" } as const,
      }
    : {
        title: "Your planned payments",
        account: "Current account",
        rhythm: "monthly, on the last business day",
        next: "Mar 31",
        amount: "about +€2,150.00 ±5%",
        latest: { label: "paid", tone: "done", detail: "Feb 27 · €2,148.60" } as const,
      };

  const { title, ...facts } = words;

  return (
    <Block title={title}>
      <PlannedList label={title}>
        <PlannedListItem
          href="#vouchers"
          name="Meal vouchers - Example Corporation"
          avatar={{ name: "Example Corporation" }}
          income
          {...facts}
        />
        <PlannedListItem
          href="#salary"
          name="Monthly salary - Example Corporation"
          avatar={{ name: "Example Corporation" }}
          income
          {...facts}
        />
      </PlannedList>
    </Block>
  );
}

/**
 * The planned payments (#282; docs/wireframes, screen 12), one row each, sorted by the next
 * occurrence by the page: its merchant's logo or initials (none for one matched by a label, its
 * room kept, #484), its name (and "income" for one), its account, its rhythm in words, its
 * next day, its amount ("about" and its tolerance when approximate, a + for an income) and the
 * state of the latest occurrence due. A table's columns from 768 px on; on a phone each row stacks
 * them. The whole row opens the payment's page.
 *
 * Motion: a row's background shows on hover in 150 ms; cut under reduced motion.
 */
const meta = {
  title: "Planned/PlannedList",
  component: Four,
} satisfies Meta<typeof Four>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const French: Story = {
  render: () => (
    <InFrench>
      <Four />
    </InFrench>
  ),
};

/** A phone: each row its name and amount, its account and rhythm, its next day and state. */
export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** A long name gives way, with its ellipsis; the income's chip beside it stays whole (#483). */
export const LongNames: Story = {
  render: () => <LongNamed />,
};

export const LongNamesFrench: Story = {
  render: () => (
    <InFrench>
      <LongNamed french />
    </InFrench>
  ),
};
