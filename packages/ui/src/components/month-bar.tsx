import { motion } from "motion/react";
import { useId } from "react";
import type { ReactNode } from "react";

import { useAnimatedPercent } from "../hooks/use-animated-percent";
import { usePageLanguage } from "../hooks/use-page-language";
import { useUiMessages } from "../hooks/use-ui-messages";
import { formatMoney, monthBarLayout } from "../lib/money";
import type { Money, MoneyRole, MonthBarLayout } from "../lib/money";
import { transition } from "../lib/motion";
import { cn } from "../lib/utils";
import { Amount, AmountSkeleton } from "./amount";
import { Lines } from "./charts/patterns/lines";
import { Icon } from "./icon";
import { Skeleton, SkeletonFrame } from "./skeleton";

export type { MoneyRole } from "../lib/money";

/** A figure of the pace line: "Spent by the 7th: €1,012.34". */
export type MonthPace = {
  id: string;
  label: string;
  amount: Money;
  /** Quiet words after the amount: "(the last 12 months)". */
  note?: string;
};

export type MonthBarProps = {
  /** All that came in this month: the whole bar. */
  received: Money;
  spent: Money;
  /** Set aside: moved to savings or investments, a loan's capital repaid. */
  saved: Money;
  /** What remains: received − spent − set aside; negative when more went out than came in. */
  left: Money;
  /** Under received, where it came from: "Salary · Acme Consulting". */
  note?: string;
  /** Under set aside: what is still planned to be set aside, "€1,196.86 planned". */
  savedNote?: string;
  /**
   * The fifth figure, apart from the four: what is left once what is planned is paid, with its
   * words under it ("left once €470.91 is spent and €1,196.86 set aside"). Left out in a month
   * over.
   */
  afterPlanned?: { amount: Money; note: string };
  /**
   * What is still planned before the month's end (to spend and to set aside): the end of the part
   * left, hatched in its grey, with `plannedLabel` as its key.
   */
  planned?: Money;
  /** The planned part's key: "left, but planned before Dec 31". */
  plannedLabel?: string;
  /**
   * The lines that may be refunds, not answered yet (#208): no income, left out of `received`, said
   * apart under it, how much and how many. Nothing is said with none.
   */
  maybeRefunds?: { count: number; amount: Money };
  /**
   * Under the bar, after a rule: the month's pace in words, never a percentage nor a colour
   * ("Spent by the 7th: €1,012.34", "Usually by the 7th: €1,140.00 (the last 12 months)").
   */
  pace?: ReadonlyArray<MonthPace>;
  /** A line apart, after a lock: restricted money, in neither received nor left (#508). */
  restricted?: ReactNode;
  /**
   * Quiet lines at the end, one each: the month in each other currency, never converted ("In USD:
   * received $0, spent $25…"), a change in value.
   */
  notes?: ReadonlyArray<string>;
  /** The page's language (`<html lang>`) unless given. */
  locale?: string;
};

/** One part of the bar: its start and width move to the new month's (SVG geometry, no reflow). */
function BarPart({ part }: { part: MonthBarLayout["parts"][number] }) {
  const width = useAnimatedPercent(part.width);

  return (
    // `x` alone would be a transform for Motion: `attrX` is the attribute.
    <motion.rect
      data-role={part.role}
      y="0"
      width={width}
      height="100%"
      initial={false}
      animate={{ attrX: `${String(part.x)}%` }}
      transition={transition.base}
      className={cn(
        "stroke-card stroke-2",
        part.role === "spent" && "fill-money-spent",
        part.role === "saved" && "fill-money-saved",
        part.role === "left" && "fill-money-left",
      )}
    />
  );
}

/** The planned end of the part left: the block's surface, hatched in left's grey, outlined. */
function Planned({ hatch, x, width }: { hatch: string; x: number; width: number }) {
  const animatedWidth = useAnimatedPercent(width);

  return (
    <>
      <motion.rect
        y="0"
        width={animatedWidth}
        height="100%"
        initial={false}
        animate={{ attrX: `${String(x)}%` }}
        transition={transition.base}
        className="fill-card stroke-card stroke-2"
      />
      <motion.rect
        data-slot="month-bar-planned"
        y="0"
        width={animatedWidth}
        height="100%"
        fill={`url(#${hatch})`}
        initial={false}
        animate={{ attrX: `${String(x)}%` }}
        transition={transition.base}
        className="stroke-money-left"
      />
    </>
  );
}

