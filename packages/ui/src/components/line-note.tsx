import { useState } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { TextAreaField } from "./text-area-field";

export type LineNoteProps = {
  /** The user's own words, as they wrote them; `null` while there are none. */
  note: string | null;
  /** The line's expense has other lines, which show this note too: the dialog says so. */
  shared?: boolean;
  /** The most characters a note holds, said in the dialog; the server refuses more. */
  maxLength: number;
  /**
   * Saves what was typed (empty removes the note): true once saved, which closes the dialog. A
   * refusal is the page's to word, in `error`.
   */
  onSave: (note: string) => Promise<boolean>;
  /** A refusal of the last save, worded by the page, shown under the field. */
  error?: string;
};

/**
 * The user's own note on a line, in its detail (`LineDetail`'s `note`, #457): its words under
 * "Note", never translated, and "Edit"; with none, "Add a note". Either button opens a `Dialog`
 * holding a `TextAreaField` with the note as it is; saving it empty removes it. The submit is busy
 * until `onSave` settles, a refusal shows under the field and the dialog stays open; closing it
 * changes nothing. The two buttons are one, at one place in the tree, so that focus comes back to
 * it once saved.
 *
 * Motion: none of its own; the row does not animate. The dialog is `Dialog`'s: it fades and grows
 * in 200 ms, ease-out (on a phone it slides up from the bottom edge), and leaves the same way. Cut
 * under reduced motion.
 */
export function LineNote({ note, shared = false, maxLength, onSave, error }: LineNoteProps) {
  const words = useUiMessages().operations;
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);

  const openDialog = () => {
    // Each opening starts from the note the line has.
    setTyped(note ?? "");
    setOpen(true);
  };

  const save = async () => {
    setBusy(true);

    try {
      if (await onSave(typed)) {
        setOpen(false);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-slot="line-note" className="flex items-start justify-between gap-3 text-sm">
      {note === null ? (
        <span className="flex h-8 items-center text-muted-foreground">{words.note}</span>
      ) : (
        <dl className="flex min-w-0 flex-col gap-1">
          <dt className="text-muted-foreground">{words.note}</dt>
          <dd className="break-words whitespace-pre-line text-foreground">{note}</dd>
        </dl>
      )}
      <div className="flex shrink-0">
        <Button
          variant="secondary"
          size="sm"
          aria-label={note === null ? undefined : words.noteEditLabel}
          onClick={openDialog}
        >
          {note === null ? words.noteAdd : words.noteEdit}
        </Button>
      </div>
      <Dialog
        title={words.note}
        description={shared ? words.noteShared(maxLength) : words.noteDescription(maxLength)}
        open={open}
        onOpenChange={setOpen}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        actions={
          <Button type="submit" loading={busy}>
            {words.noteSave}
          </Button>
        }
      >
        <TextAreaField
          label={words.note}
          hideLabel
          rows={3}
          value={typed}
          onValueChange={setTyped}
          error={error}
        />
      </Dialog>
    </div>
  );
}
