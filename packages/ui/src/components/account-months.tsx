import { useState } from "react";

import { usePageLanguage } from "../hooks/use-page-language";
import { useUiMessages } from "../hooks/use-ui-messages";
import type { Money } from "../lib/money";
import { cn } from "../lib/utils";
import { Amount } from "./amount";
import { Avatar } from "./avatar";
import type { AvatarFace } from "./avatar";
import { Button } from "./button";
import { FormMessage } from "./form-message";
import { Icon } from "./icon";
import type { IconName } from "./icons";
import { PlannedMark } from "./planned-mark";
import type { PlannedMarkProps } from "./planned-mark";
import { Skeleton, SkeletonFrame } from "./skeleton";
import { SubjectChips } from "./subject-chips";
import type { SubjectChipView } from "./subject-chips";

/** One line of an account, read as the operations list reads it (#413). */
export type AccountMonthLine = {
  id: string;
  /** Already worded ("Dec 6"). */
  day: string;
  /** The merchant's name when the line has one, else the bank's label as imported. */
  label: string;
  /** The bank's label, under `label` in the mono face, when `label` is a name of its own. */
  bankLabel?: string;
  /** Its category ("Housing › Rent"), under `label`, after the bank's label. */
  category?: string;
  /** Waiting for a look: "To review" on the warning's fill, beside the amount from a tablet up. */
  toReview?: boolean;
  amount: Money;
  /** Who it paid, by logo or initials; left out, `icon` on a grey tile (a transfer, a credit). */
  avatar?: AvatarFace;
  icon?: IconName;
  /** The planned payment's occurrence it paid (#454): a `PlannedMark` after its label. */
  planned?: PlannedMarkProps;
  /** What its expense is for (#37), by name: chips beside its words from a tablet up. */
  subjects?: ReadonlyArray<SubjectChipView>;
};

/** One fold of the lines: a month, or a year (a savings account's). */
export type AccountLineFold = {
  id: string;
  /** Already worded: "November 2026", "2026". */
  title: string;
  /** What it holds, already worded: "9 lines · +€70.52". */
  summary: string;
  /** Its lines once read, newest first; left out until it is opened. */
  rows?: ReadonlyArray<AccountMonthLine>;
  /** While its lines are read. */
  loading?: boolean;
  /** Why its lines could not be read, already worded. */
  error?: string;
  /** Reads more of its lines, or again what failed. */
  onShowMore?: () => void;
};

export type AccountMonthsProps = {
  /** Newest first: the first is open, the others folded. */
  folds: ReadonlyArray<AccountLineFold>;
  /** What the list is, for screen readers ("Lines of Current account"). */
  label: string;
  /** A fold opened by the user, by its id: the page reads its lines. */
  onOpen?: (id: string) => void;
  /** The page's own words for an account with no line. */
  emptyText: string;
  /** The first fold's title is said by the block (a card's "December, to be debited"): no head. */
  headless?: boolean;
};