function Bar({ layout, label }: { layout: MonthBarLayout; label: string }) {
  // An SVG id without React's punctuation, unique to this bar.
  const hatch = `month-bar-hatch-${useId().replaceAll(/[^a-zA-Z0-9]/g, "")}`;

  return (
    <div role="img" aria-label={label} className="h-4 overflow-hidden rounded-sm bg-muted">
      <svg className="block size-full" aria-hidden="true" data-slot="month-bar-drawing">
        <Lines
          id={hatch}
          width={5}
          height={5}
          strokeWidth={1.5}
          orientation={["diagonal"]}
          className="stroke-money-left"
        />
        {layout.parts.map((part) => (
          <BarPart key={part.role} part={part} />
        ))}
        {layout.planned === null ? null : (
          <Planned hatch={hatch} x={layout.planned.x} width={layout.planned.width} />
        )}
        {layout.receivedMark === null ? null : (
          <motion.rect
            data-slot="month-bar-received-mark"
            y="0"
            width="3"
            height="100%"
            initial={false}
            animate={{ attrX: `${String(layout.receivedMark)}%` }}
            transition={transition.base}
            className="fill-foreground"
          />
        )}
      </svg>
    </div>
  );
}

/** A figure's key: a small square in its role's colour, or the bar's track for received. */
function Key({ role }: { role: MoneyRole | "received" | "planned" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-2.5 shrink-0 rounded-xs",
        role === "received" && "bg-muted ring-1 ring-input ring-inset",
        role === "spent" && "bg-money-spent",
        role === "saved" && "bg-money-saved",
        role === "left" && "bg-money-left",
        role === "planned" && "bg-hatched-planned ring-1 ring-money-left ring-inset",
      )}
    />
  );
}

function Figure({
  role,
  label,
  amount,
  note,
  apart = false,
  locale,
}: {
  role?: MoneyRole | "received";
  label: string;
  amount: Money;
  note?: string;
  /** The fifth figure: after a rule, never a key. */
  apart?: boolean;
  locale: string | undefined;
}) {
  return (
    <div
      data-slot="month-figure"
      data-role={role ?? "after-planned"}
      className={cn(
        "flex min-w-0 flex-col gap-0.5",
        apart && "max-md:col-span-2 max-md:border-t max-md:pt-3 md:border-l md:pl-6",
      )}
    >
      <dt className="flex h-4 items-center gap-1.5 text-xs text-muted-foreground">
        {role === undefined ? null : <Key role={role} />}
        {label}
      </dt>
      <dd className="flex flex-col gap-0.5">
        <span className="flex h-7 items-center text-lg font-semibold">
          <Amount value={amount} locale={locale} />
        </span>
        {note === undefined ? null : (
          <span className="text-xs text-muted-foreground tabular-nums">{note}</span>
        )}
      </dd>
    </div>
  );
}

/**
 * The month (#508, the Overview's decision 2): its four figures, received, spent, set aside and
 * left, and a fifth apart, what is left once what is planned is paid; then one bar, the money
 * received cut into spent, set aside and left, the part of left already planned hatched in its
 * grey, its key under it with what the bar is "of"; then the pace in words and the restricted
 * money apart. Left below zero is a figure with its minus, never red: a salary may still come.
 * When more went out than came in, the bar stretches to what went out and a dark mark shows where
 * the money received ended. Set aside below zero (taken back from savings) draws no part, its
 * figure says "taken from savings". On a phone the figures are two a row, the fifth on a row of
 * its own.
 *
 * Motion: when the month changes, the parts grow or shrink to their new widths in 200 ms
 * (ease-out) and the amounts roll; cut under reduced motion. Nothing else moves.
 */
