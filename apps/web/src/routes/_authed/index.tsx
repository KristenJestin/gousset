import type {
  CategorySpending,
  DaysBy,
  MerchantSpending,
  Money,
  MonthFlag,
  MonthOccurrence,
  PlannedInMonth,
  MonthReview,
  Movement,
  SubjectSpending,
  SubscriptionCalendar,
} from "@gousset/core";
import { withPlannedFlags } from "@gousset/core/planned-flags";
import { addMonths } from "@gousset/core/values";
import { m } from "@gousset/i18n/messages";
import { getLocale } from "@gousset/i18n/runtime";
import type { Locale } from "@gousset/i18n/runtime";
import { Count } from "@gousset/ui/components/amount";
import { Page, ScreenBlock } from "@gousset/ui/components/app-shell";
import { Breakdown, BreakdownFigures, BreakdownSkeleton } from "@gousset/ui/components/breakdown";
import type { BreakdownComparison, BreakdownRow } from "@gousset/ui/components/breakdown";
import { DeltaList } from "@gousset/ui/components/delta";
import type { DeltaListItem } from "@gousset/ui/components/delta";
import { EmptyState } from "@gousset/ui/components/empty-state";
import { FlagList, FlagListSkeleton } from "@gousset/ui/components/flag-list";
import { Folded } from "@gousset/ui/components/folded";
import type { IconName } from "@gousset/ui/components/icons";
import { MonthBar, MonthBarSkeleton } from "@gousset/ui/components/month-bar";
import { MovementList, MovementListSkeleton } from "@gousset/ui/components/movement-list";
import { RecurringCalendar } from "@gousset/ui/components/recurring-calendar";
import type { RecurringItem } from "@gousset/ui/components/recurring-calendar";
import { RecurringListSkeleton } from "@gousset/ui/components/recurring-list";
import {
  CountChip,
  CountChipSkeleton,
  JumpLink,
  ReviewCell,
  ReviewGrid,
  ReviewStatus,
  StatusPiece,
} from "@gousset/ui/components/review-layout";
import { ReviewLines, ReviewLinesSkeleton } from "@gousset/ui/components/review-lines";
import { SpendingChart, SpendingChartSkeleton } from "@gousset/ui/components/spending-chart";
import { Tab, Tabs, TabsList, TabsPanel } from "@gousset/ui/components/tabs";
import { ToCome, ToComeSkeleton } from "@gousset/ui/components/to-come";
import { formatMoney } from "@gousset/ui/lib/money";
import { noop, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { Suspense, useDeferredValue, useEffect, useState } from "react";

import { AppButtonLink, AppLink } from "@/components/app-link";
import { DataBlock } from "@/components/data-block";
import { MonthSwitch } from "@/components/month-switch";
import { RecurringAnswers } from "@/components/recurring-block";
import { shortDay } from "@/lib/account-day";
import { categoryPath } from "@/lib/categories";
import { loadBlocks } from "@/lib/load-blocks";
import { merchantAvatar } from "@/lib/merchant-logo";
import { monthSearch } from "@/lib/month";
import { otherCurrencyNote } from "@/lib/other-currency";
import { debtChangeNote, valueChangeNote } from "@/lib/value-change";
import { monthQueries } from "@/queries/month";
import { reviewQueries } from "@/queries/review";
import { subjectQueries } from "@/queries/subjects";

/** Rows shown before "+ N more": the skeletons have exactly as many. */
const SPENDING_ROWS = 5;

/** The lines to review the month lists at most (`LINES_TO_REVIEW_SHOWN` in @gousset/core). */
const LINES_TO_REVIEW = 3;

const TO_REVIEW = "to-review";

/** The id of the merchants' row of none, which has no merchant's id. */
const NO_MERCHANT = "no-merchant";

const FLAG_ICONS = {
  drift: "warning",
  "price-rise": "up",
  stopped: "error",
  late: "late",
  changed: "warning",
  expiring: "expiring",
  "not-imported": "import",
} satisfies { [Kind in MonthFlag["kind"]]: IconName };

const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);

// The formatters, one per language, built once when the module loads: building one is slow, and a
// render may need many.
const plurals = {
  en: new Intl.PluralRules("en"),
  fr: new Intl.PluralRules("fr"),
} satisfies { [Language in Locale]: Intl.PluralRules };

