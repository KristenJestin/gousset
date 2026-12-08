import { AnimatePresence, domMax, LazyMotion, m } from "motion/react";
import { useState } from "react";
import type { ReactNode } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import type { Money } from "../lib/money";
import { transition } from "../lib/motion";
import { Amount, AmountSkeleton } from "./amount";
import { Button } from "./button";
import { Chip } from "./chip";
import { Skeleton, SkeletonFrame } from "./skeleton";

export type ReviewLine = {
  id: string;
  /** The bank's raw label, as imported: "PAYLINK *PIXELPLAY". */
  label: string;
  /** What the rules made of it: its category, or the label again when it is a maybe refund. */
  title: string;
  /**
   * Who it paid (#413), when a merchant is known: the row then reads by its name, the bank's
   * `label` under it, smaller; `title` (its category) joins the tags. Left out, the row reads as
   * before: the label over the title.
   */
  merchant?: string;
  /** What else the rules proposed, short: its category, its account. */
  tags: ReadonlyArray<string>;
  amount: Money;
  /**
   * Maybe a refund (#208), no income until the user answers: a "Maybe a refund" chip after the
   * title, on a phone too. Its title is then no category, which would read as an income of it.
   */
  maybeRefund?: boolean;
  /**
   * A maybe refund listed once for its group (#207): how many other refunds of one purchase go with
   * it, said under its title at every width.
   */
  refundsWith?: number;
};

export type ReviewLinesProps = {
  lines: ReadonlyArray<ReviewLine>;
  /** The action's word on each row: "Approve". Without the three, the lines are read only. */
  approveText?: string;
  /** The action's name for screen readers, for one line: "Approve PAYLINK *PIXELPLAY". */
  approveLabel?: (line: ReviewLine) => string;
  onApprove?: (id: string) => void;
  /** Show this many lines, then "+ N more". All of them when left out. */
  limit?: number;
  /** Show the rest: "+ N more" becomes a button, "Show the other N". */
  onMore?: () => void;
  /**
   * A last row under the lines, at the height of "+ N more": a link to all of them, where they are
   * reviewed (the app's router link).
   */
  footer?: ReactNode;
  /** Quiet words beside `footer`: "Each correction can become a rule." */
  footerNote?: string;
  /** What the list is, for screen readers. */
  label: string;
  /** The page's language (`<html lang>`) unless given. */
  locale?: string;
};

function More({ count, onMore }: { count: number; onMore: (() => void) | undefined }) {
  const messages = useUiMessages().money;

  return (
    <li className="flex h-10 items-center text-sm text-muted-foreground">
      {onMore === undefined ? (
        messages.moreRows(count)
      ) : (
        <button
          type="button"
          className="-mx-2 flex h-8 cursor-pointer items-center rounded-md px-2 transition-colors duration-150 hover:bg-muted hover:text-foreground"
          onClick={onMore}
        >
          {messages.showOtherRows(count)}
        </button>
      )}
    </li>
  );
}

/** A row's words: the bank's label over its title, or, with a merchant, its name over the label. */
function LineWords({ line }: { line: ReviewLine }) {
  const reads = line.merchant ?? line.title;

  // A maybe refund's title is its label again, not a category worth a tag.
  const tags =
    line.merchant === undefined || line.maybeRefund === true
      ? line.tags
      : [line.title, ...line.tags];

  const bankLabel = (
    <span
      data-slot="review-bank-label"
      className="truncate font-mono text-xs text-muted-foreground"
    >
      {line.label}
    </span>
  );

  const title = (
    <span className="flex min-w-0 items-center gap-2 text-sm">
      <span className="truncate font-medium">{reads}</span>
      {line.maybeRefund === true ? <MaybeRefundChip /> : null}
      {tags.map((tag) => (
        <span
          key={tag}
          className="hidden shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground sm:inline"
        >
          {tag}
        </span>
      ))}
    </span>
  );

  return line.merchant === undefined ? (
    <>
      {bankLabel}
      {title}
    </>
  ) : (
    <>
      {title}
      {bankLabel}
    </>
  );
}

/**
 * The lines the rules were not sure of (docs/wireframes, screen 1, block 5): each with its raw
 * label, what the rules made of it (category, account), its amount and the action that approves
 * it; without the action, read only. A line with a merchant (#413) reads by its name, the label
 * under it, smaller, and its category among the tags. Cut after `limit` lines with "+ N more"; `footer`
 * ends the list (a link to where the lines are reviewed), `footerNote` beside it. A line that may be a refund (#208) says
 * so with a "Maybe a refund" chip.
 *
 * Motion: an approved line fades out (200 ms, ease-out) and the lines under it slide up into its
 * place (a layout move, by transform: nothing is laid out again at each frame); a line put back
 * fades in while the others slide down. Cut under reduced motion. The "Maybe a refund" chip has
 * none of its own: it comes and goes with its line.
 */
