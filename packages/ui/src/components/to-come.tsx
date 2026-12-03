import { usePageLanguage } from "../hooks/use-page-language";
import { useUiMessages } from "../hooks/use-ui-messages";
import type { Money } from "../lib/money";
import { FigureBox } from "./account-figures";
import { Amount } from "./amount";
import { Skeleton, SkeletonFrame } from "./skeleton";

/** An account's end of month: its balance today, and what it is expected to hold. */
export type ToComeAccount = {
  id: string;
  name: string;
  balance: Money;
  /** The balance plus what is still to come on it. */
  expected: Money;
};

export type ToComeProps = {
  /** The incomes still to come this month, in the user's currency. */
  incomes: Money;
  /** The expenses still to come, positive. */
  expenses: Money;
  /** Each account's expected end of month; none in a month gone by. */
  accounts: ReadonlyArray<ToComeAccount>;
  /** Quiet lines under it, one each: the other currencies, never converted. */
  notes?: ReadonlyArray<string>;
  /** What a month with nothing still to come, and no account to expect, says. */
  emptyText: string;
  /** The page's language (`<html lang>`) unless given. */
  locale?: string;
};

/**
 * What the planned payments still bring or take this month (#281), incomes and expenses apart,
 * and each account's expected end of month: its balance today, then that balance plus what is
 * still to come on it. Read only; the figures do not roll: no motion of its own.
 */
export function ToCome({
  incomes,
  expenses,
  accounts,
  notes = [],
  emptyText,
  locale,
}: ToComeProps) {
  const messages = useUiMessages().toCome;
  const pageLocale = usePageLanguage();
  const shownLocale = locale ?? pageLocale;

  if (incomes.minor === 0 && expenses.minor === 0 && accounts.length === 0 && notes.length === 0) {
    return <p className="flex h-10 items-center text-sm text-muted-foreground">{emptyText}</p>;
  }

  return (
    <div data-slot="to-come" className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3">
        <FigureBox label={messages.incomes}>
          <Amount value={incomes} sign="always" tone="income" locale={shownLocale} roll={false} />
        </FigureBox>
        <FigureBox label={messages.expenses}>
          <Amount value={expenses} tone="spent" locale={shownLocale} roll={false} />
        </FigureBox>
      </div>
      {accounts.length === 0 ? null : (
        <table data-slot="to-come-accounts" className="w-full table-fixed text-sm">
          <caption className="sr-only">{messages.accounts}</caption>
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="w-1/2 pb-1 text-left font-normal">
                {messages.account}
              </th>
              <th scope="col" className="pb-1 text-right font-normal">
                {messages.today}
              </th>
              <th scope="col" className="pb-1 text-right font-normal">
                {messages.expected}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {accounts.map((account) => (
              <tr key={account.id}>
                <th scope="row" className="truncate py-2 text-left font-medium">
                  {account.name}
                </th>
                <td className="py-2 text-right">
                  <Amount value={account.balance} size="sm" locale={shownLocale} roll={false} />
                </td>
                <td className="py-2 text-right">
                  <Amount value={account.expected} size="sm" locale={shownLocale} roll={false} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {notes.map((note) => (
        <p key={note} className="text-xs text-muted-foreground">
          {note}
        </p>
      ))}
    </div>
  );
}

/** `ToCome` on its way: its two figures and an account's row. */
export function ToComeSkeleton() {
  return (
    <SkeletonFrame>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          {[0, 1].map((index) => (
            <div key={index} className="flex flex-col gap-1 rounded-lg border p-3">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-6 w-20" />
            </div>
          ))}
        </div>
        <Skeleton className="h-9 w-full" />
      </div>
    </SkeletonFrame>
  );
}