const numbers = {
  en: new Intl.NumberFormat("en"),
  fr: new Intl.NumberFormat("fr"),
} satisfies { [Language in Locale]: Intl.NumberFormat };

const lists = {
  en: new Intl.ListFormat("en", { type: "conjunction" }),
  fr: new Intl.ListFormat("fr", { type: "conjunction" }),
} satisfies { [Language in Locale]: Intl.ListFormat };

const monthNames = {
  en: new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }),
  fr: new Intl.DateTimeFormat("fr", { month: "long", timeZone: "UTC" }),
} satisfies { [Language in Locale]: Intl.DateTimeFormat };

const isOne = (count: number, locale: Locale) => plurals[locale].select(count) === "one";

/** "October", "octobre": a month `YYYY-MM` by its name, in the page's language. */
const monthName = (month: string, locale: Locale) =>
  monthNames[locale].format(dateOf(`${month}-01`));

/**
 * What a month under way is held against (#492): its words say as many days of the others, the
 * headline's and each spending row's (#499). A month over is held against whole months.
 */
function comparedWords(partial: MonthReview["summary"]["partial"], locale: Locale) {
  if (partial === null) {
    return {
      lead: undefined,
      average: m.reviewAverageReference(),
      month: (month: string) => month,
    };
  }

  const days = { days: partial.day };

  return isOne(partial.day, locale)
    ? {
        lead: m.reviewSpendingSoFarOne(),
        average: m.reviewAverageReferenceSoFarOne(),
        month: (month: string) => m.reviewMonthReferenceSoFarOne({ month }),
      }
    : {
        lead: m.reviewSpendingSoFarOther(days),
        average: m.reviewAverageReferenceSoFarOther(days),
        month: (month: string) => m.reviewMonthReferenceSoFarOther({ month, ...days }),
      };
}

/** The month a review opens on: the address's, never one to come; today's when it names none. */
const monthShown = (asked: string | undefined, currentMonth: string) =>
  asked === undefined || asked > currentMonth ? currentMonth : asked;

export const Route = createFileRoute("/_authed/")({
  validateSearch: monthSearch,
  loaderDeps: ({ search }) => ({ month: search.month }),
  loader: async ({ context: { queryClient, currentMonth }, deps }) => {
    const month = monthShown(deps.month, currentMonth);

    // On the server the page waits, so that it is drawn filled; in the browser each block waits
    // in its own skeleton, unless the month came with a preload.
    await loadBlocks([
      queryClient.ensureQueryData(reviewQueries.startingPoints()).then(noop),
      queryClient.ensureQueryData(monthQueries.review(month)).then(noop),
    ]);

    return { month };
  },
  component: Review,
});

/**
 * The monthly review, the home (docs/wireframes, screens 1 and 11, #32): the user's own month, in
 * their currency; a user with no line at all is led to the first import instead.
 */
