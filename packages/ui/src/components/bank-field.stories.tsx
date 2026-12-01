import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import { MADE_UP_LOGO } from "../stories/made-up";
import { BankField } from "./bank-field";
import type { BankFieldBank, BankFieldProps } from "./bank-field";

// Every bank here is invented.
const BANKS: ReadonlyArray<BankFieldBank> = [
  { name: "Harbor Broker", accounts: 1 },
  { name: "MealCard", color: "orange", accounts: 1 },
  { name: "Northbank", src: MADE_UP_LOGO, accounts: 3 },
  { name: "Riverside Bank", color: "teal", accounts: 2 },
];

/** The field with its own state, as the account's form holds it. */
function Controlled(props: Omit<BankFieldProps, "value" | "onValueChange"> & { initial?: string }) {
  const { initial = "", ...field } = props;
  const [value, setValue] = useState(initial);

  return (
    <div className="flex max-w-md flex-col gap-3">
      <BankField {...field} value={value} onValueChange={setValue} />
      <p data-testid="value" className="text-sm text-muted-foreground">
        {value.trim() === "" ? "No bank" : `Bank: ${value}`}
      </p>
    </div>
  );
}

/**
 * An account's bank, in the account's form (#209): the user's banks, each with its logo or
 * initials and how many accounts it holds, offered as soon as the field is focused and narrowed as
 * the user types (case and accents ignored). A name none of them has exactly adds "Create "<name>""
 * at the top: the bank is made with the account. A name that differs from one of theirs only by
 * case or accents offers that one first, before the creation. The value is the name, empty for
 * none; once it is one of their banks, its avatar stands before it.
 *
 * Motion: the list fades in with a slight scale from the field (150 ms, ease-out) and leaves the
 * same way; cut under reduced motion.
 *
 * Don't: fetch a bank's logo from the web, or make the bank before the account is saved.
 */
const meta = {
  title: "Forms/BankField",
  component: Controlled,
  args: { banks: BANKS, name: "institution" },
} satisfies Meta<typeof Controlled>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Nothing chosen: focused, it offers every bank. */
export const Default: Story = {};

/** One of the user's banks: its logo before its name. */
export const Chosen: Story = { args: { initial: "Northbank" } };

/** A name none of the banks has: focused, "Create "Riverside"" comes first, then Riverside Bank. */
export const Creating: Story = { args: { initial: "Riverside" } };

/** Only the case differs from one of theirs: Northbank comes first, its creation after it. */
export const Twin: Story = { args: { initial: "northbank" } };

/** The user's first bank: nothing to offer until a name is typed. */
export const NoBankYet: Story = { args: { banks: [] } };

export const Error: Story = {
  args: { initial: "Northbank", error: "This bank is no longer there: choose another one." },
};

export const Disabled: Story = { args: { initial: "Riverside Bank", disabled: true } };

export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  args: { initial: "North" },
};

export const French: Story = {
  render: () => (
    <InFrench>
      <Controlled banks={BANKS} initial="Riverside" />
    </InFrench>
  ),
};
