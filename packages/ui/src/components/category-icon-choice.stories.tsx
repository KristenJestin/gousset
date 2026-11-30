import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import { CategoryIconChoice } from "./category-icon-choice";
import type { CategoryIconName } from "./icons";

/** The grid, with the icon chosen written under it so it can be seen to change. */
function Choosing({
  initial,
  disabled,
}: {
  initial: CategoryIconName | null;
  disabled?: boolean;
}) {
  const [chosen, setChosen] = useState(initial);

  return (
    <div className="flex max-w-md flex-col gap-3 rounded-lg border bg-popover p-4">
      <CategoryIconChoice label="Icon" value={chosen} onChange={setChosen} disabled={disabled} />
      <p className="text-sm text-muted-foreground" data-testid="chosen">
        Chosen: {chosen ?? "none"}
      </p>
    </div>
  );
}

/**
 * A category's icon (#205), among those `icons.ts` offers, in their order: a grid of tiles in a
 * radio group (Tab reaches it, the arrow keys move through it), each named by what it means, its
 * last row centred. The chosen one is ringed, as a chosen colour swatch is (#294); the name of the
 * icon pointed at or focused, else of the chosen one, is written beside the label.
 *
 * Motion: a tile's colours and ring change in 150 ms, ease-out. Cut under reduced motion.
 *
 * Don't: offer an emoji, or a drawing from outside `icons.ts`; add a second mark to the chosen
 * tile.
 */
const meta = {
  title: "Forms/CategoryIconChoice",
  component: Choosing,
  args: { initial: "groceries" },
} satisfies Meta<typeof Choosing>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Nothing chosen yet. */
export const NoneYet: Story = { args: { initial: null } };

export const Disabled: Story = { args: { disabled: true } };

export const French: Story = {
  render: () => (
    <InFrench>
      <Choosing initial="bakery" />
    </InFrench>
  ),
};

export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
