import { useId, useState } from "react";
import type { ReactNode } from "react";

import { cn } from "../lib/utils";
import { Icon } from "./icon";
import { Unfold } from "./unfold";

export type AccountDetailsProps = {
  /** The fold's title: "Details". */
  title: string;
  /** What it holds in one line, already worded: "Riverside Bank · EUR · opened Mar 3, 2019". */
  summary: string;
  /** The details once open: the settings, with Edit. */
  children: ReactNode;
};

/**
 * An account's details folded to one row at the bottom of its page (#509;
 * docs/prototypes/1.0/02-account.html, decision 8): its title and its bank, currency, opening date
 * and how it is kept in one line; pressed, the settings unfold under it, with Edit. Never a block
 * of "Not set" above the lines.
 *
 * Motion: the details unfold in place from their top edge (250 ms, ease-out, `Unfold`), as the
 * review's rows do; folding is at once. Cut under reduced motion, where they simply appear.
 */
export function AccountDetails({ title, summary, children }: AccountDetailsProps) {
  const [open, setOpen] = useState(false);
  const id = useId();

  return (
    <section
      aria-label={title}
      data-slot="account-details"
      className="flex w-full flex-col rounded-xl border bg-card text-card-foreground"
    >
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          className="flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-xl px-4 text-left transition-colors duration-150 hover:bg-muted md:px-6"
          onClick={() => setOpen(!open)}
        >
          <span className={cn("flex text-muted-foreground", open && "rotate-180")}>
            <Icon name="expand" size="sm" />
          </span>
          <span className="shrink-0 text-base font-semibold">{title}</span>
          <span className="min-w-0 truncate text-xs text-muted-foreground">{summary}</span>
        </button>
      </h2>
      <div id={id}>
        {open ? (
          <Unfold>
            <div className="px-4 pb-4 md:px-6 md:pb-6">{children}</div>
          </Unfold>
        ) : null}
      </div>
    </section>
  );
}