export function ReviewLines({
  lines,
  approveText,
  approveLabel,
  onApprove,
  limit,
  onMore,
  footer,
  footerNote,
  label,
  locale,
}: ReviewLinesProps) {
  const shown = limit === undefined ? lines.length : Math.max(0, limit);
  const hidden = lines.length - Math.min(shown, lines.length);
  // The lines of the first render are drawn as they are, with no style attribute in the server's
  // markup (the Content Security Policy forbids them); only a line that comes later unfolds.
  const [first] = useState(() => new Set(lines.map((line) => line.id)));

  const unfolds = (id: string) =>
    first.has(id) ? {} : { initial: { opacity: 0 }, animate: { opacity: 1 } };

  return (
    // Layout moves need Motion's `domMax` features, loaded here only.
    <LazyMotion features={domMax}>
      <ul aria-label={label} data-slot="review-lines" className="relative flex flex-col">
        {/* The line that leaves is taken out of the flow at once; the others move up by layout. */}
        <AnimatePresence initial={false} mode="popLayout">
          {lines.slice(0, shown).map((line) => (
            <m.li
              key={line.id}
              data-slot="review-line"
              layout="position"
              className="border-b bg-card last:border-b-0"
              {...unfolds(line.id)}
              exit={{ opacity: 0 }}
              transition={transition.base}
            >
              <div className="flex h-16 items-center gap-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <LineWords line={line} />
                  {line.refundsWith === undefined || line.refundsWith === 0 ? null : (
                    <RefundsWith count={line.refundsWith} />
                  )}
                </div>
                <Amount value={line.amount} size="sm" roll={false} locale={locale} />
                {onApprove === undefined ||
                approveText === undefined ||
                approveLabel === undefined ? null : (
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={approveLabel(line)}
                    onClick={() => onApprove(line.id)}
                  >
                    {approveText}
                  </Button>
                )}
              </div>
            </m.li>
          ))}
        </AnimatePresence>
        {hidden > 0 ? <More count={hidden} onMore={onMore} /> : null}
        {footer === undefined ? null : (
          <li
            data-slot="review-lines-footer"
            className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 text-sm"
          >
            {footer}
            {footerNote === undefined ? null : (
              <span className="text-xs text-muted-foreground">{footerNote}</span>
            )}
          </li>
        )}
      </ul>
    </LazyMotion>
  );
}

/** The mark of a line that may be a refund: the title gives way, never the chip. */
function MaybeRefundChip() {
  const messages = useUiMessages().operations;

  return (
    <span data-slot="maybe-refund" className="flex shrink-0">
      <Chip>{messages.maybeRefund}</Chip>
    </span>
  );
}

/**
 * "with 1 other refund of this purchase", under a line listed once for its group (#207), at every
 * width: accepting the line links them all.
 */
function RefundsWith({ count }: { count: number }) {
  const messages = useUiMessages().operations;

  return (
    <span data-slot="refunds-with" className="truncate text-xs text-muted-foreground">
      {messages.refundsWith(count)}
    </span>
  );
}

/**
 * `ReviewLines` on its way: as many lines as it will show, their action's place unless
 * `readOnly`, and with `more` the last line ("+ N more" or the footer). Each line is drawn as a
 * loaded one is, its border under its 64 px, so that the heights match.
 */
export function ReviewLinesSkeleton({
  rows = 3,
  more = false,
  readOnly = false,
}: {
  rows?: number;
  more?: boolean;
  readOnly?: boolean;
}) {
  return (
    <SkeletonFrame>
      <ul className="flex flex-col">
        {Array.from({ length: rows }, (_, index) => (
          <li key={index} className="border-b last:border-b-0">
            <div className="flex h-16 items-center gap-3">
              <span className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-3 w-40" />
                <Skeleton className="h-4 w-28" />
              </span>
              <AmountSkeleton size="sm" />
              {readOnly ? null : <Skeleton className="h-8 w-20" />}
            </div>
          </li>
        ))}
        {more ? (
          <li className="flex h-10 items-center">
            <Skeleton className="h-4 w-24" />
          </li>
        ) : null}
      </ul>
    </SkeletonFrame>
  );
}
