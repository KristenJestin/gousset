import { useId, useState } from "react";
import type { ReactNode } from "react";

import { splitFileName } from "../lib/file-name";
import { cn } from "../lib/utils";
import { Icon } from "./icon";
import { MonthSeparator } from "./month-separator";
import { Unfold } from "./unfold";

// The import screen's files (#510, `docs/prototypes/1.0/03-import.html`): those waiting for an
// answer first, then those imported, one line each, the earlier months folded.

/**
 * The file's name. On a wide screen it holds one line, its start giving way with an ellipsis and
 * its end (dates, extension) kept whole; on a phone it takes two lines at most. The whole name is
 * its tooltip, and what screen readers hear.
 */
function FileName({ name }: { name: string }) {
  const { start, end } = splitFileName(name);

  return (
    <span
      title={name}
      data-slot="import-file-name"
      className="line-clamp-2 text-sm font-medium break-all text-foreground md:flex md:min-w-0 md:break-normal"
    >
      <span className="md:truncate">{start}</span>
      <span className="md:shrink-0 md:whitespace-nowrap">{end}</span>
    </span>
  );
}

export type ImportColumnsProps = {
  /** The files: what waits, then what was imported. */
  children: ReactNode;
  /** Beside them on a wide screen, under them on a phone: how far each account is imported. */
  aside: ReactNode;
};

/**
 * The import screen's two columns from a laptop up (3 to 2), the files on the left; one column
 * under 1024 px, the accounts under the files. Motion: none.
 */
export function ImportColumns({ children, aside }: ImportColumnsProps) {
  return (
    <div className="grid w-full items-start gap-6 lg:grid-cols-5">
      <div className="flex min-w-0 flex-col gap-6 lg:col-span-3">{children}</div>
      <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">{aside}</div>
    </div>
  );
}

export type ImportWaitingRow = {
  id: string;
  /** The file's name, as dropped. */
  file: string;
  /** What is known of it, worded: "OFX · Dec 1 to Dec 7 · 9 lines"; `null` while nothing is. */
  facts: string | null;
  /**
   * Its question and the answer beside it (`ImportPrompt` in its form), why it failed, or its
   * reading's progress (`JobProgress`). It unfolds when it appears.
   */
  content?: ReactNode;
};

/**
 * The files waiting for the user (#510, decision 1): a file whose account is to choose, a CSV
 * whose columns are to confirm, one being read or that failed, newest first. Each says its name
 * and what is known of it, then its question with its answer beside it, set in under the name. It
 * draws no block: the page puts it in one, first under the drop zone.
 *
 * Motion: a file's content unfolds when it appears (revealed from its top and faded in, 250 ms,
 * ease-out); cut under reduced motion, where it simply appears.
 */
export function ImportWaiting({
  label,
  rows,
}: {
  label: string;
  rows: ReadonlyArray<ImportWaitingRow>;
}) {
  return (
    <ul aria-label={label} data-slot="import-waiting" className="flex flex-col">
      {rows.map((row) => (
        <li
          key={row.id}
          data-slot="import-waiting-file"
          className="flex flex-col gap-3 border-t py-4 first:border-t-0 first:pt-0 last:pb-0"
        >
          <div className="flex items-start gap-3">
            <span className="flex h-5 items-center text-muted-foreground">
              <Icon name="file" />
            </span>
            {/* Focus comes here from code once the file's question is answered over the page
                (`lib/file-cell`): the keyboard stays on the file whose import goes on. */}
            <div
              data-file={row.id}
              tabIndex={-1}
              className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
            >
              <FileName name={row.file} />
              {row.facts === null ? null : (
                <span data-slot="import-file-facts" className="text-xs text-soft-foreground">
                  {row.facts}
                </span>
              )}
            </div>
          </div>
          {row.content === undefined ? null : (
            <Unfold>
              <div className="md:pl-7">{row.content}</div>
            </Unfold>
          )}
        </li>
      ))}
    </ul>
  );
}

export type ImportDoneRow = {
  id: string;
  /** The file's name, as dropped. */
  file: string;
  /** Its account and period, worded: "Current account · Dec 1 to Dec 7". */
  facts: string;
  /** The lines it added, worded: "3 new"; `null` for a file undone. */
  added: string | null;
  /** The lines already known, worded: "41 already known"; `null` for a file undone. */
  known: string | null;
  /** In place of its counts once undone: "Undone". */
  undone?: string;
  /** The link to its lines to review ("1 to review"), only when there are some. */
  review?: ReactNode;
  /** The day it was imported: "today", "Dec 6"; hidden on a phone. */
  day: string;
  /** What its import says beyond its counts (a balance ignored, an IBAN kept elsewhere). */
  note?: string;
  /** Its menu (`Menu` on an `IconButton`): undoing it. */
  actions?: ReactNode;
};

