import type { ReactNode } from "react";

import { cn } from "../lib/utils";
import { TextField } from "./text-field";

export type ImportIsinsItem = {
  /** The security's name, as the broker's file writes it: what the user recognises. */
  name: string;
  /** Its field's label for screen readers ("ISIN of <name>"): the name is its visible label. */
  label: string;
  /** The name its ISIN submits under: its security's own, the list narrowing as ISINs are given. */
  field: string;
  /** Why this field's ISIN was refused, under it. */
  error?: string;
};

export type ImportIsinsProps = {
  /** What the import asks: the ISINs its file does not give. */
  message: string;
  /** One line per security asked, in the file's order. */
  items: ReadonlyArray<ImportIsinsItem>;
  /** What each field shows while empty: how an ISIN is written. */
  placeholder: string;
  /** The buttons, the main one last: on a phone it comes first, full width. */
  actions: ReactNode;
  /** Why the answer as a whole was refused, under the lines; announced, and faded in. */
  error?: string;
};

/**
 * What an import waits for when a broker's file names its securities without their ISIN (#453),
 * under its file's row on the import screen: the question, then one line per security, its name as
 * the file writes it beside a field for its ISIN, then the buttons. On a wide screen each name and
 * its field share a line; on a phone they stack, the main button first. It draws the same inset as
 * `ImportPrompt`, which asks one question on one line: this one asks one per security. The page
 * puts it inside its form. No field is required: the user may give some now and the others later.
 * A field refused says why under it.
 *
 * The refusal's alert is always in the page, empty until a refusal comes, so that screen readers
 * announce it; it takes no line until then.
 *
 * Motion: none of its own; it unfolds with its row's content (250 ms), and a refusal fades in
 * under the lines in 200 ms, as `ImportPrompt`'s does. Cut under reduced motion: it appears.
 */
export function ImportIsins({ message, items, placeholder, actions, error }: ImportIsinsProps) {
  return (
    <div
      data-slot="import-isins"
      className="flex flex-col rounded-md bg-muted/70 p-3 md:py-2 md:pr-2 md:pl-3"
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-foreground">{message}</p>
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <li
              key={item.field}
              className={cn(
                "flex flex-col gap-1.5 md:flex-row md:justify-between md:gap-3",
                item.error === undefined ? "md:items-center" : "md:items-start",
              )}
            >
              <span
                className={cn(
                  "min-w-0 text-sm font-medium break-words text-foreground",
                  item.error !== undefined && "md:pt-1.5",
                )}
              >
                {item.name}
              </span>
              <div className="md:w-60 md:shrink-0">
                <TextField
                  label={item.label}
                  hideLabel
                  size="sm"
                  name={item.field}
                  placeholder={placeholder}
                  autoComplete="off"
                  spellCheck={false}
                  error={item.error}
                />
              </div>
            </li>
          ))}
        </ul>
        <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end md:gap-3">
          {actions}
        </div>
      </div>
      <p role="alert" data-slot="import-isins-error" className="text-sm text-destructive">
        {error === undefined ? null : (
          <span key={error} className="mt-2 block animate-in duration-200 ease-out fade-in">
            {error}
          </span>
        )}
      </p>
    </div>
  );
}
