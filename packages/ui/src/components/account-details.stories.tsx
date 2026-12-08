import type { Meta, StoryObj } from "@storybook/react-vite";

import { AccountDetails } from "./account-details";
import { AccountSettings } from "./account-settings";
import { Button } from "./button";

/**
 * An account's details folded to one row at the bottom of its page (#509;
 * docs/prototypes/1.0/02-account.html, decision 8): bank, currency, opening date and how it is
 * kept in one line; pressed, the settings unfold under it, with Edit.
 *
 * Motion: the details unfold from their top edge in 250 ms (ease-out), cut under reduced motion.
 */
const meta = {
  title: "Accounts/AccountDetails",
  component: AccountDetails,
  args: {
    title: "Details",
    summary: "Riverside Bank · EUR · opened Mar 3, 2019 · kept by its lines",
    children: (
      <AccountSettings
        kind="Current account"
        tracking="lines"
        currency="EUR"
        openedOn="Mar 3, 2019"
        institution="Riverside Bank"
        action={
          <Button variant="secondary" size="sm" icon="edit">
            Edit
          </Button>
        }
      />
    ),
  },
} satisfies Meta<typeof AccountDetails>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Folded: one row. Press it to unfold the settings. */
export const Default: Story = {};

export const Phone: Story = { globals: { viewport: { value: "mobile1", isRotated: false } } };