/**
 * The files imported (#510, decision 2), one line each, newest first: the file's name, its account
 * and period, its new lines (the one figure in the ink's weight) and those already known, the link
 * to its lines to review only when there are some, the day it was imported and its menu. A note of
 * its import goes under the line. No summary opens, no button continues to a review of nothing.
 * Under `month`, the month the rows belong to, for the eye (`MonthSeparator`).
 *
 * Motion: a file arriving (its import just done) unfolds at the top of its month's rows (250 ms,
 * ease-out); rows drawn by the server are shown as they are. Cut under reduced motion.
 */
export function ImportDone({
  label,
  month,
  rows,
}: {
  label: string;
  month?: string;
  rows: ReadonlyArray<ImportDoneRow>;
}) {
  return (
    <div className="flex flex-col">
      {month === undefined ? null : <MonthSeparator month={month} />}
      <ul aria-label={label} data-slot="import-done-list" className="flex flex-col">
        {rows.map((row) => (
          <li
            key={row.id}
            data-slot="import-done"
            data-undone={row.undone === undefined ? undefined : true}
          >
            <Unfold>
              <div className="flex items-center gap-3 border-b py-3">
                <span className="flex shrink-0 text-muted-foreground">
                  <Icon name="fileDone" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <FileName name={row.file} />
                  <span data-slot="import-file-facts" className="text-xs text-soft-foreground">
                    {row.facts}
                    {row.undone === undefined ? null : (
                      <>
                        <span aria-hidden="true">{" · "}</span>
                        <span data-figure="undone">{row.undone}</span>
                      </>
                    )}
                    {row.added === null ? null : (
                      <>
                        <span aria-hidden="true">{" · "}</span>
                        <span data-figure="added" className="font-medium text-foreground">
                          {row.added}
                        </span>
                      </>
                    )}
                    {row.known === null ? null : (
                      <>
                        <span aria-hidden="true">{" · "}</span>
                        <span data-figure="known">{row.known}</span>
                      </>
                    )}
                  </span>
                  {row.note === undefined ? null : (
                    <span data-slot="import-done-note" className="text-xs text-muted-foreground">
                      {row.note}
                    </span>
                  )}
                </div>
                {row.review === undefined ? null : (
                  <span data-figure="review" className="shrink-0">
                    {row.review}
                  </span>
                )}
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums max-md:hidden">
                  {row.day}
                </span>
                {row.actions === undefined ? null : <span className="shrink-0">{row.actions}</span>}
              </div>
            </Unfold>
          </li>
        ))}
      </ul>
    </div>
  );
}

export type ImportFoldProps = {
  /** What it folds: "November 2026", "Earlier". */
  title: string;
  /** What it holds, worded: "6 files · 58 new lines". */
  summary: string;
  /** Drawn only once it is open: the page reads a month's files then. */
  children: ReactNode;
};

/**
 * An earlier month of the files imported, folded to one line (#510, decision 3): its name and what
 * it holds; a press opens its files in place, under it, and closes them again. Forty files are
 * five lines. The earlier months themselves fold under one ("Earlier").
 *
 * Motion: the files unfold in place (revealed from their top and faded in, 250 ms, ease-out) and
 * the chevron turns in the same time; cut under reduced motion.
 */
export function ImportFold({ title, summary, children }: ImportFoldProps) {
  const [open, setOpen] = useState(false);
  const content = useId();

  return (
    <div data-slot="import-fold" className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={content}
        className="flex min-h-11 w-full cursor-pointer items-center gap-2 border-b text-left text-sm font-medium transition-colors duration-150 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() => setOpen(!open)}
      >
        <span
          className={cn(
            "flex shrink-0 text-muted-foreground transition-transform duration-250 ease-out",
            !open && "-rotate-90",
          )}
        >
          <Icon name="expand" size="sm" />
        </span>
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="shrink-0 text-xs font-normal text-muted-foreground">{summary}</span>
      </button>
      <div id={content}>
        {open ? (
          <Unfold>
            <div className="flex flex-col md:pl-6">{children}</div>
          </Unfold>
        ) : null}
      </div>
    </div>
  );
}
