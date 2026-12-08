import type { ReactNode } from "react";

import { usePageLanguage } from "../hooks/use-page-language";
import type { Money } from "../lib/money";
import { cn } from "../lib/utils";
import { Amount } from "./amount";
import { RestrictedAmount } from "./restricted-amount";
import { Skeleton, SkeletonFrame } from "./skeleton";

/** A figure of the block: an amount, or words ("Jan 10, 2044", "€965.00 by Feb 28, 2027"). */
export type HeadlineValue = Money | { readonly text: string };

/** One small figure under the headline: its label, its value, and why, in a line under it. */
export type AccountFigure = {
  /** Its label, already worded: "In, December so far". */
  label: string;
  value: HeadlineValue;
  /** An amount that is money in or out: its sign written, money in in the green. */
  signed?: boolean;
  /** Under the value, already worded: "Salary, Dec 2", "3 lines". */
  why?: string;
};

export type AccountHeadlineProps = {
  /** The headline's label, the kind's own: "Balance today", "Capital owed", "Usable, for meals". */
  label: string;
  value: HeadlineValue;
  /** One sentence under it, already worded: "of €180,000.00 borrowed · €19,431.38 repaid". */
  why?: string;
  /** A benefit account's: restricted money, its amount hatched (docs/design.md). */
  restricted?: boolean;
  /** The small figures under it, three on a row from a tablet up, one under another on a phone. */
  figures?: ReadonlyArray<AccountFigure>;
  /** What follows in the block (a bar, an envelope, a chart, a question), each an `AccountPart`. */
  children?: ReactNode;
};

/** A figure's value: an amount, signed when asked, or its words. */
function Value({
  value,
  size,
  signed,
}: {
  value: HeadlineValue;
  size: "md" | "lg";
  signed?: boolean;
}) {
  const locale = usePageLanguage();

  if ("text" in value) {
    return (
      <span
        className={cn(
          "font-semibold tabular-nums",
          size === "lg" ? "text-3xl tracking-tight" : "text-lg",
        )}
      >
        {value.text}
      </span>
    );
  }

  return (
    <Amount
      value={value}
      size={size}
      locale={locale}
      sign={signed === true ? "always" : "auto"}
      tone={signed === true && value.minor > 0 ? "in" : "neutral"}
    />
  );
}

/**
 * The first block of an account's page (#509; docs/prototypes/1.0/02-account.html, decision 1): the
 * kind's own headline first, large ("Balance today", "To be debited", "Capital owed", "Usable",
 * "Value", "Closed on"), one sentence under it, then up to three small figures, each with why under
 * it; a figure that is money in or out has its sign, money in in the green (decision 2). What
 * follows (a repaid bar, a tax envelope, a chart, a closed account's question) comes as
 * `AccountPart`s, each under a rule. A benefit account's headline is restricted money, its amount
 * hatched.
 *
 * Motion: when a figure changes, its digits roll to the new value (200 ms, `Amount`); cut under
 * reduced motion. Nothing else moves.
 */
export function AccountHeadline({
  label,
  value,
  why,
  restricted = false,
  figures = [],
  children,
}: AccountHeadlineProps) {
  const locale = usePageLanguage();

  return (
    <div data-slot="account-headline" className="flex flex-col gap-4 md:gap-5">
      <dl className="flex flex-col gap-1">
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd data-slot="account-headline-value" className="flex">
          {restricted && !("text" in value) ? (
            <RestrictedAmount value={value} size="lg" whole={false} locale={locale} roll />
          ) : (
            <Value value={value} size="lg" />
          )}
        </dd>
        {why === undefined ? null : (
          <dd data-slot="account-headline-why" className="text-sm text-soft-foreground">
            {why}
          </dd>
        )}
      </dl>
      {figures.length === 0 ? null : (
        <dl data-slot="account-figures" className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {figures.map((figure) => (
            <div key={figure.label} data-slot="account-figure" className="flex flex-col gap-0.5">
              <dt className="text-xs text-muted-foreground">{figure.label}</dt>
              <dd className="flex">
                <Value value={figure.value} size="md" signed={figure.signed} />
              </dd>
              {figure.why === undefined ? null : (
                <dd className="text-xs text-muted-foreground">{figure.why}</dd>
              )}
            </div>
          ))}
        </dl>
      )}
      {children}
    </div>
  );
}

/** A part of the first block under a rule: a repaid bar, a tax envelope, a chart, a question. */
export function AccountPart({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <section
      aria-label={label}
      data-slot="account-part"
      className="flex flex-col gap-2 border-t pt-4"
    >
      {children}
    </section>
  );
}

/**
 * A share of a whole as a bar, in the set-aside teal (decisions 4 and 7: a loan's repaid part, an
 * envelope toward its cap), never the primary violet: data, not an action. No motion.
 */
export function ShareBar({ share, label }: { share: number; label: string }) {
  const percent = Math.min(Math.max(share, 0), 1) * 100;

  return (
    <div
      role="img"
      aria-label={label}
      data-slot="share-bar"
      className="h-2 w-full overflow-hidden rounded-full bg-muted"
    >
      <svg
        aria-hidden="true"
        className="block h-full w-full"
        preserveAspectRatio="none"
        viewBox="0 0 100 1"
      >
        <rect width={percent} height="1" className="fill-money-saved" />
      </svg>
    </div>
  );
}

/** `AccountHeadline` on its way: the label, the headline, its sentence and three figures. */
export function AccountHeadlineSkeleton({ figures = 3 }: { figures?: number }) {
  return (
    <SkeletonFrame>
      <div className="flex flex-col gap-4 md:gap-5">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-3.5 w-64 max-w-full" />
        </div>
        {figures === 0 ? null : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {Array.from({ length: figures }, (_, index) => (
              <div key={index} className="flex flex-col gap-1.5">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-5 w-20" />
                <Skeleton className="h-3 w-28" />
              </div>
            ))}
          </div>
        )}
      </div>
    </SkeletonFrame>
  );
}

/**
 * The first block's own frame: a block with no title of its own, the page's title naming it
 * (decision 1). 12 px corners and a border, as every block; no motion.
 */
export function AccountFirstBlock({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section
      aria-label={label}
      data-slot="account-first-block"
      className="flex w-full flex-col rounded-xl border bg-card p-4 text-card-foreground md:p-6"
    >
      {children}
    </section>
  );
}
