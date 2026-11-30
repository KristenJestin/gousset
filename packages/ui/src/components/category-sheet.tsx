import { useState } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import type { PaletteColor } from "../lib/palette";
import { Button } from "./button";
import { CategoryIcon } from "./category-icon";
import { CategoryIconChoice } from "./category-icon-choice";
import { ColorSwatches } from "./color-swatches";
import { FormMessage } from "./form-message";
import type { CategoryIconName } from "./icons";
import { Select } from "./select";
import { Sheet } from "./sheet";
import { TextField } from "./text-field";

export type CategoryKind = "expense" | "income";

/** A category as the sheet holds it, sent on save. */
export type CategoryDraft = {
  name: string;
  kind: CategoryKind;
  /** The top-level category it goes under; none at the top level. */
  parentId: string | null;
  /** Its icon; none yet: shown with `other`'s. */
  icon: CategoryIconName | null;
  /** Its own colour; none: its parent's, or none at all at the top level. */
  color: PaletteColor | null;
};

/** A top-level category one may go under, with its colour, which a child without its own takes. */
export type CategoryParent = { id: string; name: string; color: PaletteColor | null };

/** A refusal said under the name, or under the form. */
export type CategorySheetErrors = { name?: string; form?: string };

export type CategorySheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The category edited, by its name; none for a new one, which also asks its kind and parent. */
  editing: string | null;
  /** The draft it opens with. A new opening changes the sheet's `key`. */
  initial: CategoryDraft;
  /** The top-level categories in use of each kind, its own parent among them. */
  parents: { [Kind in CategoryKind]: ReadonlyArray<CategoryParent> };
  /** Sends the draft; the page says a refusal with `errors`, and closes the sheet once accepted. */
  onSave: (draft: CategoryDraft) => Promise<void>;
  errors?: CategorySheetErrors;
};

/** The value of the "Under" select that stands for the top level. */
const TOP = "top";

/**
 * A category, new or saved, in one sheet (#294): its name, then, for a new one, its kind and the
 * category it goes under, then its colour and its icon, saved together. The sheet's head shows it
 * as the lists will, its icon on a tile of its colour and its name, following each change. A child
 * without a colour of its own takes its parent's, as its first swatch and a line under the palette
 * say. It opens on the name; while sent it stays open, Save busy; a refused name is said under its
 * field, any other refusal above the buttons.
 *
 * Motion: the sheet slides in from the right in 300 ms, ease-out, and out in 200 ms, ease-in; from
 * the bottom on a phone; its backdrop fades in 200 ms (`Sheet`). A chosen swatch's or icon's ring
 * comes in 150 ms. Cut under reduced motion.
 */
export function CategorySheet({
  open,
  onOpenChange,
  editing,
  initial,
  parents,
  onSave,
  errors = {},
}: CategorySheetProps) {
  const messages = useUiMessages().categorySheet;
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const offered = parents[draft.kind];
  const parent = offered.find((each) => each.id === draft.parentId);

  const change = (patch: Partial<CategoryDraft>) => {
    setDraft({ ...draft, ...patch });
  };

  const save = async () => {
    setSaving(true);

    try {
      await onSave(draft);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={editing === null ? messages.newTitle : messages.editTitle(editing)}
      description={
        <span data-slot="category-preview" className="flex min-w-0 items-center gap-2 pt-1">
          <CategoryIcon icon={draft.icon ?? "other"} color={draft.color ?? parent?.color ?? null} />
          <span className="truncate font-medium text-foreground">
            {draft.name.trim() === "" ? messages.newName : draft.name}
          </span>
        </span>
      }
      sending={saving}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      actions={
        <Button type="submit" loading={saving}>
          {editing === null ? messages.create : messages.save}
        </Button>
      }
    >
      <TextField
        label={messages.name}
        value={draft.name}
        onChange={(event) => change({ name: event.target.value })}
        error={errors.name}
        autoComplete="off"
        required
      />
      {editing === null ? (
        <>
          <Select
            label={messages.kind}
            items={[
              { value: "expense", label: messages.expense },
              { value: "income", label: messages.income },
            ]}
            value={draft.kind}
            onValueChange={(value) => {
              // A parent of the other kind cannot be kept.
              if ((value === "expense" || value === "income") && value !== draft.kind) {
                change({ kind: value, parentId: null });
              }
            }}
            required
          />
          <Select
            label={messages.parent}
            items={[
              { value: TOP, label: messages.topLevel },
              ...offered.map((each) => ({ value: each.id, label: each.name })),
            ]}
            value={draft.parentId ?? TOP}
            onValueChange={(value) =>
              change({ parentId: value === null || value === TOP ? null : value })
            }
            required
          />
        </>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <ColorSwatches
          label={messages.color}
          value={draft.color}
          onChange={(color) => change({ color })}
          noneLabel={parent === undefined ? messages.colorNone : messages.colorParent(parent.name)}
          noneColor={parent?.color ?? null}
        />
        {parent === undefined ? null : (
          <p className="text-xs text-muted-foreground">{messages.colorInherited(parent.name)}</p>
        )}
      </div>
      <CategoryIconChoice
        label={messages.icon}
        value={draft.icon}
        onChange={(icon) => change({ icon })}
      />
      <FormMessage message={errors.form} />
    </Sheet>
  );
}
