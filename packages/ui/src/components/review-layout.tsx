import type { ReactNode } from "react";

import { cn } from "../lib/utils";
import { Icon } from "./icon";
import { Skeleton } from "./skeleton";

// The monthly review's pieces (#508, docs/prototypes/1.0/01-overview.html): the status line under
// the page's title, the month across the page, then two columns of matching weight (3:2), which a
// phone reads as one column in an order of its own. The page itself is the frame's `Page`, the
// month switcher beside its title.

export type ReviewStatusProps = {
  /** How far the month has gone: "Day 7 of 31"; none for a month over. */
  day?: string;
  /**
   * How far the statements go. `behind` marks the fact to act on with the warning's fill ("2 of 5
   * accounts imported to Dec 7"), the rest of the sentence after it plain.
   */
  imports?: { text: string; behind: boolean; rest?: string };
  /** What else waits for a look, each on the warning's fill: a benefit credit expiring (#515). */
  warnings?: ReadonlyArray<string>;
  /** At the end of the line: the link to import. */
  action?: ReactNode;
  /** Under it, what the screen shows when it is not the user's own data: "Made-up data…". */
  notice?: string;
};

/**
 * The review's status line (#508, decision 1): how complete the month is, said once, under the
 * title: the day, then which statements are behind, the fact to heed on the warning's fill
 * (docs/design.md, "States": a fill, never amber text), what benefit credits expire (#515), and
 * the link to import. It holds the height of one line on a wide screen and of two on a phone,
 * where its pieces wrap, so that the blocks under it stay where they are while its data loads; a
 * credit that expires may add a line. No motion.
 */
export function ReviewStatus({ day, imports, warnings = [], action, notice }: ReviewStatusProps) {
  return (
    <div className="-mt-3 flex flex-col gap-1.5">
      <p
        data-slot="review-status"
        className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground md:min-h-5"
      >
        {day === undefined ? null : (
          <span data-slot="review-day" className="inline-flex items-center gap-1.5">
            <Icon name="calendar" size="sm" />
            {day}
          </span>
        )}
        {imports === undefined ? null : (
          <span data-slot="review-imports" className="inline-flex min-w-0 items-center gap-1.5">
            <Icon name={imports.behind ? "importBehind" : "import"} size="sm" />
            <span>
              {imports.behind ? (
                <span
                  data-slot="warn-mark"
                  className="rounded-sm bg-warning px-1.5 py-px font-medium text-warning-foreground"
                >
                  {imports.text}
                </span>
              ) : (
                imports.text
              )}
              {imports.rest === undefined ? null : <> · {imports.rest}</>}
            </span>
          </span>
        )}
        {warnings.map((warning) => (
          <span
            key={warning}
            data-slot="review-warning"
            className="inline-flex min-w-0 items-center gap-1.5"
          >
            <Icon name="expiring" size="sm" />
            <span className="rounded-sm bg-warning px-1.5 py-px font-medium text-warning-foreground">
              {warning}
            </span>
          </span>
        ))}
        {action}
      </p>
      {notice === undefined ? null : (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Icon name="info" size="sm" />
          {notice}
        </p>
      )}
    </div>
  );
}

/**
 * The review's blocks under the month: one column on a phone and a tablet, two columns of matching
 * weight (3:2) from 1024 px. Its `ReviewColumn`s give way on a narrow screen, so that their blocks
 * follow the phone's order (`ReviewCell`'s `order`).
 */
export function ReviewGrid({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 md:gap-5 lg:grid lg:grid-cols-5 lg:items-start">
      {children}
    </div>
  );
}

export type ReviewColumnProps = {
  /** `main`: the wider left column (3 of 5); `side`: the right one (2 of 5). */
  column: "main" | "side";
  children: ReactNode;
};

/** A column of `ReviewGrid`, its blocks stacked; below 1024 px it gives way to the one column. */
export function ReviewColumn({ column, children }: ReviewColumnProps) {
  return (
    <div
      data-slot="review-column"
      data-column={column}
      className={cn(
        "contents lg:flex lg:min-w-0 lg:flex-col lg:gap-5",
        column === "main" ? "lg:col-span-3" : "lg:col-span-2",
      )}
    >
      {children}
    </div>
  );
}

/** Where a block stands in the one column of a phone: 1 first. */
const PHONE_ORDER = {
  1: "max-lg:order-1",
  2: "max-lg:order-2",
  3: "max-lg:order-3",
  4: "max-lg:order-4",
} as const;

export type ReviewCellProps = {
  /** Its place in the phone's one column (#508): to review, still to come, where, money in. */
  order: keyof typeof PHONE_ORDER;
  children: ReactNode;
};

/** One block of a `ReviewColumn`, with its place on a phone. */
export function ReviewCell({ order, children }: ReviewCellProps) {
  return <div className={cn("flex min-w-0 flex-col", PHONE_ORDER[order])}>{children}</div>;
}

/** `CountChip` while its count loads: the same size, so the block's title line keeps its height. */
export function CountChipSkeleton() {
  return <Skeleton className="h-5 w-5 rounded-full" />;
}

/** A small rounded count after a block's title: the lines to review. */
export function CountChip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1.5 text-xs font-medium">
      {children}
    </span>
  );
}
