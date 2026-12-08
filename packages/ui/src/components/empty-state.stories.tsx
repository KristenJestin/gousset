import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { ButtonLink } from "./button-link";
import { Card } from "./card";
import { EmptyState } from "./empty-state";

/**
 * What a block shows when it has nothing to show: an icon (`empty` by default), a title in the
 * page's words, one line of help and at most one action, or the links (`ButtonLink`s) to the pages
 * where it gets filled, the main one first. `block` fills a block, centred;
 * `compact` is one row, for a list or a small block. It draws no block of its own.
 *
 * Motion: none of its own; its action is a `Button` (colours in 150 ms, a slight press), cut
 * under reduced motion.
 *
 * Don't: put it in a block of its own (no block in a block), draw an illustration, use it for an
 * error (that is `ErrorState`), or for data on its way (that is the block's skeleton).
 */
const meta = {
  title: "States/EmptyState",
  component: EmptyState,
  args: {
    title: "No lines this month",
    description: "Import a statement to see where the money went.",
  },
} satisfies Meta<typeof EmptyState>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** With its one action; pressing it here says it ran. */
export const WithAction: Story = {
  render: function WithAction(args) {
    const [imported, setImported] = useState(false);

    return (
      <div className="flex flex-col gap-2">
        <EmptyState
          {...args}
          action={{ label: "Import statements", icon: "import", onClick: () => setImported(true) }}
        />
        <p role="status" className="text-sm text-muted-foreground">
          {imported ? "Import started" : ""}
        </p>
      </div>
    );
  },
};

/** Links to the pages where it gets filled: the monthly review of a user with no line yet. */
export const WithLinks: Story = {
  args: {
    icon: "import",
    title: "Your review starts with your first import",
    description: "Import a statement from your bank: the review reads its lines month by month.",
  },
  render: (args) => (
    <Card title="Monthly review">
      <EmptyState
        {...args}
        links={
          <>
            <ButtonLink href="#import">Import a statement</ButtonLink>
            <ButtonLink href="#accounts" variant="secondary">
              Accounts
            </ButtonLink>
          </>
        }
      />
    </Card>
  ),
};

/**
 * The review of a user with nothing imported (#508): what the review does, its three first steps
 * numbered, then the import and the accounts.
 */
export const WithSteps: Story = {
  args: {
    icon: "review",
    title: "Your review starts with your first statement",
    description:
      "Each month, Gousset reads your banks' statements and says where the money went: what came in, what was spent, what was set aside, what is left.",
    steps: [
      { title: "Add your accounts", description: "Current, card, savings, a loan, meal vouchers." },
      { title: "Import a statement", description: "OFX, QIF, CAMT.053, MT940 or CSV." },
      { title: "Review the month", description: "Check what the rules could not place." },
    ],
  },
  render: (args) => (
    <Card title="Monthly review">
      <EmptyState
        {...args}
        links={
          <>
            <ButtonLink href="#import">Import a statement</ButtonLink>
            <ButtonLink href="#accounts" variant="secondary">
              Add an account
            </ButtonLink>
          </>
        }
      />
    </Card>
  ),
};

/** The same on a phone: the steps stacked. */
export const WithStepsPhone: Story = {
  ...WithSteps,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** A telling icon instead of the inbox. */
export const OtherIcon: Story = {
  args: {
    icon: "search",
    title: "No line matches",
    description: "Try fewer words, or another month.",
  },
};

/** One row, for a list or a small block. */
export const Compact: Story = {
  args: {
    size: "compact",
    title: "No subscription found",
    description: "They show up after two months of the same payment.",
  },
};

export const CompactWithAction: Story = {
  args: {
    size: "compact",
    title: "No rule yet",
    action: { label: "Add a rule", icon: "add", onClick: () => undefined },
  },
};

/** Where it lives: inside a block, which keeps its title. */
export const InABlock: Story = {
  render: (args) => (
    <Card title="October 2026">
      <EmptyState
        {...args}
        action={{ label: "Import statements", icon: "import", onClick: () => undefined }}
      />
    </Card>
  ),
};

export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  render: (args) => (
    <Card title="October 2026">
      <EmptyState
        {...args}
        action={{ label: "Import statements", icon: "import", onClick: () => undefined }}
      />
    </Card>
  ),
};