export function MonthBar({
  received,
  spent,
  saved,
  left,
  note,
  savedNote,
  afterPlanned,
  planned,
  plannedLabel,
  maybeRefunds,
  pace,
  restricted,
  notes,
  locale,
}: MonthBarProps) {
  const messages = useUiMessages().money;
  const pageLocale = usePageLanguage();
  const writtenIn = locale ?? pageLocale;
  const layout = monthBarLayout({ received, spent, saved, left, planned });
  const written = (value: Money) => formatMoney(value, { locale: writtenIn });
  const takenBack = saved.minor < 0;

  const label = messages.barLabel({
    received: written(received),
    spent: written(spent),
    saved: written(saved),
    left: written(left),
    planned: layout.planned === null || planned === undefined ? null : written(planned),
  });

  return (
    <div data-slot="month-bar" className="flex flex-col gap-5">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-5">
        <Figure
          role="received"
          label={messages.figures.received}
          amount={received}
          note={note}
          locale={locale}
        />
        <Figure role="spent" label={messages.figures.spent} amount={spent} locale={locale} />
        <Figure
          role="saved"
          label={takenBack ? messages.takenFromSavings : messages.figures.saved}
          amount={takenBack ? { ...saved, minor: -saved.minor } : saved}
          note={savedNote}
          locale={locale}
        />
        <Figure role="left" label={messages.figures.left} amount={left} locale={locale} />
        {afterPlanned === undefined ? null : (
          <Figure
            label={messages.afterPlanned}
            amount={afterPlanned.amount}
            note={afterPlanned.note}
            apart
            locale={locale}
          />
        )}
      </dl>
      {maybeRefunds === undefined || maybeRefunds.count === 0 ? null : (
        <p data-slot="month-bar-maybe-refunds" className="-mt-3 text-xs text-muted-foreground">
          {messages.maybeRefunds(
            maybeRefunds.count,
            maybeRefunds.count.toLocaleString(writtenIn),
            formatMoney(maybeRefunds.amount, { locale: writtenIn }),
          )}
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <Bar layout={layout} label={label} />
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span role="group" aria-label={messages.parts} className="flex flex-wrap gap-x-4 gap-y-1">
            {(["spent", "saved", "left"] as const).flatMap((role) =>
              role === "saved" && saved.minor <= 0 ? (
                []
              ) : (
                <span key={role} className="flex items-center gap-1.5">
                  <Key role={role} />
                  {messages.roles[role]}
                </span>
              ),
            )}
            {layout.planned === null || plannedLabel === undefined ? null : (
              <span className="flex items-center gap-1.5">
                <Key role="planned" />
                {plannedLabel}
              </span>
            )}
          </span>
          <span>{messages.ofReceived(written(received))}</span>
        </div>
      </div>
      {pace === undefined || pace.length === 0 ? null : (
        <p
          data-slot="month-pace"
          className="flex flex-wrap gap-x-6 gap-y-2 border-t pt-4 text-sm text-muted-foreground"
        >
          {pace.map((each) => (
            <span key={each.id} data-pace={each.id}>
              {each.label}{" "}
              <span className="font-medium text-foreground">
                <Amount value={each.amount} locale={locale} />
              </span>
              {each.note === undefined ? null : <> {each.note}</>}
            </span>
          ))}
        </p>
      )}
      {restricted === undefined ? null : (
        <p
          data-slot="month-restricted"
          className="-mt-2 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground"
        >
          <Icon name="restricted" size="sm" />
          <span>{restricted}</span>
        </p>
      )}
      {notes === undefined || notes.length === 0 ? null : (
        <ul data-slot="month-bar-notes" className="-mt-2 flex flex-col">
          {notes.map((line) => (
            <li key={line} className="text-xs text-muted-foreground tabular-nums">
              {line}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A figure on its way. `children`, its words under the amount: pieces that wrap as they do. */
function FigureSkeleton({ apart = false, children }: { apart?: boolean; children?: ReactNode }) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-0.5",
        apart && "max-md:col-span-2 max-md:border-t max-md:pt-3 md:border-l md:pl-6",
      )}
    >
      <span className="flex h-4 items-center">
        <Skeleton className="h-3 w-16" />
      </span>
      <span className="flex h-7 items-center">
        <AmountSkeleton />
      </span>
      {children === undefined ? null : <span className="flex flex-wrap gap-x-1">{children}</span>}
    </div>
  );
}

/** A piece of small words on its way: a 16 px line around its bar. */
function WordsSkeleton({ children }: { children: ReactNode }) {
  return <span className="flex h-4 items-center">{children}</span>;
}

/**
 * `MonthBar` on its way, shaped like a month under way, the one the review opens on: the five
 * figures and the words under them, the bar and its key, the pace. Its pieces are about as wide as
 * the words they stand for, so that they wrap where those do and the heights hold on a phone too.
 * Money apart is not held: not every month has some.
 */
export function MonthBarSkeleton() {
  return (
    <SkeletonFrame>
      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-5">
          <FigureSkeleton>
            <WordsSkeleton>
              <Skeleton className="h-3 w-20" />
            </WordsSkeleton>
            <WordsSkeleton>
              <Skeleton className="h-3 w-14" />
            </WordsSkeleton>
          </FigureSkeleton>
          <FigureSkeleton />
          <FigureSkeleton>
            <WordsSkeleton>
              <Skeleton className="h-3 w-24" />
            </WordsSkeleton>
          </FigureSkeleton>
          <FigureSkeleton />
          <FigureSkeleton apart>
            <WordsSkeleton>
              <Skeleton className="h-3 w-40" />
            </WordsSkeleton>
            <WordsSkeleton>
              <Skeleton className="h-3 w-28" />
            </WordsSkeleton>
          </FigureSkeleton>
        </div>
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-4" />
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
            <span className="flex flex-wrap gap-x-4 gap-y-1">
              <WordsSkeleton>
                <Skeleton className="h-3 w-12" />
              </WordsSkeleton>
              <WordsSkeleton>
                <Skeleton className="h-3 w-9" />
              </WordsSkeleton>
              <WordsSkeleton>
                <Skeleton className="h-3 w-48" />
              </WordsSkeleton>
            </span>
            <WordsSkeleton>
              <Skeleton className="h-3 w-30" />
            </WordsSkeleton>
          </div>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2 border-t pt-4">
          <span className="flex h-6 items-center">
            <Skeleton className="h-4 w-48" />
          </span>
          <span className="flex flex-wrap gap-x-1">
            <span className="flex h-6 items-center">
              <Skeleton className="h-4 w-52" />
            </span>
            <span className="flex h-5 items-center">
              <Skeleton className="h-3 w-32" />
            </span>
          </span>
        </div>
      </div>
    </SkeletonFrame>
  );
}
