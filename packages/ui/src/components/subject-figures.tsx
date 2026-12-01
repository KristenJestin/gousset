import type { ReactNode } from "react";

import { usePageLanguage } from "../hooks/use-page-language";
import { useUiMessages } from "../hooks/use-ui-messages";
import { formatMoney } from "../lib/money";
import type { Money } from "../lib/money";
import { Amount } from "./amount";
import { Skeleton, SkeletonFrame } from "./skeleton";

/** One list formatter per language, built once: building one is slow. */
const listFormats = new Map<string, Intl.ListFormat>();

function listFormat(locale: string): Intl.ListFormat {
  const known = listFormats.get(locale) ?? new Intl.ListFormat(locale, { type: "conjunction" });

  listFormats.set(locale, known);

  return known;
}

/** One of a subject's figures: its label over its amount, in a bordered box. */
export function FigureBox({
  label,
  slot,
  children,
}: {
  label: string;
  slot: string;
  children: ReactNode;
}) {
  return (
    <div data-slot={slot} className="flex min-w-36 flex-col gap-1 rounded-lg border p-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

export type SubjectFiguresProps = {
  /** What the cost covers, already worded: "cost in 2026", "cost, all time". */
  costLabel: string;
  /** What it and what is inside it cost in the period, each expense once, in the user's currency. */
  cost: Money;
  /** The same in other currencies, never converted: said apart, under the cost. */
  elsewhere?: ReadonlyArray<Money>;
  /**
   * A short line under the cost, already worded (#300): what a group's cost counts ("its 2 subjects
   * together, each expense once"), or when the last expense was for a period without one
   * ("nothing in 2026 · last expense Jun 2022").
   */
  note?: string;
  /** Its cost per month over the period's months; none without an expense. */
  perMonth: Money | null;
  /**
   * A subject that has a value (#295): its estimated value (none when not given), what is owed on
   * its loans and what its owner owns in it, each per currency, the value's first, never converted;
   * the names of its loans, one named under what is owed, several counted. Left out for a subject
   * without a value: none is shown.
   */
  asset?: {
    value: Money | null;
    owed: ReadonlyArray<Money>;
    owned: ReadonlyArray<Money>;
    loans: ReadonlyArray<string>;
  };
  /** The page's language (`<html lang>`) unless given. */
  locale?: string;
};

/**
 * A subject's figures (docs/wireframes, screen 5, block 2): its cost in the period and per month,
 * and for a subject with a value its estimated value, what is owed on its loans and what its owner
 * owns in it (#295). Other currencies are said apart, never converted. A note under the cost says
 * what a group's cost counts, or when the last expense was for a period without one.
 *
 * Motion: when the period changes, every amount rolls to its new value in 200 ms, ease-out
 * (`Amount`), as the review's do when the month changes. Cut under reduced motion.
 */
export function SubjectFigures({
  costLabel,
  cost,
  elsewhere = [],
  note,
  perMonth,
  asset,
  locale,
}: SubjectFiguresProps) {
  const messages = useUiMessages().subjects;
  const pageLocale = usePageLanguage();
  const writtenIn = locale ?? pageLocale;

  return (
    <div data-slot="subject-figures" className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-3">
        <FigureBox label={costLabel} slot="subject-cost">
          <Amount value={cost} size="lg" whole locale={writtenIn} />
          {note === undefined ? null : (
            <span data-slot="subject-cost-note" className="max-w-64 text-xs text-muted-foreground">
              {note}
            </span>
          )}
        </FigureBox>
        <FigureBox label={messages.perMonth} slot="subject-per-month">
          {perMonth === null ? (
            <span className="flex h-9 items-center text-sm text-muted-foreground">
              {messages.noExpense}
            </span>
          ) : (
            <Amount value={perMonth} size="lg" whole locale={writtenIn} />
          )}
        </FigureBox>
        {asset === undefined ? null : (
          <>
            <FigureBox label={messages.value} slot="subject-value">
              {asset.value === null ? (
                <span className="flex h-9 items-center text-sm text-muted-foreground">
                  {messages.loanNone}
                </span>
              ) : (
                <Amount value={asset.value} size="lg" whole locale={writtenIn} />
              )}
            </FigureBox>
            <FigureBox label={messages.owed} slot="subject-owed">
              <Amounts
                amounts={asset.owed}
                note={
                  asset.loans.length === 1
                    ? messages.owedOn(asset.loans[0] ?? "")
                    : messages.owedOnLoans(String(asset.loans.length))
                }
                locale={writtenIn}
              />
            </FigureBox>
            <FigureBox label={messages.owned} slot="subject-owned">
              <Amounts amounts={asset.owned} note={messages.ownedNote} locale={writtenIn} />
            </FigureBox>
          </>
        )}
      </div>
      {elsewhere.length === 0 ? null : (
        <p data-slot="subject-elsewhere" className="text-xs text-muted-foreground">
          {messages.elsewhere(
            listFormat(writtenIn).format(
              elsewhere.map((amount) => formatMoney(amount, { locale: writtenIn })),
            ),
          )}
        </p>
      )}
    </div>
  );
}

/**
 * One figure's amounts, per currency: the first large, the others said under it, after them the
 * note; none when there is no amount.
 */
function Amounts({
  amounts,
  note,
  locale,
}: {
  amounts: ReadonlyArray<Money>;
  note: string;
  locale: string;
}) {
  const messages = useUiMessages().subjects;
  const [first, ...others] = amounts;

  if (first === undefined) {
    return (
      <span className="flex h-9 items-center text-sm text-muted-foreground">
        {messages.loanNone}
      </span>
    );
  }

  const also =
    others.length === 0
      ? []
      : [
          messages.andAmounts(
            listFormat(locale).format(others.map((amount) => formatMoney(amount, { locale }))),
          ),
        ];

  return (
    <>
      <Amount value={first} size="lg" whole locale={locale} />
      <span className="max-w-64 truncate text-xs text-muted-foreground">
        {[...also, note].join(" · ")}
      </span>
    </>
  );
}

/** `SubjectFigures` on its way: two figures, or five with `asset`, at the same heights. */
export function SubjectFiguresSkeleton({ asset = false }: { asset?: boolean }) {
  return (
    <SkeletonFrame>
      <div className="flex flex-wrap gap-3">
        {Array.from({ length: asset ? 5 : 2 }, (_, index) => (
          <div key={index} className="flex min-w-36 flex-col gap-2 rounded-lg border p-3">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-7 w-24" />
          </div>
        ))}
      </div>
    </SkeletonFrame>
  );
}
