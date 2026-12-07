import type { AnchorHTMLAttributes, ReactNode, Ref } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { Avatar } from "./avatar";
import type { AvatarFace } from "./avatar";
import { Chip } from "./chip";
import { Icon } from "./icon";
import { StatusChip } from "./status-chip";
import type { StatusTone } from "./status-chip";

/** The state of an occurrence as a row or a page says it, already worded, and its tone. */
export type PlannedState = { label: string; tone: StatusTone };

/**
 * The planned payments (#282; docs/wireframes, screen 12), one row each: a table's columns from
 * 768 px on, under a header row; on a phone each row stacks its name, its amount and its facts.
 */
export function PlannedList({ label, children }: { label: string; children: ReactNode }) {
  const messages = useUiMessages().planned;

  return (
    <div className="flex flex-col">
      <div
        aria-hidden
        className="flex gap-3 border-b pb-2 text-xs text-muted-foreground max-md:hidden"
      >
        <span className="min-w-36 flex-1">{messages.columnName}</span>
        <span className="w-36 min-w-0">{messages.columnAccount}</span>
        <span className="w-52 min-w-0">{messages.columnRhythm}</span>
        <span className="w-24 shrink-0">{messages.columnNext}</span>
        <span className="w-36 shrink-0 text-end">{messages.columnAmount}</span>
        <span className="w-56 min-w-0">{messages.columnLatest}</span>
        <span className="w-4 shrink-0" />
      </div>
      <ul aria-label={label} className="flex flex-col divide-y" data-slot="planned-list">
        {children}
      </ul>
    </div>
  );
}

export type PlannedListItemProps = Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "className" | "children" | "title"
> & {
  ref?: Ref<HTMLAnchorElement>;
  name: string;
  /**
   * Who pays or is paid (#484), by logo or initials (24 px) before the name; with none (matched by
   * a label), the room stays empty, so that every name starts at the same place.
   */
  avatar?: AvatarFace;
  /** An income says so beside its name; an expense says nothing. */
  income?: boolean;
  account: string;
  /** Its rhythm in words ("monthly, on the 10th · until 10 Jun. 2045"). */
  rhythm: string;
  /** Its next occurrence's day, worded; none when nothing is to come. */
  next?: string;
  /** Its amount, worded: "about" and its tolerance when approximate, a + for an income. */
  amount: string;
  /** The state of the latest occurrence due, with what it says ("paid 10 Mar. · €612.40"). */
  latest?: PlannedState & { detail?: string };
};

/**
 * One planned payment of a `PlannedList`, the whole row a link to its page: its columns side by side
 * from 768 px on; on a phone its name and amount, then its account and rhythm, then its next day and
 * the latest state. Its background shows on hover in 150 ms, cut under reduced motion.
 */
export function PlannedListItem({
  name,
  avatar,
  income = false,
  account,
  rhythm,
  next,
  amount,
  latest,
  ...props
}: PlannedListItemProps) {
  const messages = useUiMessages().planned;

  const chip =
    latest === undefined ? null : <StatusChip tone={latest.tone}>{latest.label}</StatusChip>;

  const title = (
    <span data-slot="planned-title" className="flex min-w-0 items-center gap-2">
      <span data-slot="planned-avatar" className="flex size-6 shrink-0">
        {avatar === undefined ? null : (
          <Avatar name={avatar.name} src={avatar.src} color={avatar.color} size="sm" />
        )}
      </span>
      <span className="truncate font-medium text-foreground">{name}</span>
      {income ? (
        // Never cut: only the name gives way (#483).
        <span className="flex shrink-0">
          <Chip>{messages.income}</Chip>
        </span>
      ) : null}
    </span>
  );

  return (
    <li>
      <a
        {...props}
        data-slot="planned-row"
        className="-mx-2 flex flex-col gap-1 rounded-md px-2 py-3 text-sm transition-colors duration-150 ease-out hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:flex-row md:items-center md:gap-3"
      >
        <span className="flex min-w-0 items-center justify-between gap-3 md:hidden">
          {title}
          <span className="shrink-0 tabular-nums text-foreground">{amount}</span>
        </span>
        <span className="truncate text-muted-foreground md:hidden">
          {[account, rhythm].join(" · ")}
        </span>
        <span className="flex items-center justify-between gap-3 md:hidden">
          <span className="text-muted-foreground tabular-nums">
            {next === undefined ? null : `${messages.nextOn} ${next}`}
          </span>
          {chip}
        </span>
        {/* The name keeps room for itself and its chip: the account, the rhythm and the latest
            state give way, here as in the header. */}
        <span className="min-w-36 flex-1 max-md:hidden">{title}</span>
        <span className="w-36 min-w-0 truncate text-muted-foreground max-md:hidden">{account}</span>
        <span className="w-52 min-w-0 truncate text-muted-foreground max-md:hidden">{rhythm}</span>
        <span className="w-24 shrink-0 tabular-nums text-foreground max-md:hidden">{next}</span>
        <span className="w-36 shrink-0 text-end tabular-nums text-foreground max-md:hidden">
          {amount}
        </span>
        <span className="flex w-56 min-w-0 items-center gap-2 max-md:hidden">
          {chip}
          {latest?.detail === undefined ? null : (
            <span className="truncate text-xs text-muted-foreground">{latest.detail}</span>
          )}
        </span>
        <span className="flex w-4 shrink-0 text-muted-foreground max-md:hidden">
          <Icon name="next" size="sm" />
        </span>
      </a>
    </li>
  );
}