function Review() {
  const navigate = Route.useNavigate();
  const router = useRouter();
  const { month } = Route.useLoaderData();
  const { currentMonth } = Route.useRouteContext();
  // Changing month keeps the month on screen until the next one has its data; then the bars and
  // amounts move to their new values.
  const shown = useDeferredValue(month);
  const { data: counts } = useQuery(reviewQueries.startingPoints());
  // Unknown while it loads: the block is there, with its skeleton, until the month has no line.
  const linesToReview = useQuery(monthQueries.review(shown)).data?.review.linesToReview.count;
  const locale = getLocale();

  // The months a press away are loaded before the press.
  useEffect(() => {
    for (const next of [addMonths(month, -1), addMonths(month, 1)]) {
      if (next <= currentMonth) {
        void router.preloadRoute({ to: "/", search: { month: next } });
      }
    }
  }, [month, currentMonth, router]);

  if (counts !== undefined && counts.lines + counts.toReview === 0) {
    return <FirstImport />;
  }

  return (
    <Page
      title={m.reviewTitle()}
      month={
        <MonthSwitch
          month={shown}
          currentMonth={currentMonth}
          onChange={(next) => void navigate({ search: { month: next } })}
        />
      }
    >
      <ReviewStatus
        status={
          <Suspense fallback={null}>
            <ImportStatus month={shown} />
          </Suspense>
        }
      />
      <DataBlock title={m.reviewSummaryTitle()} skeleton={<MonthBarSkeleton />} resetKey={shown}>
        <Summary month={shown} />
      </DataBlock>
      <ReviewGrid>
        <ReviewCell column="main">
          <DataBlock
            title={m.reviewSpendingTitle()}
            skeleton={<BreakdownSkeleton rows={SPENDING_ROWS} more />}
            resetKey={shown}
          >
            <Spending month={shown} />
          </DataBlock>
        </ReviewCell>
        <ReviewCell column="side">
          <DataBlock
            title={m.reviewMovementsTitle()}
            aside={m.reviewMovementsAside()}
            foldOnPhone
            skeleton={<MovementListSkeleton />}
            resetKey={shown}
          >
            <Movements month={shown} />
          </DataBlock>
        </ReviewCell>
        {linesToReview === 0 ? null : (
          <ReviewCell column="main" lastOnPhone>
            <DataBlock
              title={m.reviewToReviewTitle()}
              anchor={TO_REVIEW}
              badge={
                linesToReview === undefined ? (
                  <CountChipSkeleton />
                ) : (
                  <CountChip>
                    <Count value={linesToReview} locale={locale} />
                  </CountChip>
                )
              }
              foldOnPhone
              skeleton={<ReviewLinesSkeleton rows={LINES_TO_REVIEW} more readOnly />}
              resetKey={shown}
            >
              <ToReview month={shown} />
            </DataBlock>
          </ReviewCell>
        )}
        <ReviewCell column="side">
          <DataBlock
            title={m.reviewToComeTitle()}
            foldOnPhone
            skeleton={<ToComeSkeleton />}
            resetKey={shown}
          >
            <StillToCome month={shown} />
          </DataBlock>
          <DataBlock
            title={m.reviewFlagsTitle()}
            foldOnPhone
            skeleton={<FlagListSkeleton />}
            resetKey={shown}
          >
            <Flags month={shown} />
          </DataBlock>
          <DataBlock
            title={m.reviewCalendarTitle()}
            foldOnPhone
            skeleton={<FlagListSkeleton rows={3} />}
            resetKey={shown}
          >
            {/* Another month starts on its own month again. */}
            <Calendar key={shown} month={shown} currentMonth={currentMonth} />
          </DataBlock>
          <DataBlock
            title={m.reviewRecurringTitle()}
            foldOnPhone
            skeleton={<RecurringListSkeleton />}
            resetKey={shown}
          >
            {/* Another month's rows are its own: none folds away from the month before. */}
            <Recurring key={shown} month={shown} />
          </DataBlock>
        </ReviewCell>
      </ReviewGrid>
    </Page>
  );
}

/** A user with no line at all: one empty state that leads to the first import, not a page of zeros. */
function FirstImport() {
  return (
    <Page title={m.reviewTitle()}>
      <ScreenBlock>
        <EmptyState
          icon="import"
          title={m.reviewEmptyTitle()}
          description={m.reviewEmptyDescription()}
          links={
            <>
              <AppButtonLink to="/import">{m.reviewEmptyImport()}</AppButtonLink>
              <AppButtonLink to="/accounts" variant="secondary">
                {m.navAccounts()}
              </AppButtonLink>
            </>
          }
        />
      </ScreenBlock>
    </Page>
  );
}

/** The month's review, as every block reads it: one query, filled on the first paint. */
function useMonthReview(month: string): MonthReview {
  return useSuspenseQuery(monthQueries.review(month)).data.review;
}

function useCalendar(month: string): SubscriptionCalendar {
  return useSuspenseQuery(monthQueries.review(month)).data.calendar;
}

/** The month's planned payments (#281): their occurrences, what is still to come, their flags. */
function usePlanned(month: string): PlannedInMonth {
  return useSuspenseQuery(monthQueries.review(month)).data.plannedMonth;
}

