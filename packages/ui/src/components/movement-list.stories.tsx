import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { MovementList, MovementListSkeleton } from "./movement-list";

const eur = (minor: number) => ({ minor, currency: "EUR" });

// Made-up movements, as packages/fixture's October 2026 has them.
const OCTOBER = [
  {
    id: "vouchers",
    day: "Oct 1",
    from: "Acme Consulting",
    to: "MealCard",
    amount: eur(17_900),
    restricted: true,
  },
  {
    id: "salary",
    day: "Oct 2",
    from: "Acme Consulting",
    to: "Current account",
    note: "Salary",
    amount: eur(280_000),
    income: true,
  },
  { id: "livret", day: "Oct 5", from: "Current account", to: "Livret A", amount: eur(25_000) },
  {
    id: "pea",
    day: "Oct 12",
    from: "Current account",
    to: "Northbank PEA",
    amount: eur(35_000),
    bought: { name: "World index ETF", amount: eur(33_500) },
  },
];

/**
 * Money in, and between the user's own accounts (#508, the Overview's decision 8): each row its
 * day, "from → to", the account reached in bold, its amount at the end. Money in from outside has
 * its plus in money in's green; a credit on a benefit account is restricted money, muted, a lock
 * after its account (not in received). A transfer to an investment account and the purchase it
 * paid for share one row; a transfer has no colour.
 *
 * Loading: `MovementListSkeleton`, as many rows as the block shows, same heights.
 *
 * Money back that may be a refund (#208) is flagged "Maybe a refund": no income until answered.
 *
 * Motion: when the month changes, the amounts roll (200 ms, ease-out); cut under reduced motion.
 * The "Maybe a refund" chip has none of its own: it comes and goes with its row, at once.
 *
 * Don't: list expenses here, or colour a transfer or restricted money as money in.
 */
const meta = {
  title: "Money/Movement list",
  component: MovementList,
  args: {
    movements: OCTOBER,
    label: "Movements between your accounts",
    emptyText: "No movement this month.",
  },
} satisfies Meta<typeof MovementList>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Money back that may cancel a purchase (#208), flagged: no income until the user answers. */
export const MaybeRefund: Story = {
  args: {
    movements: [
      ...OCTOBER,
      {
        id: "pixelplay",
        from: "PixelPlay",
        to: "Current account",
        amount: eur(3000),
        maybeRefund: true,
      },
    ],
  },
};

export const MaybeRefundFrench: Story = {
  args: MaybeRefund.args,
  render: (args) => (
    <InFrench>
      <MovementList {...args} emptyText="Aucun mouvement ce mois-ci." />
    </InFrench>
  ),
};

/** A month without movements: the page's sentence. */
export const Empty: Story = { args: { movements: [] } };

/** On a French page (`<html lang="fr">`): amounts in French. */
export const French: Story = {
  render: (args) => (
    <InFrench>
      <MovementList {...args} emptyText="Aucun mouvement ce mois-ci." />
    </InFrench>
  ),
};

/** Loading: four rows, shaped like `Default`. */
export const Loading: Story = { render: () => <MovementListSkeleton /> };

export const Phone: Story = { globals: { viewport: { value: "mobile1", isRotated: false } } };
