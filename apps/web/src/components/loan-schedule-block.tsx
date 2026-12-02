import type { LoanSchedule as Schedule, ScheduleRead, WrittenOffGap } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import { EmptyState } from "@gousset/ui/components/empty-state";
import { LoanSchedule } from "@gousset/ui/components/loan-schedule";
import type { LoanFigure, LoanInstalmentRow } from "@gousset/ui/components/loan-schedule";
import { LoanScheduleSheet } from "@gousset/ui/components/loan-schedule-sheet";
import type { LoanRead } from "@gousset/ui/components/loan-schedule-sheet";
import { StatusMessage } from "@gousset/ui/components/status-message";
import { usePageLanguage } from "@gousset/ui/hooks/use-page-language";
import { formatMoney } from "@gousset/ui/lib/money";
import type { Money } from "@gousset/ui/lib/money";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";

import { readSchedule, saveSchedule } from "@/functions/loans";
import type { ScheduleRefusal } from "@/functions/loans";
import { whileBusy } from "@/lib/while-busy";
import { invalidateAccounts } from "@/queries/accounts";
import { invalidateCategories } from "@/queries/categories";
import { loanQueries } from "@/queries/loans";

/** "10 Mar. 2026": an instalment's day, in UTC as every bank day (docs/data-model.md, "Dates"). */
function dayOf(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

/** Whether `count` takes the singular in `locale`. */
function isOne(count: number, locale: string): boolean {
  return new Intl.PluralRules(locale).select(count) === "one";
}

/** Why a table was refused, naming its row, in the page's language. */
function refusalMessage(refusal: ScheduleRefusal): string {
  const row = refusal.row ?? 0;
  const detail = refusal.detail ?? "";

  switch (refusal.reason) {
    case "empty":
      return m.loanRefusedEmpty();
    case "too_many":
      return m.loanRefusedTooMany();
    case "columns":
      return m.loanRefusedColumns({ detail });
    case "day":
      return m.loanRefusedDay({ row, detail });
    case "amount":
      return refusal.detail === null
        ? m.loanRefusedAmountBare({ row })
        : m.loanRefusedAmount({ row, detail });
    case "order":
      return m.loanRefusedOrder({ row });
    case "sum":
      return m.loanRefusedSum({ row });
    case "capital_left":
      return m.loanRefusedCapitalLeft({ row });
    case "over_borrowed":
      return m.loanRefusedOverBorrowed({ row });
    case "not_a_loan":
      return m.loanRefusedNotALoan();
    case "changed":
      return m.loanRefusedChanged();
  }
}

/** "Over 14 instalments". */
function overInstalments(count: number, locale: string): string {
  return isOne(count, locale) ? m.loanFigureOverOne({ count }) : m.loanFigureOverOther({ count });
}

/**
 * Where the schedule starts (#396): what was borrowed when known, and, for a table that starts
 * mid-loan, the capital left on the instalment before its first row, never named borrowed.
 */
function startFigures(schedule: Schedule, locale: string): ReadonlyArray<LoanFigure> {
  const line = overInstalments(schedule.instalments.length, locale);
  const { borrowed, capitalBefore } = schedule;

  const before: ReadonlyArray<LoanFigure> =
    capitalBefore === null
      ? []
      : [
          {
            label: m.loanFigureCapitalBefore({ day: dayOf(capitalBefore.day, locale) }),
            value: capitalBefore.amount,
            line: borrowed === null ? line : m.loanFigureCapitalBeforeLine(),
          },
        ];

  return borrowed === null
    ? before
    : [{ label: m.loanFigureBorrowed(), value: borrowed, line }, ...before];
}

/** The summary's figures, the next instalment's left out once the loan is repaid. */
function figuresOf(schedule: Schedule, locale: string): ReadonlyArray<LoanFigure> {
  const written = (value: Money) => formatMoney(value, { locale });
  const over = overInstalments(schedule.paid.count, locale);
  const { next } = schedule;

  const figures: Array<LoanFigure> = [
    ...startFigures(schedule, locale),
    {
      label: m.loanFigureLeft(),
      value: schedule.capitalLeft,
      line: m.loanFigureRepaid({ amount: written(schedule.paid.capital) }),
    },
    { label: m.loanFigureInterest(), value: schedule.paid.interest, line: over },
    { label: m.loanFigureInsurance(), value: schedule.paid.insurance, line: over },
  ];

  if (next !== null) {
    const day = dayOf(next.dueOn, locale);

    figures.push({
      label: m.loanFigureNext(),
      value: next.instalment,
      line: m.loanFigureNextLine({ day, amount: written(next.capital) }),
    });
  }

  return figures;
}

/** "And 237 more rows."; none when every row shows. */
function moreRows(count: number, locale: string): string | undefined {
  if (count === 0) {
    return undefined;
  }

  return isOne(count, locale) ? m.loanReadMoreOne({ count }) : m.loanReadMoreOther({ count });
}

/** "The bank wrote off 0.39 € on 5 Jun. 2034…": the gap the last row writes off, if any. */
function writtenOffOf(gap: WrittenOffGap | null, locale: string): string | undefined {
  return gap === null
    ? undefined
    : m.loanWrittenOff({
        amount: formatMoney(gap.amount, { locale }),
        day: dayOf(gap.dueOn, locale),
      });
}

/** What a table gave before it is saved, worded for the sheet. */
function readOf(read: ScheduleRead, locale: string): LoanRead {
  const written = (value: Money) => formatMoney(value, { locale });
  const first = dayOf(read.firstDueOn, locale);
  const span = { count: read.count, first, last: dayOf(read.lastDueOn, locale) };

  const spent = { interest: written(read.interest), insurance: written(read.insurance) };
  const { capitalBefore, borrowed } = read;

  // A table that starts mid-loan says the capital it starts from, never a borrowed amount (#396).
  // A whole table always has its borrowed amount: its first row's, when the user gave none.
  const totals =
    capitalBefore === null
      ? m.loanReadTotals({ ...spent, borrowed: borrowed === null ? "" : written(borrowed) })
      : m.loanReadTotalsMidLoan({
          ...spent,
          day: dayOf(capitalBefore.day, locale),
          capital: written(capitalBefore.amount),
        });

  return {
    head: isOne(read.count, locale) ? m.loanReadHeadOne(span) : m.loanReadHeadOther(span),
    totals,
    writtenOff: writtenOffOf(read.writtenOff, locale),
    rows: read.rows.map((row) => ({ ...row, day: dayOf(row.dueOn, locale) })),
    more: moreRows(read.count - read.rows.length, locale),
  };
}

/** What a save says: how many instalments were kept, and the lines it freed. */
function savedMessage(count: number, freed: number, locale: string): string {
  const saved = isOne(count, locale) ? m.loanSavedOne({ count }) : m.loanSavedOther({ count });

  if (freed === 0) {
    return saved;
  }

  const again = isOne(freed, locale)
    ? m.loanFreedOne({ count: freed })
    : m.loanFreedOther({ count: freed });

  return `${saved} ${again}`;
}

/**
 * A loan account's schedule block on its page (#286, mockup A): the schedule folded around today
 * with its summary, or the way to paste it; the sheet that reads the bank's table, shows what it
 * read, and saves it. Saving splits the lines that pay its instalments, so the accounts, the
 * months, the lines and the categories' figures are read again.
 */
export function LoanScheduleBlock({ accountId }: { accountId: string }) {
  const { data } = useSuspenseQuery(loanQueries.schedule(accountId));
  const queryClient = useQueryClient();
  const locale = usePageLanguage();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [midLoan, setMidLoan] = useState(false);
  const [read, setRead] = useState<LoanRead>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string>();

  if (!data.ok) {
    return null;
  }

  const { schedule } = data;

  function openSheet() {
    setText("");
    setMidLoan(false);
    setRead(undefined);
    setError(undefined);
    setOpen(true);
  }

  function changeText(changed: string) {
    setText(changed);
    setRead(undefined);
    setError(undefined);
  }

  function changeMidLoan(changed: boolean) {
    setMidLoan(changed);
    setRead(undefined);
    setError(undefined);
  }

  async function takeFile(file: File) {
    changeText(await file.text());
  }

  async function submit() {
    if (read === undefined) {
      const answer = await whileBusy(setBusy, () =>
        readSchedule({ data: { accountId, text, midLoan } }),
      );

      if (answer.ok) {
        setRead(readOf(answer.read, locale));
      } else {
        setError(answer.code === "SCHEDULE_REFUSED" ? refusalMessage(answer) : undefined);
      }

      return;
    }

    const answer = await whileBusy(setBusy, () =>
      saveSchedule({ data: { accountId, text, midLoan } }),
    );

    if (!answer.ok) {
      setRead(undefined);
      setError(answer.code === "SCHEDULE_REFUSED" ? refusalMessage(answer) : undefined);

      return;
    }

    setSaved(savedMessage(answer.count, answer.freed.length, locale));
    setOpen(false);
    await Promise.all([invalidateAccounts(queryClient), invalidateCategories(queryClient)]);
  }

  const sheet = (
    <LoanScheduleSheet
      open={open}
      onOpenChange={setOpen}
      title={schedule === null ? m.loanScheduleAdd() : m.loanScheduleReplace()}
      description={m.loanSheetDescription()}
      text={text}
      onTextChange={changeText}
      onFile={(file) => void takeFile(file)}
      midLoan={midLoan}
      onMidLoanChange={changeMidLoan}
      read={read}
      error={error}
      busy={busy}
      onSubmit={() => void submit()}
    />
  );

  if (schedule === null) {
    return (
      <>
        <StatusMessage message={saved} />
        <EmptyState
          icon="calendar"
          title={m.loanScheduleEmptyTitle()}
          description={m.loanScheduleEmptyDescription()}
          action={{ label: m.loanScheduleAdd(), onClick: openSheet }}
        />
        {sheet}
      </>
    );
  }

  const first = schedule.instalments.at(0)?.dueOn ?? schedule.day;
  const last = schedule.instalments.at(-1)?.dueOn ?? schedule.day;
  const count = schedule.instalments.length;
  const span = { count, first: dayOf(first, locale), last: dayOf(last, locale) };

  const summary = isOne(count, locale)
    ? m.loanScheduleSummaryOne(span)
    : m.loanScheduleSummaryOther(span);

  const instalments = schedule.instalments.map((instalment): LoanInstalmentRow => ({
    dueOn: instalment.dueOn,
    day: dayOf(instalment.dueOn, locale),
    instalment: instalment.instalment,
    interest: instalment.interest,
    insurance: instalment.insurance,
    capital: instalment.capital,
    capitalLeft: instalment.capitalLeft,
    paidBy: instalment.line?.label ?? null,
    due: instalment.dueOn <= schedule.day,
  }));

  return (
    <>
      <StatusMessage message={saved} />
      <LoanSchedule
        summary={summary}
        figures={figuresOf(schedule, locale)}
        instalments={instalments}
        today={m.loanToday({ day: dayOf(schedule.day, locale) })}
        note={
          schedule.capitalBefore === null
            ? m.loanSplitNote()
            : `${m.loanSplitNote()} ${m.loanMidLoanNote({ day: dayOf(first, locale) })}`
        }
        writtenOff={writtenOffOf(schedule.writtenOff, locale)}
        replaceLabel={m.loanScheduleReplace()}
        onReplace={openSheet}
      />
      {sheet}
    </>
  );
}
