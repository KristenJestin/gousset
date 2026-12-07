import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useState } from "react";
import type { AnchorHTMLAttributes, ReactNode, Ref } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { tooltipClasses } from "../lib/overlay-classes";
import { Avatar } from "./avatar";
import type { AvatarFace } from "./avatar";
import { Chip } from "./chip";
import { Icon } from "./icon";
import { StatusChip } from "./status-chip";
import type { StatusTone } from "./status-chip";

/** The state of an occurrence as a row or a page says it, already worded, and its tone. */
export type PlannedState = { label: string; tone: StatusTone };

/**
 * The planned payments (#282; docs/wireframes, screen 12), one row each, the name first (#485).
 * While the list is at least 672 px wide (the app from 1024 px on), a table's columns under a header
 * row; narrower, each row is its name, then its next day and its amount.
 */
export function PlannedList({ label, children }: { label: string; children: ReactNode }) {
  const messages = useUiMessages().planned;

  return (
    <div className="@container flex flex-col">
      <div
        aria-hidden
        className="flex gap-3 border-b pb-2 text-xs text-muted-foreground @max-2xl:hidden"
      >
        <span className="min-w-0 flex-1">{messages.columnName}</span>
        <span className="w-24 shrink-0">{messages.columnNext}</span>
        <span className="min-w-36 shrink-0 text-end">{messages.columnAmount}</span>
        <span className="w-28 shrink-0">{messages.columnLatest}</span>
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
  /** Its account, under the name; left out when the list shows one account alone (#485). */
  account?: string;
  /** Its rhythm in words ("monthly, on the 10th · until 10 Jun. 2045"). */
  rhythm: string;
  /** Its next occurrence's day, worded; none when nothing is to come. */
  next?: string;
  /** Its amount, worded: "about" and its tolerance when approximate, a + for an income. */
  amount: string;
  /** An approximate amount as it is shown, on one line ("≈ €640.00 ±5%"); `amount` is then said. */
  shortAmount?: string;
  /**
   * The state of the latest occurrence due, shown as its chip alone; what it says besides ("10 Mar.
   * · €612.40") is in the chip's tooltip and said to screen readers.
   */
  latest?: PlannedState & { detail?: string };
};

/**
 * One planned payment of a `PlannedList`, the whole row a link to its page. Its name is never cut
 * (it wraps), an income's chip beside it; under it, in small text, its account and its rhythm; then
 * its next day, its amount on one line and the latest state's chip, whose detail a tooltip shows on
 * hover and when the row has the keyboard's focus. A narrow list keeps the name, the next day and
 * the amount: the rest is on the payment's page.
 *
 * Motion: none of its own. The row's background shows on hover in 150 ms, and the tooltip fades in
 * 150 ms as every tooltip does; both cut under reduced motion.
 */
export function PlannedListItem({
  name,
  avatar,
  income = false,
  account,
  rhythm,
  next,
  amount,
  shortAmount,
  latest,
  onFocus,
  onBlur,
  ...props
}: PlannedListItemProps) {
  const messages = useUiMessages().planned;
  const [telling, setTelling] = useState(false);
  const detail = latest?.detail;

  // The chip's tint is translucent: on the hovered row's muted background, a late one falls under
  // 4.5:1. The card stays behind it.
  const chip =
    latest === undefined ? null : (
      <span className="flex min-w-0 rounded-full bg-card">
        <StatusChip tone={latest.tone}>{latest.label}</StatusChip>
      </span>
    );

  return (
    <li>
      <Tooltip type="description" open={telling} onOpenChange={setTelling}>
        <a
          {...props}
          // The row is the one tab stop: its focus from the keyboard shows the chip's tooltip.
          onFocus={(event) => {
            onFocus?.(event);
            setTelling(event.currentTarget.matches(":focus-visible"));
          }}
          onBlur={(event) => {
            onBlur?.(event);
            setTelling(false);
          }}
          data-slot="planned-row"
          className="-mx-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-3 text-sm transition-colors duration-150 ease-out hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring @2xl:flex-nowrap"
        >
          <span className="flex min-w-0 flex-col gap-0.5 @max-2xl:w-full @2xl:flex-1">
            <span data-slot="planned-title" className="flex min-w-0 items-center gap-2">
              <span data-slot="planned-avatar" className="flex size-6 shrink-0">
                {avatar === undefined ? null : (
                  <Avatar name={avatar.name} src={avatar.src} color={avatar.color} size="sm" />
                )}
              </span>
              <span data-slot="planned-name" className="min-w-0 font-medium break-words">
                {name}
              </span>
              {income ? (
                // Never cut (#483).
                <span className="flex shrink-0">
                  <Chip>{messages.income}</Chip>
                </span>
              ) : null}
            </span>
            <span
              data-slot="planned-facts"
              className="pl-8 text-xs break-words text-muted-foreground @max-2xl:hidden"
            >
              {account === undefined ? rhythm : `${account} · ${rhythm}`}
            </span>
          </span>
          <span
            data-slot="planned-next"
            className="shrink-0 tabular-nums @max-2xl:text-muted-foreground @2xl:w-24"
          >
            {next === undefined ? null : (
              <>
                <span className="@2xl:hidden">{`${messages.nextOn} `}</span>
                {next}
              </>
            )}
          </span>
          <span
            data-slot="planned-amount"
            className="relative ms-auto min-w-36 shrink-0 text-end whitespace-nowrap tabular-nums @2xl:ms-0"
          >
            {shortAmount === undefined ? (
              amount
            ) : (
              <>
                <span aria-hidden="true">{shortAmount}</span>
                <span className="sr-only">{amount}</span>
              </>
            )}
          </span>
          <span data-slot="planned-latest" className="relative flex w-28 shrink-0 @max-2xl:hidden">
            {detail === undefined ? (
              chip
            ) : (
              <>
                <TooltipTrigger render={<span className="flex min-w-0" />}>{chip}</TooltipTrigger>
                <span className="sr-only">{detail}</span>
              </>
            )}
          </span>
          <span className="flex w-4 shrink-0 text-muted-foreground @max-2xl:hidden">
            <Icon name="next" size="sm" />
          </span>
        </a>
        {/* Outside the link, so that the detail is said once. */}
        {detail === undefined ? null : (
          <TooltipContent className={tooltipClasses}>{detail}</TooltipContent>
        )}
      </Tooltip>
    </li>
  );
}
