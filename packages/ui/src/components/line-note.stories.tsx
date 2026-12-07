import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import { LineNote } from "./line-note";
import type { LineNoteProps } from "./line-note";

type SavingProps = Omit<LineNoteProps, "onSave" | "error">;

/** The row as the operations page holds it, 340 px wide (about a phone's detail sheet). */
function Saving(props: SavingProps) {
  const [note, setNote] = useState(props.note);
  const [error, setError] = useState<string>();

  const save = async (typed: string) => {
    const trimmed = typed.trim();

    if (Array.from(trimmed).length > props.maxLength) {
      setError(`A note is ${props.maxLength} characters at most.`);

      return false;
    }

    setError(undefined);
    setNote(trimmed === "" ? null : trimmed);

    return true;
  };

  return (
    <div className="flex w-85 max-w-full flex-col gap-3">
      <LineNote {...props} note={note} error={error} onSave={save} />
    </div>
  );
}

/**
 * The user's own note on a line, in its detail (`LineDetail`'s `note`, #457): their words under
 * "Note" and "Edit", or "Add a note" while there are none. Either opens a dialog holding the text;
 * saved empty, the note is removed. When the line's expense has other lines, the dialog says they
 * show it too.
 *
 * Motion: none of its own; the row does not animate. The dialog is `Dialog`'s, 200 ms in and out,
 * ease-out. Cut under reduced motion.
 *
 * Don't: translate or reword the note, or put the field in the detail itself: the form is the
 * dialog's.
 */
const meta = {
  title: "Operations/LineNote",
  component: Saving,
  args: { note: "Skyforge + Tide Runner", maxLength: 500 },
} satisfies Meta<typeof Saving>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Written: Story = {};

export const None: Story = { args: { note: null } };

/** A long note wraps, whole, beside its button. */
export const Long: Story = {
  args: {
    note: "refund of Skyforge + Tide Runner, invoice 2026-118, sent to the works council on the 14th with both receipts",
    shared: true,
  },
};

export const French: Story = {
  render: (args) => (
    <InFrench>
      <Saving {...args} />
    </InFrench>
  ),
};