/** The state line: how far the statements go, and the link down to the lines to review. */
function ImportStatus({ month }: { month: string }) {
  const locale = getLocale();
  const { importState, linesToReview, today } = useMonthReview(month);
  const number = numbers[locale];

  const counts = {
    imported: number.format(importState.imported),
    accounts: number.format(importState.accounts),
  };

  const count = { count: number.format(linesToReview.count) };

  return (
    <>
      {importState.accounts === 0 ? null : (
        <StatusPiece>
          {isOne(importState.accounts, locale)
            ? m.reviewImportedOne(counts)
            : m.reviewImportedOther(counts)}
        </StatusPiece>
      )}
      {importState.partial.map((partial) =>
        partial.reached === null ? null : (
          <StatusPiece key={partial.accountId}>
            {m.reviewImportedUpTo({
              account: partial.account,
              day: shortDay(partial.reached, locale, today),
            })}
          </StatusPiece>
        ),
      )}
      {linesToReview.count === 0 ? null : (
        <StatusPiece>
          <JumpLink to={TO_REVIEW}>
            {isOne(linesToReview.count, locale)
              ? m.reviewLinesToReviewOne(count)
              : m.reviewLinesToReviewOther(count)}
          </JumpLink>
        </StatusPiece>
      )}
    </>
  );
}

function Summary({ month }: { month: string }) {
  const locale = getLocale();
  const { summary } = useMonthReview(month);
  const comparisons: Array<DeltaListItem> = [];
  const previous = monthName(summary.previousMonth, locale);
  // A month under way is held against as many days of the others (#492), and says so.
  const words = comparedWords(summary.partial, locale);

  if (summary.averageSpent !== null) {
    comparisons.push({
      id: "average",
      label: m.reviewAverageShort(),
      value: summary.spent,
      reference: summary.averageSpent,
      referenceLabel: words.average,
    });
  }

  if (summary.previousSpent !== null) {
    comparisons.push({
      id: "previous",
      label: m.reviewMonthShort({ month: previous }),
      value: summary.spent,
      reference: summary.previousSpent,
      referenceLabel: words.month(previous),
    });
  }

  return (
    <MonthBar
      received={summary.received}
      spent={summary.spent}
      saved={summary.setAside}
      left={summary.left}
      restricted={summary.restricted.minor > 0 ? summary.restricted : undefined}
      note={
        summary.receivedFrom.length === 0
          ? undefined
          : lists[locale].format(summary.receivedFrom.map((from) => from.name))
      }
      maybeRefunds={summary.maybeRefunds}
      comparison={
        comparisons.length === 0 ? undefined : (
          <DeltaList lead={words.lead ?? m.reviewSpendingWord()} items={comparisons} />
        )
      }
      notes={[
        ...summary.valueChanges.map((change) => valueChangeNote(change, locale)),
        ...summary.debtChanges.map((change) => debtChangeNote(change, locale)),
        ...summary.elsewhere.map((other) => otherCurrencyNote(other, locale)),
      ]}
      locale={locale}
    />
  );
}

function isSpendingBy(value: string): value is DaysBy {
  return value === "category" || value === "merchant" || value === "subject";
}

function Spending({ month }: { month: string }) {
  const [by, setBy] = useState<DaysBy>("category");

  return (
    <Tabs
      value={by}
      onValueChange={(next) => {
        if (isSpendingBy(next)) {
          setBy(next);
        }
      }}
    >
      <TabsList label={m.reviewSpendingTitle()}>
        <Tab value="category">{m.reviewTabCategories()}</Tab>
        <Tab value="merchant">{m.reviewTabMerchants()}</Tab>
        <Tab value="subject">{m.reviewTabSubjects()}</Tab>
      </TabsList>
      {/* The tabs are there at once; each panel's rows wait in their own skeleton. */}
      <TabsPanel value="category">
        <Suspense fallback={<BreakdownSkeleton rows={SPENDING_ROWS} more />}>
          <CategoryRows month={month} />
        </Suspense>
      </TabsPanel>
      <TabsPanel value="merchant">
        <Suspense fallback={<BreakdownSkeleton rows={SPENDING_ROWS} more />}>
          <MerchantRows month={month} />
        </Suspense>
      </TabsPanel>
      <TabsPanel value="subject">
        <Suspense fallback={<BreakdownSkeleton rows={SPENDING_ROWS} more footnote />}>
          <SubjectRows month={month} />
        </Suspense>
      </TabsPanel>
    </Tabs>
  );
}

/** A top-level category as a row: its benchmark's mark, read as set when the user set it. */
function categoryRow(category: CategorySpending): BreakdownRow {
  const { benchmark } = category;

  return {
    id: category.id,
    name: category.name,
    icon: category.icon ?? "other",
    // Its colour, else its parent's (#205): its icon and its bar are drawn in it.
    color: category.color,
    amount: category.spent,
    benchmark:
      benchmark.mode === "none" || benchmark.amount === null ? undefined : benchmark.amount,
    benchmarkSet: benchmark.mode === "fixed",
  };
}

