import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { CATEGORIES } from "../stories/made-up";
import { Combobox } from "./combobox";

const categories = CATEGORIES.map((category) => ({
  value: category.id,
  label: category.name,
  icon: category.icon,
}));

/**
 * Saved for as long as asked from each choice, as a page saves it: the new value at once, pending
 * until the save ends. The loader shows only once the save has lasted 300 ms.
 */
function SavedIn({ milliseconds }: { milliseconds: number }) {
  const [kept, setKept] = useState("housing");
  const [saving, setSaving] = useState<string>();

  return (
    <Combobox
      label="Category"
      items={categories}
      placeholder="Search a category"
      value={saving ?? kept}
      pending={saving !== undefined}
      onValueChange={(next) => {
        if (saving !== undefined || next === null) {
          return;
        }

        setSaving(next);
        setTimeout(() => {
          setKept(next);
          setSaving(undefined);
        }, milliseconds);
      }}
    />
  );
}

/**
 * One choice among a long list, found by typing, on ui-sdk's `Combobox`. Typing filters the list
 * (case and accents ignored) and highlights the first match; Enter chooses it. When nothing
 * matches, the list says so, and screen readers hear the count of results once typing pauses.
 * The value is always one of the items: closing without choosing puts the chosen label back. Saved
 * by the page as soon as it is chosen, it shows the choice at once and is `pending` until the save
 * ends (`aria-busy`): a save that lasts shows the loader in place of its arrows; a refused one goes
 * back, and the page says why.
 *
 * Motion: the list fades in with a slight scale from the input (150 ms, ease-out) and leaves the
 * same way; cut under reduced motion. The loader shows after 300 ms, stays at least 500 ms, and
 * only pulses under reduced motion (`Loader`).
 *
 * Don't: use it for a free text with suggestions (the value must be an item), for a handful of
 * items (that is `Select`), or restyle it in a page.
 */
const meta = {
  title: "Forms/Combobox",
  component: Combobox,
  args: {
    label: "Category",
    name: "category",
    items: categories,
    placeholder: "Search a category",
  },
} satisfies Meta<typeof Combobox>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** A value chosen: its label in the input, its icon before it. */
export const Chosen: Story = { args: { defaultValue: "subscriptions" } };

export const WithDescription: Story = {
  args: { description: "Type a few letters to find it." },
};

export const Required: Story = { args: { required: true } };

export const Error: Story = { args: { error: "Choose a category for this expense." } };

export const Disabled: Story = { args: { disabled: true, defaultValue: "health" } };

export const Small: Story = { args: { size: "sm" } };

/** Chosen, its save still running (#238): busy, the loader in place of the arrows. */
export const Pending: Story = { args: { value: "subscriptions", pending: true } };

/** A save of 1.5 s from each choice: pending throughout, the loader from 300 ms. */
export const SlowSave: Story = { render: () => <SavedIn milliseconds={1500} /> };

/** A save of 100 ms: pending, but too short for the loader to show. */
export const FastSave: Story = { render: () => <SavedIn milliseconds={100} /> };

export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  args: { description: "Type a few letters to find it." },
};
