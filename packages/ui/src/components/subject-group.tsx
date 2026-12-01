import { domAnimation, LazyMotion, m } from "motion/react";
import type { AnchorHTMLAttributes, ReactNode, Ref } from "react";

import { useAnimatedPercent } from "../hooks/use-animated-percent";
import type { Money } from "../lib/money";
import { cn } from "../lib/utils";
import { Amount } from "./amount";
import { Icon } from "./icon";
import { Skeleton, SkeletonFrame } from "./skeleton";

// A group's subjects (#300), at the head of its page: each subject within it, what it cost in the
// period beside a bar, leading to its own page.

export type SubjectGroupProps = {
  /** What the list is, for screen readers: the block's title ("In this group"). */
  label: string;
  /**
   * A last grey line under the rows, already worded: why their sum is not the group's ("An expense
   * on several of them counts once in Vehicles."). Left out when it is.
   */
  footnote?: string;
  /** `SubjectGroupItem`s, then the group's own `SubjectGroupOwn` when it has expenses of its own. */
  children: ReactNode;
};

/**
 * The subjects of a group (#300), at the head of its page before its cost by category: one row per
 * subject within it, its name and what it is (archived, nothing this year and when its last expense
 * was) over a bar of its share, its cost in the period at the end; each row a link to its page. The
 * expenses on the group alone come last, as a row that leads nowhere.
 *
 * Motion: when the period changes, each bar moves to its new width and each amount rolls to its new
 * value in 200 ms, ease-out (`useAnimatedPercent`, `Amount`), as "By category" does; a row's
 * background shows on hover in 150 ms. Cut under reduced motion.
 */
export function SubjectGroup({ label, footnote, children }: SubjectGroupProps) {
  return (
    <div data-slot="subject-group" className="flex flex-col gap-1">
      <LazyMotion features={domAnimation}>
        <ul aria-label={label} className="flex flex-col gap-0.5">
          {children}
        </ul>
      </LazyMotion>
      {footnote === undefined ? null : (
        <p data-slot="subject-group-footnote" className="px-2 pt-1 text-xs text-muted-foreground">
          {footnote}
        </p>
      )}
    </div>
  );
}

type RowProps = {
  name: string;
  /** Under the name, already worded: "archived", "nothing in 2026 · last expense Jun 2022". */
  detail?: string;
  /** What it cost in the period, in the user's currency. */
  amount: Money;
  /** Its bar's width, a percentage of the largest row's (`breakdownBars`). */
  share: number;
  /** The page's language (`<html lang>`) unless given. */
  locale?: string;
};

function GroupBar({ share }: { share: number }) {
  const width = useAnimatedPercent(share);

  return (
    <svg
      className="h-3 min-w-8 flex-1 overflow-visible"
      aria-hidden="true"
      data-slot="subject-group-bar"
    >
      <rect width="100%" y="2" height="8" rx="4" className="fill-muted" />
      <m.rect
        data-slot="subject-group-fill"
        y="2"
        height="8"
        rx="4"
        width={width}
        className="fill-money-spent"
      />
    </svg>
  );
}

function RowContent({ name, detail, amount, share, locale }: RowProps) {
  return (
    <>
      <span className="flex w-32 shrink-0 flex-col sm:w-44">
        <span className="truncate text-foreground">{name}</span>
        {detail === undefined ? null : (
          <span className="text-xs text-muted-foreground">{detail}</span>
        )}
      </span>
      <GroupBar share={share} />
      <span className="flex w-20 shrink-0 justify-end">
        <Amount value={amount} whole size="sm" locale={locale} />
      </span>
    </>
  );
}

const ROW =
  "flex min-h-10 items-center gap-3 rounded-md px-2 py-1.5 text-sm transition-colors duration-150 ease-out motion-reduce:transition-none";

export type SubjectGroupItemProps = Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "className" | "children"
> &
  RowProps & { ref?: Ref<HTMLAnchorElement> };

/**
 * One subject of a `SubjectGroup`: a link to its page (the app's router link, `createLink`), its
 * name and what it is, its bar and its cost, a chevron at the end.
 */
export function SubjectGroupItem({
  name,
  detail,
  amount,
  share,
  locale,
  ...props
}: SubjectGroupItemProps) {
  return (
    <li>
      <a
        {...props}
        data-slot="subject-group-row"
        className={cn(
          ROW,
          "hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        )}
      >
        <RowContent name={name} detail={detail} amount={amount} share={share} locale={locale} />
        <span className="flex shrink-0 text-muted-foreground">
          <Icon name="next" size="sm" />
        </span>
      </a>
    </li>
  );
}

/**
 * The expenses on the group alone, last in its `SubjectGroup` ("Vehicles itself"): the same row,
 * leading nowhere. Left out when the group has none in the period.
 */
export function SubjectGroupOwn(props: RowProps) {
  return (
    <li>
      <div data-slot="subject-group-own" className={ROW}>
        <RowContent {...props} />
        <span aria-hidden="true" className="size-3.5 shrink-0" />
      </div>
    </li>
  );
}

/** A `SubjectGroup` on its way: `rows` rows of the same height. */
export function SubjectGroupSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <SkeletonFrame>
      <div className="flex flex-col gap-0.5">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="flex min-h-10 items-center gap-3 px-2 py-1.5">
            <Skeleton className="h-4 w-32 sm:w-44" />
            <Skeleton className="h-2 flex-1" />
            <Skeleton className="h-4 w-16" />
          </div>
        ))}
      </div>
    </SkeletonFrame>
  );
}