/** A merchant as a row, in the page's words: an intermediary said so, the row of none named. */
function merchantRow(merchant: MerchantSpending): BreakdownRow {
  const name =
    merchant.name === null
      ? m.reviewNoMerchant()
      : merchant.intermediary
        ? m.reviewViaIntermediary({ name: merchant.name })
        : merchant.name;

  // The row of none keeps the merchants' icon; a merchant shows its logo or initials (#204).
  const avatar =
    merchant.id === null || merchant.name === null || merchant.look === null
      ? undefined
      : merchantAvatar({ id: merchant.id, name: merchant.name, look: merchant.look });

  return {
    id: merchant.id ?? NO_MERCHANT,
    name,
    icon: "merchant",
    avatar,
    amount: merchant.spent,
  };
}

/** A subject as a row (#37): indented under its parent, with no benchmark. */
function subjectRow(subject: SubjectSpending): BreakdownRow {
  return {
    id: subject.id,
    name: subject.name,
    icon: "subjects",
    amount: subject.spent,
    depth: subject.depth,
  };
}

function CategoryRows({ month }: { month: string }) {
  const { categories } = useMonthReview(month);

  return (
    <SpendingRows
      month={month}
      by="category"
      rows={categories.rows.map((category) => ({ row: categoryRow(category), figures: category }))}
    />
  );
}

function MerchantRows({ month }: { month: string }) {
  const { merchants } = useMonthReview(month);

  return (
    <SpendingRows
      month={month}
      by="merchant"
      rows={merchants.rows.map((merchant) => ({ row: merchantRow(merchant), figures: merchant }))}
    />
  );
}

/**
 * The month by subject (#37), in tree order: an expense counts whole in each of its subjects and
 * once in a parent, so the rows never add up, which a line under them says. With none, a way to
 * the subjects.
 */
function SubjectRows({ month }: { month: string }) {
  const { subjects } = useMonthReview(month);
  const { data: list } = useSuspenseQuery(subjectQueries.list());

  if (subjects.rows.length === 0) {
    const none = list.subjects.length === 0;

    return (
      <EmptyState
        size="compact"
        icon="subjects"
        title={none ? m.reviewSubjectsNoneTitle() : m.reviewSubjectsEmpty()}
        description={none ? m.reviewSubjectsNoneDescription() : undefined}
        links={
          <AppButtonLink to="/subjects" variant="secondary" size="sm">
            {m.navSubjects()}
          </AppButtonLink>
        }
      />
    );
  }

  return (
    <SpendingRows
      month={month}
      by="subject"
      rows={subjects.rows.map((subject) => ({ row: subjectRow(subject), figures: subject }))}
      footnote={m.reviewSubjectsNote()}
    />
  );
}

/** A row of "where the money goes", with what its detail holds it against. */
type SpendingEntry = {
  row: BreakdownRow;
  figures: { readonly average: Money | null; readonly previous: Money | null };
};

function SpendingRows({
  month,
  by,
  rows,
  footnote,
}: {
  month: string;
  by: DaysBy;
  rows: ReadonlyArray<SpendingEntry>;
  /** A last grey line under the rows. */
  footnote?: string;
}) {
  const locale = getLocale();
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const entry = rows.find((candidate) => candidate.row.id === open);
  const previous = monthName(addMonths(month, -1), locale);
  const words = comparedWords(useMonthReview(month).summary.partial, locale);

  const comparisons = (figures: SpendingEntry["figures"]) => {
    const against: Array<BreakdownComparison> = [];

    if (figures.average !== null) {
      against.push({
        id: "average",
        label: m.reviewAverage(),
        reference: figures.average,
        referenceLabel: words.average,
      });
    }

    if (figures.previous !== null) {
      against.push({
        id: "previous",
        label: previous.charAt(0).toLocaleUpperCase(locale) + previous.slice(1),
        reference: figures.previous,
        referenceLabel: words.month(previous),
      });
    }

    return against;
  };

  const against = entry === undefined ? [] : comparisons(entry.figures);

  return (
    <Breakdown
      rows={rows.map((each) => each.row)}
      limit={all ? undefined : SPENDING_ROWS}
      onMore={() => setAll(true)}
      onSelect={setOpen}
      selectedId={entry === undefined ? null : entry.row.id}
      onClose={() => setOpen(null)}
      detail={
        entry === undefined ? null : (
          <BreakdownFigures
            value={entry.row.amount}
            comparisons={against}
            label={m.reviewFiguresLabel({ name: entry.row.name })}
            lead={against.length === 0 ? undefined : words.lead}
            locale={locale}
          >
            <Suspense fallback={<SpendingChartSkeleton />}>
              <RowChart
                month={month}
                by={by}
                id={entry.row.id === NO_MERCHANT ? null : entry.row.id}
                name={entry.row.name}
              />
            </Suspense>
            {by === "subject" ? (
              <AppLink to="/operations" search={{ subject: entry.row.id, month }}>
                {m.reviewSubjectOperations()}
              </AppLink>
            ) : null}
          </BreakdownFigures>
        )
      }
      emptyText={m.reviewSpendingEmpty()}
      footnote={footnote}
      locale={locale}
    />
  );
}

