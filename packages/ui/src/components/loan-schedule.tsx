import { useState } from "react";
import type { ReactNode } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { usePageLanguage } from "../hooks/use-page-language";
import { formatMoney } from "../lib/money";
import type { Money } from "../lib/money";
import { Amount } from "./amount";
import { Button } from "./button";
import { Icon } from "./icon";
import { Skeleton, SkeletonFrame } from "./skeleton";

/** How many instalments show on each side of today before the rest is asked for. */
export const INSTALMENTS_AROUND_TODAY = 3;

/** A figure of the schedule's summary: its label, its amount and a line under it, worded. */
export type LoanFigure = { label: string; value: Money; line: string };

/**
 * One instalment of the schedule, its day worded; `paidBy` what paid it: the line's label, or the
 * account that paid it, linked to its line (#509).
 */
export type LoanInstalmentRow = {
  /** Its day, `YYYY-MM-DD`: the row's key. */
  dueOn: string;
  day: string;
  instalment: Money;
  interest: Money;
  insurance: Money;
  capital: Money;
  capitalLeft: Money;
  /** The line that paid it; null while none did, or while it is to come (`due` false). */
  paidBy: ReactNode;
  /** Due by today. */
  due: boolean;
};

export type LoanScheduleProps = {
  /** The table in one line: how many instalments and their span, worded. */
  summary: string;
  /**
   * Borrowed, capital left, interest and insurance paid, the next instalment; left out where the
   * page heads with them (#509: the account's first block).
   */
  figures?: ReadonlyArray<LoanFigure>;
  /** Every instalment, oldest first. */
  instalments: ReadonlyArray<LoanInstalmentRow>;
  /** Where today falls in the table, worded ("Today, 30 Nov. 2026"). */
  today: string;
  /** What the schedule does to the lines that pay it, under the table. */
  note: string;
  /** The rounding gap the last row writes off, worded, under the table; none without one. */
  writtenOff?: string;
  /** The button that replaces the schedule; left out where the page's header has it (#509). */
  replaceLabel?: string;
  onReplace?: () => void;
};

/** Whether a line paid the instalment: the line's label, none matched yet, or still to come. */
function Mark({ row }: { row: LoanInstalmentRow }) {
  const messages = useUiMessages().loans;

  if (!row.due) {
    return <span className="text-muted-foreground">{messages.toCome}</span>;
  }

  if (row.paidBy === null || row.paidBy === undefined) {
    return (
      <span className="inline-flex items-center gap-1 text-muted-foreground">
        <Icon name="warning" size="sm" />
        {messages.unmatched}
      </span>
    );
  }

  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <Icon name="check" size="sm" />
      <span className="truncate">{row.paidBy}</span>
    </span>
  );
}

/** An amount of the table, as it is written there, never rolling: every one is positive. */
function Cell({ value }: { value: Money }) {
  return (
    <td className="p-2 text-right">
      <Amount value={value} size="sm" roll={false} />
    </td>
  );
}

/** An instalment in the table, from 640 px. */
function Row({ row }: { row: LoanInstalmentRow }) {
  return (
    <tr className="border-t">
      <td className="p-2 whitespace-nowrap">{row.day}</td>
      <Cell value={row.instalment} />
      <Cell value={row.interest} />
      <Cell value={row.insurance} />
      <Cell value={row.capital} />
      <Cell value={row.capitalLeft} />
      <td className="max-w-48 p-2">
        <Mark row={row} />
      </td>
    </tr>
  );
}

/** An instalment on a phone: its day and amount, its parts, then what is left and its mark. */
function Item({ row }: { row: LoanInstalmentRow }) {
  const messages = useUiMessages().loans;
  const locale = usePageLanguage();
  const written = (value: Money) => formatMoney(value, { locale });

  return (
    <li className="flex flex-col gap-1 py-3">
      <div className="flex justify-between gap-3 text-sm">
        <span className="font-medium">{row.day}</span>
        <Amount value={row.instalment} size="sm" roll={false} />
      </div>
      <span className="text-xs text-muted-foreground">
        {messages.parts(written(row.interest), written(row.insurance), written(row.capital))}
      </span>
      <div className="flex justify-between gap-3 text-xs">
        <span className="text-muted-foreground">{messages.left(written(row.capitalLeft))}</span>
        <Mark row={row} />
      </div>
    </li>
  );
}

/** One box of the summary. */
function Figure({ figure }: { figure: LoanFigure }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border p-3">
      <span className="text-xs text-muted-foreground">{figure.label}</span>
      <Amount value={figure.value} size="md" />
      <span className="text-xs text-muted-foreground">{figure.line}</span>
    </div>
  );
}

