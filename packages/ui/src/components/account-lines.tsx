import { useUiMessages } from "../hooks/use-ui-messages";
import { usePageLanguage } from "../hooks/use-page-language";
import type { Money } from "../lib/money";
import { cn } from "../lib/utils";
import { Amount } from "./amount";
import { Avatar } from "./avatar";
import type { AvatarFace } from "./avatar";
import { Button } from "./button";
import { Chip } from "./chip";
import { FormMessage } from "./form-message";
import { InvestmentMark } from "./investment-mark";
import { MonthSeparator } from "./month-separator";
import { PlannedMark } from "./planned-mark";
import type { PlannedMarkProps } from "./planned-mark";
import { Skeleton, SkeletonFrame } from "./skeleton";
import { SubjectChips } from "./subject-chips";
import type { SubjectChipView } from "./subject-chips";

export type AccountLineRow = {
  id: string;
  /** Already worded ("Oct 31", or "Oct 31, 2024" in another year than the current one). */
  day: string;
  /**
   * Its month, already worded ("March", or "December 2025" in another year than the current one,
   * #456): a `MonthSeparator` says it over the first line of each. Left out, no separator.
   */
  month?: string;
  label: string;
  /** A short tag beside the label, already worded ("+ €28 MealCard"). */
  tag?: string;
  /** A transfer, which does not count: greyed, as the operations screen shows it. */
  muted?: boolean;
  amount: Money;
  /** The account's balance once this line is counted; left out on an account kept by its balance. */
  balanceAfter?: Money;
  /** What its expense is for (#37), by name; shown with `withSubjects`. */
  subjects?: ReadonlyArray<SubjectChipView>;
  /** The planned payment's occurrence it paid (#454): a `PlannedMark` after its label. */
  planned?: PlannedMarkProps;
  /**
   * A trade's cash line (#455), which `label` words ("Purchase · 20 units"): its `security`'s name
   * under it, and an `InvestmentMark` after it.
   */
  trade?: { security?: string };
  /**
   * A deposit's or a withdrawal's cash line (#482), which `label` words ("Deposit"): `transfer`
   * under it says the other account or that none is paired yet; once `paired`, "Transfer" after it.
   */
  cashMove?: { transfer: string; paired: boolean };
  /** The broker of a trade, a deposit or a withdrawal, by logo or initials before the label. */
  avatar?: AvatarFace;
};

export type AccountLinesProps = {
  /** Newest first, as the page orders them. */
  rows: ReadonlyArray<AccountLineRow>;
  /** "Show older lines": left out, every line already shown is the account's lot. */
  onShowOlder?: () => void;
  /** While a page of older lines is loading: the button shows a spinner and is disabled. */
  loadingOlder?: boolean;
  /** Shown under the button when loading older lines failed. */
  olderError?: string;
  /** The page's own words for an empty account; a general sentence otherwise. */
  emptyText?: string;
  /**
   * A subjects column (docs/wireframes, screen 7, #37), each row's `subjects` as chips, while the
   * list is at least 576 px wide.
   */
  withSubjects?: boolean;
  locale?: string;
};

/** How many subject chips a line draws before "+N". */
const LINE_SUBJECTS = 2;

/**
 * An account's lines (docs/wireframes, screen 7, block 5): the day, the label, its subjects
 * (`withSubjects`), the amount and the balance once it is counted, newest first. `onShowOlder`
 * adds a button under the list. A narrow list (a phone) gives up the subjects, as the operations
 * do.
 *
 * Months and years (#456, #288): a `MonthSeparator` over the first line of each month says which,
 * never focused, read by no screen reader (each day says its month). A line of another year than
 * the current one says its year in its day too, the day column 96 px wide to hold it.
 *
 * A line that paid a planned payment's occurrence (#454) carries a `PlannedMark` after its label.
 *
 * A trade's cash line (#455) has its security's name under its label, an `InvestmentMark` after it
 * and the broker's `avatar` before it, the other lines keeping that room so that the labels line up.
 * A narrow screen (a phone) gives up the avatar and the mark, as the label needs the room.
 *
 * A deposit's or a withdrawal's cash line (#482) reads the same way: the other account of its
 * transfer, or that none is paired yet, under its label, and "Transfer", muted, after it once
 * paired, given up on a narrow screen too.
 *
 * Motion: none of its own, the marks are static; a subject's chip fades in and out in 150 ms, as `SubjectChips` does,
 * cut under reduced motion. A month's separator has none.
 */