function RowChart({
  month,
  by,
  id,
  name,
}: {
  month: string;
  by: DaysBy;
  id: string | null;
  name: string;
}) {
  const locale = getLocale();
  const { data } = useSuspenseQuery(monthQueries.spendingDays(month, by, id));
  const current = monthName(month, locale);
  const previous = monthName(addMonths(month, -1), locale);

  return (
    <SpendingChart
      days={data.days.map((day) => ({ ...day, date: dateOf(day.date) }))}
      currency={data.currency}
      label={m.reviewSpendingChart({ name, month: current, previous })}
      currentLabel={current}
      previousLabel={previous}
    />
  );
}

function Movements({ month }: { month: string }) {
  const locale = getLocale();
  const { movements, today } = useMonthReview(month);

  return (
    <Folded
      title={m.reviewMovementsTitle()}
      summary={<Count value={movements.movements.length} locale={locale} />}
    >
      <MovementList
        movements={movements.movements.map((movement, index) => ({
          id: `${movement.day}-${String(index)}`,
          from: movementFrom(movement, locale, today),
          to: movement.to,
          note: movementNote(movement),
          amount: movement.amount,
          maybeRefund: movement.kind === "maybe-refund",
        }))}
        label={m.reviewMovementsTitle()}
        emptyText={m.reviewMovementsEmpty()}
        locale={locale}
      />
    </Folded>
  );
}

/**
 * Where a movement came from: who paid, or the account it left. A balance noted on an investment
 * account (#270) or a loan (#285) says what it is instead: no one paid it.
 */
function movementFrom(movement: Movement, locale: Locale, today: string): string {
  switch (movement.kind) {
    case "value":
      return m.reviewMovementValueNoted({ day: shortDay(movement.day, locale, today) });
    case "debt":
      return m.reviewMovementBalanceNoted({ day: shortDay(movement.day, locale, today) });
    case "income":
    case "maybe-refund":
    case "transfer":
    case "payback":
      return movement.from;
  }
}

/**
 * What a movement is, after its accounts: an income's category, the subject a payback pays back
 * (#217: "pays back Lyon trip", never income), nothing for a transfer, a maybe refund (#208) nor a
 * change in value or in debt (#270, #285).
 */
function movementNote(movement: Movement): string | undefined {
  switch (movement.kind) {
    case "income":
    case "maybe-refund":
    case "transfer":
    case "value":
    case "debt":
      return movement.note ?? undefined;
    case "payback":
      return m.reviewMovementPaysBack({ subject: movement.subject?.name ?? movement.note ?? "" });
  }
}