/** One line: its day, who it paid, its words and its amount with its sign. */
function LineItem({ line, wide }: { line: AccountMonthLine; wide: boolean }) {
  const locale = usePageLanguage();
  const messages = useUiMessages().operations;

  return (
    <li data-slot="account-month-line" className="flex min-h-14 items-center gap-3 py-2 text-sm">
      <span
        data-slot="account-month-day"
        className={cn(
          "shrink-0 whitespace-nowrap text-muted-foreground tabular-nums",
          wide ? "w-24" : "w-14",
        )}
      >
        {line.day}
      </span>
      {line.avatar === undefined ? (
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <Icon name={line.icon ?? "operations"} size="sm" />
        </span>
      ) : (
        <Avatar name={line.avatar.name} src={line.avatar.src} color={line.avatar.color} size="sm" />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span data-slot="account-month-label" className="truncate font-medium">
            {line.label}
          </span>
          {line.planned === undefined ? null : <PlannedMark {...line.planned} />}
        </span>
        {line.bankLabel === undefined && line.category === undefined ? null : (
          <span
            data-slot="account-month-under"
            className="flex min-w-0 gap-1.5 text-xs text-muted-foreground"
          >
            {line.bankLabel === undefined ? null : (
              <span className="min-w-0 truncate font-mono">{line.bankLabel}</span>
            )}
            {line.bankLabel === undefined || line.category === undefined ? null : (
              <span aria-hidden="true">·</span>
            )}
            {line.category === undefined ? null : (
              <span className="shrink-0 truncate">{line.category}</span>
            )}
          </span>
        )}
      </span>
      {line.subjects === undefined || line.subjects.length === 0 ? null : (
        <span className="hidden max-w-40 shrink-0 sm:flex">
          <SubjectChips subjects={line.subjects} limit={2} />
        </span>
      )}
      {line.toReview === true ? (
        <span className="hidden h-5 shrink-0 items-center rounded-full bg-warning px-2 text-xs font-medium text-warning-foreground sm:inline-flex">
          {messages.toReview}
        </span>
      ) : null}
      <span className="shrink-0 text-right">
        <Amount
          value={line.amount}
          sign="always"
          tone={line.amount.minor > 0 ? "in" : "neutral"}
          size="sm"
          locale={locale}
          roll={false}
        />
      </span>
    </li>
  );
}

/**
 * An account's lines folded by month (#509; docs/prototypes/1.0/02-account.html, decisions 5 and
 * 10), newest first: a line reads as the operations list reads it, its merchant with the bank's
 * label under it (or its category), "To review" on the warning's fill, its amount with its sign,
 * money in in the green. The latest month is open; each older one is a row that says what it
 * holds ("November 2026 · 9 lines · +€70.52") and reads its lines when it first opens. A savings
 * account's folds are years.
 *
 * Motion: none of its own; a fold opens in place at once.
 */
export function AccountMonths({
  folds,
  label,
  onOpen,
  emptyText,
  headless = false,
}: AccountMonthsProps) {
  const { states, accounts } = useUiMessages();
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());

  if (folds.length === 0) {
    return (
      <p
        data-slot="account-months"
        className="flex min-h-10 items-center text-sm text-muted-foreground"
      >
        {emptyText}
      </p>
    );
  }

  const toggle = (id: string) => {
    const next = new Set(opened);

    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
      onOpen?.(id);
    }

    setOpened(next);
  };

  return (
    <section aria-label={label} data-slot="account-months" className="flex flex-col">
      {folds.map((fold, index) => {
        const open = index === 0 || opened.has(fold.id);

        return (
          <section key={fold.id} aria-label={fold.title} data-slot="account-month">
            {index === 0 ? (
              headless ? null : (
                <h3 className="flex h-8 items-center gap-2 border-b text-xs font-medium text-muted-foreground">
                  {fold.title}
                  <span className="font-normal">{fold.summary}</span>
                </h3>
              )
            ) : (
              <h3>
                <button
                  type="button"
                  aria-expanded={open}
                  className="flex min-h-11 w-full cursor-pointer items-center gap-2 border-t text-left text-sm transition-colors duration-150 hover:bg-muted"
                  onClick={() => toggle(fold.id)}
                >
                  <span className={cn("flex text-muted-foreground", open && "rotate-180")}>
                    <Icon name="expand" size="sm" />
                  </span>
                  <span className="font-medium">{fold.title}</span>
                  <span className="text-muted-foreground">{fold.summary}</span>
                </button>
              </h3>
            )}
            {open ? (
              <div className="flex flex-col gap-2 pb-2">
                {fold.rows === undefined || fold.rows.length === 0 ? null : (
                  <ul className="flex flex-col divide-y">
                    {fold.rows.map((line) => (
                      <LineItem
                        key={line.id}
                        line={line}
                        // A day of another year says it: its column widens for the fold.
                        wide={(fold.rows ?? []).some((each) => each.day.length > 6)}
                      />
                    ))}
                  </ul>
                )}
                {fold.loading === true && fold.rows === undefined ? (
                  <AccountMonthsSkeleton rows={3} />
                ) : null}
                <FormMessage message={fold.error} />
                {fold.onShowMore === undefined ? null : (
                  <div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={fold.onShowMore}
                      loading={fold.loading}
                    >
                      {fold.error === undefined ? accounts.showOlderLines : states.retry}
                    </Button>
                  </div>
                )}
              </div>
            ) : null}
          </section>
        );
      })}
    </section>
  );
}

/** `AccountMonths` on its way: as many rows as the open month shows, at the same height. */
export function AccountMonthsSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <SkeletonFrame>
      <div className="flex flex-col divide-y">
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} className="flex h-14 items-center gap-3">
            <Skeleton className="h-3.5 w-10 shrink-0" />
            <Skeleton className="size-6 shrink-0 rounded-md" />
            <Skeleton className="h-3.5 min-w-0 flex-1" />
            <Skeleton className="h-3.5 w-16 shrink-0" />
          </div>
        ))}
      </div>
    </SkeletonFrame>
  );
}
