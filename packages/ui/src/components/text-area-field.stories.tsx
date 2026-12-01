import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { TextAreaField } from "./text-area-field";
import type { TextAreaFieldProps } from "./text-area-field";

const TABLE = [
  "Date\tInterest\tCapital\tCapital left",
  "10/01/2026\t210.00\t405.00\t119,595.00",
  "10/02/2026\t209.40\t405.60\t119,189.40",
].join("\n");

/** The field holding what is typed in it. */
function Typing(props: Omit<TextAreaFieldProps, "value" | "onValueChange"> & { initial: string }) {
  const { initial, ...field } = props;
  const [value, setValue] = useState(initial);

  return <TextAreaField {...field} value={value} onValueChange={setValue} />;
}

/**
 * A labelled text area on ui-sdk's `Field`, for text of several lines: a bank's table pasted
 * (#286). Its label, help and error are `TextField`'s, linked to it the same way; `monospace` keeps
 * a pasted table's columns lined up, unwrapped. The user may make it taller.
 *
 * Motion: the border changes colour in 150 ms (invalid, focus); cut under reduced motion.
 *
 * Don't: use it for one line (`TextField`), or the placeholder as the label.
 */
const meta = {
  title: "Forms/TextAreaField",
  component: Typing,
  args: {
    label: "The table, pasted",
    description: "One instalment a line.",
    placeholder: "Paste the table here",
    initial: "",
  },
} satisfies Meta<typeof Typing>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Empty: Story = {};

/** A table pasted, its columns lined up. */
export const Table: Story = { args: { initial: TABLE, monospace: true } };

/** An error from the page: the text area is invalid and the message is linked to it. */
export const Error: Story = {
  args: {
    initial: TABLE,
    monospace: true,
    error: "Row 2: the capital left is not the row above's less this row's capital.",
  },
};

export const Phone: Story = {
  args: { initial: TABLE, monospace: true },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