/** A flag as the page says it: its key, its icon and its sentence. */
function flagRow(flag: MonthFlag, locale: Locale, today: string) {
  const exact = (value: Money) => formatMoney(value, { locale });
  const whole = (value: Money) => formatMoney(value, { locale, whole: true });
  const day = (value: string) => shortDay(value, locale, today);

  switch (flag.kind) {
    case "drift": {
      return {
        id: `${flag.kind}-${flag.categoryId}`,
        icon: FLAG_ICONS[flag.kind],
        text: m.reviewFlagDrift({
          name: flag.name,
          spent: whole(flag.spent),
          benchmark: whole(flag.benchmark),
        }),
      };
    }

    case "price-rise": {
      return {
        id: `${flag.kind}-${flag.subscriptionId}`,
        icon: FLAG_ICONS[flag.kind],
        avatar: merchantAvatar({ id: flag.merchantId, name: flag.merchant, look: flag.look }),
        text: m.reviewFlagPriceRise({
          merchant: flag.merchant,
          from: exact(flag.from),
          to: exact(flag.to),
        }),
      };
    }

    case "stopped": {
      return {
        id: `${flag.kind}-${flag.subscriptionId}`,
        icon: FLAG_ICONS[flag.kind],
        avatar: merchantAvatar({ id: flag.merchantId, name: flag.merchant, look: flag.look }),
        text: m.reviewFlagStopped({
          merchant: flag.merchant,
          day: day(flag.expectedOn),
          amount: exact(flag.last),
          last: day(flag.lastOn),
        }),
      };
    }

    case "late": {
      return {
        id: `${flag.kind}-${flag.occurrenceId}`,
        icon: FLAG_ICONS[flag.kind],
        text: m.reviewFlagLate({
          name: flag.name,
          amount: exact(flag.amount),
          day: day(flag.dueOn),
        }),
      };
    }

    case "changed": {
      return {
        id: `${flag.kind}-${flag.occurrenceId}`,
        icon: FLAG_ICONS[flag.kind],
        text: m.reviewFlagChanged({
          name: flag.name,
          paid: exact(flag.paid),
          day: day(flag.paidOn),
          planned: exact(flag.planned),
          difference: formatMoney(flag.difference, { locale, sign: "always" }),
        }),
      };
    }

    case "expiring": {
      return {
        id: `${flag.kind}-${flag.accountId}-${flag.day}`,
        icon: FLAG_ICONS[flag.kind],
        text: m.reviewFlagExpiring({
          amount: exact(flag.amount),
          account: flag.account,
          day: day(flag.day),
        }),
      };
    }

    case "not-imported": {
      return {
        id: `${flag.kind}-${flag.accountId}`,
        icon: FLAG_ICONS[flag.kind],
        text:
          flag.reached === null
            ? m.reviewFlagImportedNone({ account: flag.account })
            : m.reviewFlagImportedUpTo({ account: flag.account, day: day(flag.reached) }),
      };
    }
  }
}

/**
 * What the planned payments still bring or take this month (#281), and each account's expected end
 * of month in today's month; the other currencies apart, never converted.
 */
function StillToCome({ month }: { month: string }) {
  const locale = getLocale();
  const { toCome, occurrences } = usePlanned(month);
  const exact = (value: Money) => formatMoney(value, { locale });

  const coming = occurrences.filter(
    (each) => each.state === "to_come" && each.dueOn.startsWith(`${month}-`),
  );

  return (
    <Folded title={m.reviewToComeTitle()} summary={<Count value={coming.length} locale={locale} />}>
      <ToCome
        incomes={toCome.incomes}
        expenses={toCome.expenses}
        accounts={toCome.accounts.map((each) => ({
          id: each.accountId,
          name: each.account,
          balance: each.balance,
          expected: each.expected,
        }))}
        notes={toCome.elsewhere.map((each) =>
          m.reviewToComeElsewhere({
            currency: each.currency,
            incomes: exact(each.incomes),
            expenses: exact(each.expenses),
          }),
        )}
        emptyText={m.reviewToComeEmpty()}
        locale={locale}
      />
    </Folded>
  );
}

function Flags({ month }: { month: string }) {
  const locale = getLocale();
  const review = useMonthReview(month);
  const { today } = review;
  // The late planned payments and the amounts changed, after the subscriptions' (#281).
  const flags = withPlannedFlags(review.flags, usePlanned(month).flags);

  return (
    <Folded
      title={m.reviewFlagsTitle()}
      summary={<Count value={flags.flags.length} locale={locale} />}
    >
      <FlagList
        flags={flags.flags.map((flag) => flagRow(flag, locale, today))}
        label={m.reviewFlagsTitle()}
        emptyText={m.reviewFlagsEmpty()}
      />
    </Folded>
  );
}

/** A day of the calendar as the component draws it: a subscription with its merchant's face. */
function calendarItem(item: SubscriptionCalendar["items"][number]): RecurringItem {
  return {
    id: item.id,
    day: item.day,
    kind: item.kind,
    name: item.name,
    amount: item.amount,
    priceRise: item.kind === "expiring" ? null : item.priceRise,
    avatar:
      item.kind === "expiring"
        ? undefined
        : merchantAvatar({ id: item.merchantId, name: item.name, look: item.look }),
  };
}

