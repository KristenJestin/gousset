import type { FormEvent } from "react";
import { useState } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { Button } from "./button";
import { Dialog, DialogClose } from "./dialog";
import { TextField } from "./text-field";

/** The ISIN given for one security's name. */
export type SecurityNamesItem = { name: string; isin: string };

export type SecurityNamesProps = {
  /** One row each, in the page's order. */
  items: ReadonlyArray<SecurityNamesItem>;
  /** The row's "Change" was pressed. */
  onChange: (item: SecurityNamesItem) => void;
  /** The row's "Forget" was pressed. */
  onForget: (item: SecurityNamesItem) => void;
};

/**
 * The ISINs the user gave for the securities a broker's file names without one (#472): one row per
 * name, its ISIN under it, then "Change" and "Forget", each named with its security for screen
 * readers. A long name wraps whole, since two funds' names often differ at their end; on a phone
 * the buttons go under it.
 *
 * Motion: none of its own: a row changes and leaves at once; what moves is the dialog each button
 * opens (200 ms), cut under reduced motion.
 */
export function SecurityNames({ items, onChange, onForget }: SecurityNamesProps) {
  const messages = useUiMessages().securityNames;

  return (
    <ul aria-label={messages.list} data-slot="security-names" className="flex flex-col divide-y">
      {items.map((item) => (
        <li
          key={item.name}
          className="flex flex-col gap-2 py-3 md:flex-row md:items-center md:justify-between md:gap-3"
        >
          <div className="flex min-w-0 flex-col">
            <span className="text-sm font-medium break-words text-foreground">{item.name}</span>
            <span className="text-sm text-muted-foreground tabular-nums">{item.isin}</span>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button
              variant="secondary"
              size="sm"
              aria-label={messages.changeLabel(item.name)}
              onClick={() => onChange(item)}
            >
              {messages.change}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={messages.forgetLabel(item.name)}
              onClick={() => onForget(item)}
            >
              {messages.forget}
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

export type SecurityNameFormProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The security, and what changing its ISIN does. */
  description: string;
  /** The ISIN it has, which the field starts with. */
  isin: string;
  /** Why the ISIN was refused, under the field. */
  error?: string;
  sending?: boolean;
  /** The ISIN is saved, and this is what to know of it: shown in place of the field, until closed. */
  saved?: string;
  onSubmit: (isin: string) => void;
  /** Something was typed: to take the refusal away. */
  onInput?: () => void;
};

/**
 * The dialog that changes the ISIN given for a security's name (#472): its ISIN to replace, a
 * refusal under the field. With `saved`, the same dialog says what the change leaves to know, with
 * "Done". Give it a new `key` each time it opens, so that it starts from the ISIN held.
 *
 * Motion: `Dialog`'s. Cut under reduced motion.
 */
export function SecurityNameForm({
  open,
  onOpenChange,
  description,
  isin,
  error,
  sending = false,
  saved,
  onSubmit,
  onInput,
}: SecurityNameFormProps) {
  const messages = useUiMessages().securityNames;
  const [value, setValue] = useState(isin);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(value.trim());
  }

  if (saved !== undefined) {
    return (
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={messages.savedTitle}
        description={saved}
        actions={
          <DialogClose>
            <Button>{messages.done}</Button>
          </DialogClose>
        }
      />
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={messages.changeTitle}
      description={description}
      onSubmit={submit}
      onInput={onInput}
      sending={sending}
      actions={
        <Button type="submit" loading={sending}>
          {messages.save}
        </Button>
      }
    >
      <TextField
        label={messages.field}
        required
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        error={error}
      />
    </Dialog>
  );
}
