import type { AnchorHTMLAttributes, ReactNode, Ref } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { cn } from "../lib/utils";
import { Chip } from "./chip";
import { Icon } from "./icon";
import { Skeleton, SkeletonFrame } from "./skeleton";

// The subjects' screen (docs/wireframes, screen 5): their tree in a column, the chosen subject's
// page beside it; on a phone the tree first, the page under it.

/**
 * The subjects' screen: `tree` in a column of its own beside the subject's page (`children`) from
 * 768 px on, the two one under the other on a phone. The column may hold more than the tree (what
 * is waited for, #217), each piece apart. From 1024 px on it is as wide as its longest row, within
 * bounds, so that names are not cut while the page leaves room (#298).
 */
export function SubjectsLayout({ tree, children }: { tree: ReactNode; children: ReactNode }) {
  return (
    <div data-slot="subjects-layout" className="flex flex-col gap-6 md:flex-row md:items-start">
      <div
        data-slot="subjects-column"
        className="flex shrink-0 flex-col gap-6 md:w-64 lg:w-max lg:max-w-80 lg:min-w-64 xl:max-w-sm"
      >
        {tree}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-6">{children}</div>
    </div>
  );
}

export type SubjectHeadingProps = {
  /** The subject's name: the page's heading under the screen's title. */
  name: string;
  /** Short words beside the name, already worded: "has a value", its dates, "archived". */
  tags?: ReadonlyArray<string>;
  /** At the end of the line: the period's choice, the button that opens its sheet. */
  actions?: ReactNode;
};

/**
 * The head of a subject's page (docs/wireframes, screen 5): its name and what it is (has a value,
 * its dates, archived), then its period's choice and "Edit" at the end of the line; on a phone
 * they go under the name when the line is full.
 */
export function SubjectHeading({ name, tags = [], actions }: SubjectHeadingProps) {
  return (
    <header data-slot="subject-heading" className="flex flex-wrap items-center gap-3">
      <h2 className="min-w-0 truncate text-lg font-semibold">{name}</h2>
      {tags.map((tag) => (
        <Chip key={tag}>{tag}</Chip>
      ))}
      {actions === undefined ? null : (
        <div className="ms-auto flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </header>
  );
}

/**
 * The tree's action ("New"), for a sheet it opened to send focus back to once the button that
 * opened it is gone: the empty state's, which the first subject replaces with the tree.
 */
export const SUBJECT_TREE_ACTION = '[data-slot="subject-tree-action"] button';

export type SubjectTreeProps = {
  /** What the tree is, its heading and its navigation's name ("Your subjects"). */
  label: string;
  /** Beside the heading: the button that makes a subject ("New"). */
  action?: ReactNode;
  /** `SubjectTreeItem`s, in tree order: each parent before its children. */
  children: ReactNode;
};

/**
 * The user's subjects as a tree (docs/wireframes, screen 5, block 1): each a link to its page, its
 * children indented under it, its cost per month or its dates at the end, an archived one marked.
 * A subject that groups others (#300) shows a folder before its name, set in bold, and its subjects
 * hang from a line under it. The subject shown is the current link (`aria-current="page"`, set by
 * the router).
 */
export function SubjectTree({ label, action, children }: SubjectTreeProps) {
  return (
    <nav
      aria-label={label}
      data-slot="subject-tree"
      className="flex flex-col gap-2 rounded-xl border bg-card p-3 text-card-foreground"
    >
      <div className="flex min-h-8 items-center justify-between gap-2 ps-2">
        <h2 className="text-sm font-semibold">{label}</h2>
        {action === undefined ? null : (
          <div data-slot="subject-tree-action" className="flex">
            {action}
          </div>
        )}
      </div>
      <ul className="flex flex-col gap-0.5">{children}</ul>
    </nav>
  );
}

/** How far a row is indented, by its depth; deeper ones stay at the last step. */
const INDENT = ["ps-2", "ps-6", "ps-10", "ps-14", "ps-18"] as const;

/** Where the line of a group at each depth runs: under its folder's middle. */
const RAIL = ["start-4", "start-8", "start-12", "start-16"] as const;

export type SubjectTreeItemProps = Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "className" | "children"
> & {
  ref?: Ref<HTMLAnchorElement>;
  name: string;
  /** 0 at the top: a child is indented under its parent. */
  depth: number;
  /**
   * At the end of the row, already worded: "€165/month", "€68/month in all" for a group, "last Jun
   * 2022" for one with nothing this year, "3–17 Jul. 2028".
   */
  figure: string;
  archived?: boolean;
  /**
   * A subject that groups others (#300): what it is, already worded ("group of 2"), said to screen
   * readers; seen as a folder before its name, in bold. Left out for any other subject.
   */
  group?: string;
};

/**
 * One subject of a `SubjectTree`: a link to its page, the app's router link (`createLink`). The
 * current one stands out. Its background shows on hover in 150 ms, cut under reduced motion; its
 * focus ring is drawn inside, the rows touching each other. A name cut short shows whole, on two
 * lines, while the row is hovered or focused; its figure always holds one line. A group's row has
 * its folder and its name in bold; each row within a group draws the line of every group above it.
 */
export function SubjectTreeItem({
  name,
  depth,
  figure,
  archived = false,
  group,
  ...props
}: SubjectTreeItemProps) {
  const messages = useUiMessages().subjects;

  return (
    <li>
      <a
        {...props}
        data-slot="subject-row"
        data-depth={depth}
        data-archived={archived ? "" : undefined}
        data-group={group === undefined ? undefined : ""}
        className={cn(
          "group relative flex h-10 items-center gap-2 rounded-md pe-2 text-sm transition-colors duration-150 ease-out hover:bg-muted",
          "aria-[current=page]:bg-muted aria-[current=page]:font-medium",
          "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          INDENT[Math.min(depth, INDENT.length - 1)],
          archived ? "text-muted-foreground" : "text-foreground",
        )}
      >
        {RAIL.slice(0, depth).map((place) => (
          <span
            key={place}
            aria-hidden="true"
            data-slot="subject-row-rail"
            className={cn("absolute -inset-y-px w-px bg-border", place)}
          />
        ))}
        {group === undefined ? null : (
          <span className="flex shrink-0 text-muted-foreground">
            <Icon name="group" />
          </span>
        )}
        <span
          data-slot="subject-row-name"
          className={cn(
            "min-w-0 flex-1 truncate group-hover:line-clamp-2 group-hover:whitespace-normal group-focus-visible:line-clamp-2 group-focus-visible:whitespace-normal",
            group !== undefined && "font-semibold",
          )}
        >
          {name}
        </span>
        {group === undefined ? null : <span className="sr-only">{group}</span>}
        {archived ? <Chip>{messages.archived}</Chip> : null}
        <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
          {figure}
        </span>
      </a>
    </li>
  );
}

/** A `SubjectTree` on its way: its heading's place and `rows` rows of the same height. */
export function SubjectTreeSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <SkeletonFrame>
      <div className="flex flex-col gap-2 rounded-xl border bg-card p-3">
        <div className="flex min-h-8 items-center ps-2">
          <Skeleton className="h-4 w-24" />
        </div>
        <div className="flex flex-col gap-0.5">
          {Array.from({ length: rows }, (_, row) => (
            <div key={row} className="flex h-10 items-center justify-between gap-2 px-2">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-3 w-16" />
            </div>
          ))}
        </div>
      </div>
    </SkeletonFrame>
  );
}
