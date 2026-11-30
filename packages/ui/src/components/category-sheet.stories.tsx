import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import { Button } from "./button";
import { CategorySheet } from "./category-sheet";
import type { CategoryDraft, CategorySheetErrors } from "./category-sheet";

const PARENTS = {
  expense: [
    { id: "housing", name: "Housing", color: "blue" },
    { id: "groceries", name: "Groceries", color: "green" },
    { id: "transport", name: "Transport", color: "cyan" },
  ],
  income: [{ id: "salary", name: "Salary", color: "green" }],
} as const;

const GROCERIES: CategoryDraft = {
  name: "Groceries",
  kind: "expense",
  parentId: null,
  icon: "groceries",
  color: "green",
};

/** A child of Housing without a colour of its own: shown in Housing's blue. */
const RENT: CategoryDraft = {
  name: "Rent",
  kind: "expense",
  parentId: "housing",
  icon: "rent",
  color: null,
};

const EMPTY: CategoryDraft = { name: "", kind: "expense", parentId: null, icon: null, color: null };

type EditingProps = {
  editing: string | null;
  initial: CategoryDraft;
  errors?: CategorySheetErrors;
  /** How long the page takes to answer Save, in milliseconds. */
  answersIn?: number;
};

/** The sheet as a page holds it, open at first; Save says what was sent, then closes it. */
function Editing({ editing, initial, errors, answersIn = 400 }: EditingProps) {
  const [open, setOpen] = useState(true);
  const [opened, setOpened] = useState(0);
  const [saved, setSaved] = useState<CategoryDraft>();

  return (
    <div className="flex flex-col items-start gap-3">
      <Button
        variant="secondary"
        onClick={() => {
          setOpened(opened + 1);
          setOpen(true);
        }}
      >
        Open the category
      </Button>
      <p data-testid="saved" className="text-sm text-muted-foreground">
        {saved === undefined ? "Not saved" : `Saved: ${JSON.stringify(saved)}`}
      </p>
      <CategorySheet
        key={opened}
        open={open}
        onOpenChange={setOpen}
        editing={editing}
        initial={initial}
        parents={PARENTS}
        errors={errors}
        onSave={async (draft) => {
          await new Promise((resolve) => {
            setTimeout(resolve, answersIn);
          });
          setSaved(draft);
          setOpen(false);
        }}
      />
    </div>
  );
}

/**
 * A category in one sheet (#294; the grey wireframes' layout A): its name, its colour and its
 * icon, one Save for the three. Its head shows it as the lists will, following each change. A new
 * one also asks its kind and the category it goes under. "Move under…" and "Benchmark" stay in
 * the row's menu, each in its own dialog.
 *
 * It opens on the name. While sent it stays open, Save busy; a refused name is said under its
 * field, any other refusal above the buttons.
 *
 * Motion: it slides in from the right in 300 ms, ease-out, and out in 200 ms; from the bottom on a
 * phone; its backdrop fades in 200 ms; a chosen swatch's or icon's ring comes in 150 ms. Cut under
 * reduced motion.
 *
 * Don't: save as the fields change, or mark a chosen icon otherwise than a chosen colour.
 */
const meta = {
  title: "Categories/CategorySheet",
  component: Editing,
  args: { editing: "Groceries", initial: GROCERIES },
} satisfies Meta<typeof Editing>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Editing Groceries, opened from its row's menu. */
export const Default: Story = {};

/** "Add a category": nothing typed nor chosen yet, its kind and its place asked too. */
export const New: Story = { args: { editing: null, initial: EMPTY } };

/** A subcategory without a colour of its own: "As Housing", and the rule said once. */
export const Inherited: Story = { args: { editing: "Rent", initial: RENT } };

/** A name already taken at this level: said under the field, the sheet left open. */
export const Refused: Story = {
  args: {
    initial: { ...GROCERIES, name: "Transport" },
    errors: { name: "A category of this name is already at this level." },
  },
};

/** Save pressed, the page still answering: Save busy, nothing closes the sheet. */
export const Saving: Story = { args: { answersIn: 600_000 } };

export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

export const French: Story = {
  render: () => (
    <InFrench>
      <Editing editing="Loyer" initial={{ ...RENT, name: "Loyer" }} />
    </InFrench>
  ),
};