/** A button that shows the rows folded away on one side of today. */
function Unfold({ label, onUnfold }: { label: string; onUnfold: () => void }) {
  return (
    <div className="flex justify-center">
      <Button variant="quiet" size="sm" icon="expand" onClick={onUnfold}>
        {label}
      </Button>
    </div>
  );
}

/**
 * A loan's amortization schedule on its page (#286, mockup A): its span and the button that
 * replaces it, a summary (borrowed, capital left today, interest and insurance paid so far, the
 * next instalment), then the instalments folded around today, `INSTALMENTS_AROUND_TODAY` on each
 * side, each marked paid by its line, past with no line matched, or to come: a table from 640 px,
 * a list below. A press shows the earlier, or the later, instalments.
 *
 * Motion: none of its own. The rows unfolded are there at once, the table only growing; the sheet
 * that replaces the schedule slides as every `Sheet` does.
 */
export function LoanSchedule({
  summary,
  figures = [],
  instalments,
  today,
  note,
  writtenOff,
  replaceLabel,
  onReplace,
}: LoanScheduleProps) {
  const messages = useUiMessages().loans;
  const [allEarlier, setAllEarlier] = useState(false);
  const [allLater, setAllLater] = useState(false);
  const due = instalments.filter((row) => row.due).length;
  const from = allEarlier ? 0 : Math.max(0, due - INSTALMENTS_AROUND_TODAY);

  const to = allLater
    ? instalments.length
    : Math.min(instalments.length, due + INSTALMENTS_AROUND_TODAY);

  const past = instalments.slice(from, due);
  const coming = instalments.slice(due, to);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-sm text-muted-foreground">{summary}</p>
        {onReplace === undefined ? null : (
          <Button variant="secondary" size="sm" onClick={onReplace}>
            {replaceLabel}
          </Button>
        )}
      </div>
      {figures.length === 0 ? null : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {figures.map((figure) => (
            <Figure key={figure.label} figure={figure} />
          ))}
        </div>
      )}
      <div className="flex flex-col gap-2">
        {from === 0 ? null : (
          <Unfold label={messages.showEarlier(from)} onUnfold={() => setAllEarlier(true)} />
        )}
        <table className="hidden w-full text-sm sm:table">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="p-2 text-left font-medium">{messages.day}</th>
              <th className="p-2 text-right font-medium">{messages.instalment}</th>
              <th className="p-2 text-right font-medium">{messages.interest}</th>
              <th className="p-2 text-right font-medium">{messages.insurance}</th>
              <th className="p-2 text-right font-medium">{messages.capital}</th>
              <th className="p-2 text-right font-medium">{messages.capitalLeft}</th>
              <th className="p-2 text-left font-medium">{messages.paidBy}</th>
            </tr>
          </thead>
          <tbody>
            {past.map((row) => (
              <Row key={row.dueOn} row={row} />
            ))}
            <tr className="border-t bg-muted">
              <td colSpan={7} className="px-2 py-1 text-xs font-medium text-muted-foreground">
                {today}
              </td>
            </tr>
            {coming.map((row) => (
              <Row key={row.dueOn} row={row} />
            ))}
          </tbody>
        </table>
        <ul aria-label={messages.instalments} className="flex flex-col divide-y sm:hidden">
          {past.map((row) => (
            <Item key={row.dueOn} row={row} />
          ))}
          <li className="bg-muted px-2 py-1 text-xs font-medium text-muted-foreground">{today}</li>
          {coming.map((row) => (
            <Item key={row.dueOn} row={row} />
          ))}
        </ul>
        {to === instalments.length ? null : (
          <Unfold
            label={messages.showLater(instalments.length - to)}
            onUnfold={() => setAllLater(true)}
          />
        )}
      </div>
      <p className="text-xs text-muted-foreground">{note}</p>
      {writtenOff === undefined ? null : (
        <p className="text-xs text-muted-foreground">{writtenOff}</p>
      )}
    </div>
  );
}

/** `LoanSchedule` on its way: its line, the five figures and six rows, at the same heights. */
export function LoanScheduleSkeleton() {
  return (
    <SkeletonFrame>
      <div className="flex flex-col gap-4">
        <div className="flex justify-between gap-3">
          <Skeleton className="h-5 w-72" />
          <Skeleton className="h-8 w-40" />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="flex flex-col gap-2 rounded-lg border p-3">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-6 w-24" />
              <Skeleton className="h-3 w-28" />
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-2">
          {Array.from({ length: 7 }, (_, index) => (
            <Skeleton key={index} className="h-8 w-full" />
          ))}
        </div>
      </div>
    </SkeletonFrame>
  );
}
