import type { Meta, StoryObj } from "@storybook/react-vite";

import { Block } from "./data-block";
import { ImportReach } from "./import-reach";

/**
 * How far each account is imported (#510), the Overview's status line opened: those behind first,
 * their day on the warning's amber fill; then those imported to today; then those that ask for no
 * statement, quiet; the accounts closed this month under them.
 *
 * Motion: none.
 *
 * Don't: write a behind day in amber text: amber is a fill, under its ink.
 */
const meta = {
  title: "Import/Import reach",
  component: ImportReach,
  args: {
    label: "Your accounts, imported to",
    rows: [
      { id: "livret", name: "Livret A", icon: "savings", reach: "Nov 30", behind: true },
      { id: "pea", name: "Northbank PEA", icon: "investments", reach: "Nov 30", behind: true },
      { id: "card", name: "Deferred card", icon: "card", reach: "Dec 6", behind: true },
      { id: "current", name: "Current account", icon: "bank", reach: "Dec 7" },
      { id: "mealcard", name: "MealCard", icon: "wallet", reach: "by hand", quiet: true },
      { id: "mortgage", name: "Mortgage", icon: "loan", reach: "its schedule", quiet: true },
    ],
    foot: "Old savings, closed Dec 5, asks for nothing.",
  },
  render: (args) => (
    <div className="w-full max-w-md">
      <Block title="Your accounts" aside="imported to">
        <ImportReach {...args} />
      </Block>
    </div>
  ),
} satisfies Meta<typeof ImportReach>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Morgan: two accounts behind, two that ask for nothing, one closed this month. */
export const Default: Story = {};

/** Every account imported to today. */
export const UpToDate: Story = {
  args: {
    rows: [
      { id: "current", name: "Current account", icon: "bank", reach: "Dec 7" },
      { id: "card", name: "Deferred card", icon: "card", reach: "Dec 7" },
    ],
    foot: undefined,
  },
};