export function AccountLines({
  rows,
  onShowOlder,
  loadingOlder,
  olderError,
  emptyText,
  withSubjects = false,
  locale,
}: AccountLinesProps) {
  const messages = useUiMessages();
  const pageLocale = usePageLanguage();
  const writtenIn = locale ?? pageLocale;
  // The room for an avatar, kept on every line once one has it.
  const withAvatars = rows.some((row) => row.avatar !== undefined);

  if (rows.length === 0) {
    return (
      <p data-slot="account-lines" className="flex h-10 items-center text-sm text-muted-foreground">
        {emptyText ?? messages.accounts.noLines}
      </p>
    );
  }

  return (
    <div className={cn("flex flex-col gap-3", withSubjects && "@container")}>
      <ul data-slot="account-lines" className="flex flex-col divide-y">
        {rows.map((row, index) => (
          <li
            key={row.id}
            className={cn("flex flex-col text-sm", row.muted && "text-muted-foreground")}
          >
            {row.month === undefined || row.month === rows[index - 1]?.month ? null : (
              <MonthSeparator month={row.month} />
            )}
            <div className="flex h-12 items-center gap-3">
              <span data-slot="account-line-day" className="w-24 shrink-0 text-muted-foreground">
                {row.day}
              </span>
              {withAvatars ? (
                <span data-slot="account-line-avatar" className="hidden size-6 shrink-0 sm:flex">
                  {row.avatar === undefined ? null : (
                    <Avatar
                      name={row.avatar.name}
                      src={row.avatar.src}
                      color={row.avatar.color}
                      size="sm"
                    />
                  )}
                </span>
              ) : null}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate">{row.label}</span>
                  {row.tag === undefined ? null : <Chip>{row.tag}</Chip>}
                  {row.planned === undefined ? null : <PlannedMark {...row.planned} />}
                  {row.trade === undefined ? null : (
                    <span className="hidden sm:flex">
                      <InvestmentMark />
                    </span>
                  )}
                  {row.cashMove?.paired === true ? (
                    <span
                      data-slot="account-line-transfer-mark"
                      className="hidden shrink-0 text-muted-foreground sm:block"
                    >
                      {messages.operations.transfer}
                    </span>
                  ) : null}
                </span>
                {row.trade?.security === undefined ? null : (
                  <span
                    data-slot="account-line-security"
                    className="truncate text-xs text-muted-foreground"
                  >
                    {row.trade.security}
                  </span>
                )}
                {row.cashMove === undefined ? null : (
                  <span
                    data-slot="account-line-transfer"
                    className="truncate text-xs text-muted-foreground"
                  >
                    {row.cashMove.transfer}
                  </span>
                )}
              </span>
              {withSubjects ? (
                <span className="hidden w-40 shrink-0 @xl:flex">
                  <SubjectChips subjects={row.subjects ?? []} limit={LINE_SUBJECTS} />
                </span>
              ) : null}
              <span className="w-24 shrink-0 text-right">
                <Amount value={row.amount} size="sm" locale={writtenIn} />
              </span>
              <span className="w-24 shrink-0 text-right text-muted-foreground">
                {row.balanceAfter === undefined ? null : (
                  <Amount value={row.balanceAfter} size="sm" locale={writtenIn} roll={false} />
                )}
              </span>
            </div>
          </li>
        ))}
      </ul>
      {onShowOlder === undefined ? null : (
        <div className="flex flex-col items-start gap-2">
          <Button variant="secondary" size="sm" onClick={onShowOlder} loading={loadingOlder}>
            {messages.accounts.showOlderLines}
          </Button>
          <FormMessage message={olderError} />
        </div>
      )}
    </div>
  );
}

/**
 * `AccountLines` on its way: as many rows as the loaded block shows, at the same height, under the
 * room of the first line's month.
 */
export function AccountLinesSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <SkeletonFrame>
      <div className="flex flex-col divide-y">
        <div className="flex h-8 items-center">
          <Skeleton className="h-3 w-16" />
        </div>
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} className="flex h-12 items-center gap-3">
            <Skeleton className="h-3.5 w-10 shrink-0" />
            <Skeleton className="h-3.5 min-w-0 flex-1" />
            <Skeleton className="h-3.5 w-16 shrink-0" />
            <Skeleton className="h-3.5 w-16 shrink-0" />
          </div>
        ))}
      </div>
    </SkeletonFrame>
  );
}