/** The calendar's kind of a planned occurrence; a skipped or paused one is not drawn. */
function plannedKind(occurrence: MonthOccurrence): RecurringItem["kind"] | null {
  switch (occurrence.state) {
    case "to_come":
      return "planned";
    case "late":
      return "late";
    case "paid":
      return "paid";
    case "changed":
      return "changed";
    case "skipped":
    case "paused":
      return null;
  }
}

/**
 * A planned occurrence as the calendar draws it (#281): on its due day, at what paid it once paid,
 * else at what is planned. A subscription made planned is no detected one any more (its lines pay
 * the planned occurrences, #280), so it is drawn once.
 */
function plannedItem(occurrence: MonthOccurrence): ReadonlyArray<RecurringItem> {
  const kind = plannedKind(occurrence);

  if (kind === null) {
    return [];
  }

  return [
    {
      id: occurrence.id,
      day: occurrence.dueOn,
      kind,
      name: occurrence.name,
      amount: occurrence.paidBy?.amount ?? occurrence.amount,
      priceRise: null,
      planned: kind === "changed" ? { minor: occurrence.amount.minor } : undefined,
      income: occurrence.kind === "income",
    },
  ];
}

/**
 * The recurring payments of the month and the next (#34), read only, with the planned payments'
 * occurrences (#281). In today's month it moves to the next one; a past month's is only named.
 */
function Calendar({ month, currentMonth }: { month: string; currentMonth: string }) {
  const locale = getLocale();
  const calendar = useCalendar(month);
  const { today } = useMonthReview(month);
  // Today's month may move on to the next one, which the calendar holds too.
  const [next, setNext] = useState(false);
  const shownMonth = next ? addMonths(month, 1) : month;
  const planned = usePlanned(month);

  const items = [
    ...calendar.items.map(calendarItem),
    ...planned.occurrences.flatMap(plannedItem),
  ].toSorted((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name));

  const inMonth = items.filter((item) => item.day.startsWith(`${shownMonth}-`));

  return (
    <Folded
      title={m.reviewCalendarTitle()}
      summary={<Count value={inMonth.length} locale={locale} />}
    >
      <RecurringCalendar
        month={shownMonth}
        today={today}
        items={items}
        defaultView="agenda"
        onMonthChange={month === currentMonth ? (chosen) => setNext(chosen !== month) : undefined}
      />
    </Folded>
  );
}

/**
 * The month's subscriptions and instalment plans (#324), each answered from its menu: no
 * subscription, paid in instalments, no plan, the answer taken back, made planned (#280); and the
 * planned expenses beside them.
 */
function Recurring({ month }: { month: string }) {
  const locale = getLocale();
  const read = useSuspenseQuery(monthQueries.review(month)).data;
  const { subscriptions, planned, mostInstalments: most } = read;
  const { today } = useMonthReview(month);
  const { recurring, stopped, instalments } = subscriptions;
  const count = recurring.length + stopped.length + planned.length + instalments.length;

  return (
    <Folded title={m.reviewRecurringTitle()} summary={<Count value={count} locale={locale} />}>
      <RecurringAnswers
        read={subscriptions}
        planned={planned}
        today={today}
        locale={locale}
        most={most}
      />
    </Folded>
  );
}

function ToReview({ month }: { month: string }) {
  const locale = getLocale();
  const { linesToReview, today } = useMonthReview(month);

  return (
    <Folded
      title={m.reviewToReviewTitle()}
      summary={<Count value={linesToReview.count} locale={locale} />}
    >
      <ReviewLines
        lines={linesToReview.lines.map((line) => ({
          id: line.id,
          label: line.label,
          merchant: line.merchant?.name,
          // Maybe a refund (#208) is no income of its category until answered.
          title:
            line.category === null || line.maybeRefund ? line.label : categoryPath(line.category),
          tags: [line.account.name, shortDay(line.day, locale, today)],
          amount: line.amount,
          maybeRefund: line.maybeRefund,
          refundsWith: line.refundsWith,
        }))}
        footer={
          <AppLink to="/operations" search={{ review: true, month }}>
            {m.reviewToReviewLink()}
          </AppLink>
        }
        label={m.reviewToReviewTitle()}
        locale={locale}
      />
    </Folded>
  );
}
