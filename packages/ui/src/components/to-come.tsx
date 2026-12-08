import { useId, useState } from "react";
import type { ReactNode } from "react";

import { usePageLanguage } from "../hooks/use-page-language";
import { useUiMessages } from "../hooks/use-ui-messages";
import type { Money } from "../lib/money";
import { cn } from "../lib/utils";
import { Amount, AmountSkeleton } from "./amount";
import { Icon } from "./icon";
import { Skeleton, SkeletonFrame } from "./skeleton";

/** What a payment to come will be: spent, set aside, both (a loan's instalment), or received. */
export type ToComeRole = "spent" | "saved" | "both" | "income";

/** A payment still to come this month. */
export type ToComeRow = {
  id: string;
  /** Its day, in the page's words: "Dec 10". */
  day: string;
  name: string;
  role: ToComeRole;
  /** Under its name, what it will be: "€426.42 spent · €596.86 set aside", "spent · planned". */
  split: string;
  /** Positive: an expense is drawn with its minus, an income with its plus. */
  amount: Money;
};

export type ToComeProps = {
  /** By day. */
  rows: ReadonlyArray<ToComeRow>;
  /** The sums, the only "to come" figures of the review; to receive only when something is. */
  toSpend: Money;
  toSetAside: Money;
  toReceive?: Money;
  /** What was paid this month, folded under the list: its summary and its rows. */
  paid?: { summary: string; rows: ReadonlyArray<{ id: string; name: string; day: string }> };
  /** At the end: a link to the planned payments, an account's expected end of month. */
  footer?: ReactNode;
  /** Quiet lines: another currency, never converted. */
  notes?: ReadonlyArray<string>;
  /** What a month with nothing still to come says. */
  emptyText: string;
  /** The page's language (`<html lang>`) unless given. */
  locale?: string;
};

/** The key before a row's words and before a sum: the colour of what it will be. */
function RoleKey({ role }: { role: ToComeRole }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-2 shrink-0 rounded-xs",
        role === "spent" && "bg-money-spent",
        role === "saved" && "bg-money-saved",
        role === "both" && "bg-linear-to-r from-money-spent from-50% to-money-saved to-50%",
        role === "income" && "bg-money-income",
      )}
    />
  );
}

function Sum({
  role,
  label,
  amount,
  locale,
}: {
  role: ToComeRole;
  label: string;
  amount: Money;
  locale: string;
}) {
  return (
    <div data-slot="to-come-sum" data-role={role} className="flex flex-col gap-0.5">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <RoleKey role={role} />
        {label}
      </dt>
      <dd className="text-sm font-semibold">
        <Amount value={amount} locale={locale} roll={false} />
      </dd>
    </div>
  );
}

/**
 * What is still to come this month (#508, the Overview's decision 7): one list by day, planned,
 * detected and a loan's instalment together, each saying under its name what it will be (spent,
 * set aside, or both, its key in that colour); then its two sums, the only "to come" figures of the
 * review; then what was paid, folded under a line that names it; then `footer`. Every row has the
 * same height.
 *
 * Motion: none; the figures do not roll, and the paid payments open and close at once.
 */
export function ToCome({
  rows,
  toSpend,
  toSetAside,
  toReceive,
  paid,
  footer,
  notes = [],
  emptyText,
  locale,
}: ToComeProps) {
  const messages = useUiMessages().toCome;
  const pageLocale = usePageLanguage();
  const shownLocale = locale ?? pageLocale;
  const [open, setOpen] = useState(false);
  const paidId = useId();

  return (
    <div data-slot="to-come" className="flex flex-col">
      {rows.length === 0 ? (
        <p className="flex h-10 items-center text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <>
          <ul aria-label={messages.list} className="flex flex-col divide-y">
            {rows.map((row) => (
              <li
                key={row.id}
                data-slot="to-come-row"
                data-role={row.role}
                className="flex h-14 items-center gap-3 text-sm"
              >
                <span className="w-12 shrink-0 text-xs text-muted-foreground tabular-nums">
                  {row.day}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{row.name}</span>
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                    <RoleKey role={row.role} />
                    <span className="truncate">{row.split}</span>
                  </span>
                </span>
                <span className="shrink-0">
                  <Amount
                    value={
                      row.role === "income"
                        ? row.amount
                        : { ...row.amount, minor: -row.amount.minor }
                    }
                    sign={row.role === "income" ? "always" : "auto"}
                    tone={row.role === "income" ? "in" : "neutral"}
                    locale={shownLocale}
                    roll={false}
                  />
                </span>
              </li>
            ))}
          </ul>
          <dl className="mt-1 grid grid-cols-2 gap-3 border-t pt-3">
            <Sum role="spent" label={messages.toSpend} amount={toSpend} locale={shownLocale} />
            <Sum
              role="saved"
              label={messages.toSetAside}
              amount={toSetAside}
              locale={shownLocale}
            />
            {toReceive === undefined || toReceive.minor === 0 ? null : (
              <Sum
                role="income"
                label={messages.toReceive}
                amount={toReceive}
                locale={shownLocale}
              />
            )}
          </dl>
        </>
      )}
      {paid === undefined || paid.rows.length === 0 ? null : (
        <div className="mt-3 border-t pt-1">
          <button
            type="button"
            data-slot="to-come-paid"
            aria-expanded={open}
            aria-controls={paidId}
            className="flex h-10 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm font-medium transition-colors duration-150 hover:bg-muted"
            onClick={() => setOpen(!open)}
          >
            <span className={cn("flex text-muted-foreground", open && "rotate-180")}>
              <Icon name="expand" size="sm" />
            </span>
            {messages.paid}
            <span className="ml-auto min-w-0 truncate text-xs font-normal text-muted-foreground">
              {paid.summary}
            </span>
          </button>
          <ul id={paidId} hidden={!open} className="flex flex-col divide-y">
            {paid.rows.map((row) => (
              <li key={row.id} className="flex h-10 items-center gap-3 text-sm">
                <span className="w-12 shrink-0 text-xs text-muted-foreground tabular-nums">
                  {row.day}
                </span>
                <span className="truncate">{row.name}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {notes.map((note) => (
        <p key={note} className="mt-2 text-xs text-muted-foreground">
          {note}
        </p>
      ))}
      {footer === undefined ? null : (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
          {footer}
        </div>
      )}
    </div>
  );
}

/** `ToCome` on its way: three rows and the two sums, the same heights. */
export function ToComeSkeleton() {
  return (
    <SkeletonFrame>
      <ul className="flex flex-col divide-y">
        {[0, 1, 2].map((index) => (
          <li key={index} className="flex h-14 items-center gap-3">
            <Skeleton className="h-3 w-10" />
            <span className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-24" />
            </span>
            <AmountSkeleton size="sm" />
          </li>
        ))}
      </ul>
      <div className="mt-1 grid grid-cols-2 gap-3 border-t pt-3">
        <Skeleton className="h-9 w-24" />
        <Skeleton className="h-9 w-24" />
      </div>
    </SkeletonFrame>
  );
}
