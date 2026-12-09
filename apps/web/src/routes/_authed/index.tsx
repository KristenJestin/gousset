import type {
  CategorySpending,
  ComingPayment,
  DaysBy,
  ImportState,
  MerchantSpending,
  MissedPayment,
  Money,
  MonthReview,
  Movement,
  PaidPayment,
  StillToCome,
  SubjectSpending,
} from "@gousset/core";
import { addMonths } from "@gousset/core/values";
import { m } from "@gousset/i18n/messages";
import { getLocale } from "@gousset/i18n/runtime";
import type { Locale } from "@gousset/i18n/runtime";
import { Count } from "@gousset/ui/components/amount";
import { Page, ScreenBlock } from "@gousset/ui/components/app-shell";
import { Breakdown, BreakdownFigures, BreakdownSkeleton } from "@gousset/ui/components/breakdown";
import type { BreakdownComparison, BreakdownRow } from "@gousset/ui/components/breakdown";
import { EmptyState } from "@gousset/ui/components/empty-state";
import { Folded } from "@gousset/ui/components/folded";
import { MonthBar, MonthBarSkeleton } from "@gousset/ui/components/month-bar";
import type { MonthPace } from "@gousset/ui/components/month-bar";
import { MovementList, MovementListSkeleton } from "@gousset/ui/components/movement-list";
import {
  CountChip,
  CountChipSkeleton,
  ReviewCell,
  ReviewColumn,
  ReviewGrid,
  ReviewStatus,
} from "@gousset/ui/components/review-layout";
import { ReviewLines, ReviewLinesSkeleton } from "@gousset/ui/components/review-lines";
import { SpendingChart, SpendingChartSkeleton } from "@gousset/ui/components/spending-chart";
import { Tab, Tabs, TabsList, TabsPanel } from "@gousset/ui/components/tabs";
import { ToCome, ToComeSkeleton } from "@gousset/ui/components/to-come";
import type { ToComeRole, ToComeRow } from "@gousset/ui/components/to-come";
import { formatMoney } from "@gousset/ui/lib/money";
import { noop, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { Suspense, useDeferredValue, useEffect, useState } from "react";

import { AppButtonLink, AppLink } from "@/components/app-link";
import { DataBlock } from "@/components/data-block";
import { MonthSwitch } from "@/components/month-switch";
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

/** Merchants' and subjects' rows shown before "+ N more": the skeletons have exactly as many. */
const SPENDING_ROWS = 5;

/** The lines to review the month lists at most (`LINES_TO_REVIEW_SHOWN` in @gousset/core). */
const LINES_TO_REVIEW = 3;

/** How many payments paid this month the folded line names. */
const PAID_NAMED = 3;

/** The id of the merchants' row of none, which has no merchant's id. */
const NO_MERCHANT = "no-merchant";

const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);

// The formatters, one per language, built once when the module loads: building one is slow, and a
// render may need many.
const plurals = {
  en: new Intl.PluralRules("en"),
  fr: new Intl.PluralRules("fr"),
} satisfies { [Language in Locale]: Intl.PluralRules };

const ordinals = {
  en: new Intl.PluralRules("en", { type: "ordinal" }),
  fr: new Intl.PluralRules("fr", { type: "ordinal" }),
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

/** English ordinals' endings, by the ordinal rule's category. */
const ENGLISH_ENDINGS = { one: "st", two: "nd", few: "rd", other: "th", zero: "th", many: "th" };

const isOne = (count: number, locale: Locale) => plurals[locale].select(count) === "one";

/** "October", "octobre": a month `YYYY-MM` by its name, in the page's language. */
const monthName = (month: string, locale: Locale) =>
  monthNames[locale].format(dateOf(`${month}-01`));

/** A month's name at a title's start: "Octobre" in French too. */
const capitalised = (text: string, locale: Locale) =>
  text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);

/** A day of the month as the pace says it: "7th" in English, "7" in French ("1er" for the first). */
function ordinalDay(day: number, locale: Locale): string {
  if (locale === "fr") {
    return ordinals.fr.select(day) === "one" ? `${String(day)}er` : String(day);
  }

  return `${String(day)}${ENGLISH_ENDINGS[ordinals.en.select(day)]}`;
}

/** The last day of `month` (`YYYY-MM`). */
function lastDayOf(month: string): string {
  const [year = 0, number = 1] = month.split("-").map(Number);
  const day = new Date(Date.UTC(year, number, 0)).getUTCDate();

  return `${month}-${String(day).padStart(2, "0")}`;
}

/**
 * What a row's detail holds a month under way against (#492): its words say as many days of the
 * others (#499). A month over is held against whole months.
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
 * The monthly review, the home (#508, docs/prototypes/1.0/01-overview.html): one status line,
 * the month across the page, then two columns of matching weight: to review and where the money
 * went; still to come (today's month) and money in. On a phone one column: the month, to
 * review, still to come, where the money went, money in, only the last folded. A user with no line
 * at all is led to the first import instead.
 *
 * Each warning stands beside what it is about (#515): a payment late, stopped, of another amount
 * or at a risen price on its row of still to come, which a month over keeps as "Due and paid" when
 * it has one; a benefit credit that expires in the status line.
 *
 * Motion: as before, nothing new: a month change rolls the figures and moves the bars (200 ms,
 * ease-out); each cut under reduced motion.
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
  const read = useQuery(monthQueries.review(shown)).data;
  const linesToReview = read?.review.linesToReview.count;

  // A month over has nothing still to come; its block stays only for what there is to heed.
  const warned =
    read !== undefined &&
    (read.toCome.missed.length > 0 || read.toCome.paid.some((each) => each.warning !== null));

  const locale = getLocale();
  const current = shown === currentMonth;
  const name = monthName(shown, locale);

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
      <Suspense fallback={<ReviewStatus />}>
        <StatusLine month={shown} />
      </Suspense>
      <DataBlock
        title={
          current
            ? m.reviewMonthSoFar({ month: capitalised(name, locale) })
            : capitalised(name, locale)
        }
        aside={
          <Suspense fallback={null}>
            <DaysGone month={shown} />
          </Suspense>
        }
        skeleton={<MonthBarSkeleton />}
        resetKey={shown}
      >
        <Summary month={shown} />
      </DataBlock>
      <ReviewGrid>
        <ReviewColumn column="main">
          {linesToReview === 0 ? null : (
            <ReviewCell order={1}>
              <DataBlock
                title={m.reviewToReviewTitle()}
                badge={
                  linesToReview === undefined ? (
                    <CountChipSkeleton />
                  ) : (
                    <CountChip>
                      <Count value={linesToReview} locale={locale} />
                    </CountChip>
                  )
                }
                aside={m.reviewToReviewAside({ month: name })}
                skeleton={<ReviewLinesSkeleton rows={LINES_TO_REVIEW} more readOnly />}
                resetKey={shown}
              >
                <ToReview month={shown} />
              </DataBlock>
            </ReviewCell>
          )}
          <ReviewCell order={3}>
            <DataBlock
              title={m.reviewSpendingTitle()}
              skeleton={<BreakdownSkeleton rows={SPENDING_ROWS} benchmarks />}
              resetKey={shown}
            >
              <Spending month={shown} />
            </DataBlock>
          </ReviewCell>
        </ReviewColumn>
        <ReviewColumn column="side">
          {current ? (
            <ReviewCell order={2}>
              <DataBlock
                title={m.reviewToComeTitle()}
                aside={
                  <Suspense fallback={null}>
                    <ToComeUntil month={shown} />
                  </Suspense>
                }
                skeleton={<ToComeSkeleton />}
                resetKey={shown}
              >
                <StillToComeBlock month={shown} />
              </DataBlock>
            </ReviewCell>
          ) : warned ? (
            <ReviewCell order={2}>
              <DataBlock
                title={m.reviewDueAndPaid()}
                skeleton={<ToComeSkeleton />}
                resetKey={shown}
              >
                <DueAndPaidBlock month={shown} />
              </DataBlock>
            </ReviewCell>
          ) : null}
          <ReviewCell order={4}>
            <DataBlock
              title={m.reviewMoneyInTitle()}
              aside={m.reviewMoneyInAside()}
              foldOnPhone
              skeleton={<MovementListSkeleton rows={2} />}
              resetKey={shown}
            >
              <MoneyIn month={shown} />
            </DataBlock>
          </ReviewCell>
        </ReviewColumn>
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
          icon="review"
          title={m.reviewEmptyTitle()}
          description={m.reviewEmptyDescription()}
          steps={[
            { title: m.reviewEmptyStepAccounts(), description: m.reviewEmptyStepAccountsHint() },
            { title: m.reviewEmptyStepImport(), description: m.reviewEmptyStepImportHint() },
            { title: m.reviewEmptyStepReview(), description: m.reviewEmptyStepReviewHint() },
          ]}
          links={
            <>
              <AppButtonLink to="/import" icon="import">
                {m.reviewEmptyImport()}
              </AppButtonLink>
              <AppButtonLink to="/accounts" variant="secondary">
                {m.reviewEmptyAddAccount()}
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

/** What is still to come in the month (#508), and what is left after it. */
function useToCome(month: string): StillToCome {
  return useSuspenseQuery(monthQueries.review(month)).data.toCome;
}

/**
 * Which statements are behind, by the day they reach, the latest first: "Deferred card to Dec 6,
 * Livret A and Northbank PEA to Nov 30"; those with none imported last.
 */
function behindWords(state: ImportState, locale: Locale, today: string): string | undefined {
  const byDay = new Map<string | null, Array<string>>();

  for (const each of state.partial) {
    byDay.set(each.reached, [...(byDay.get(each.reached) ?? []), each.account]);
  }

  const groups = [...byDay].toSorted(([a], [b]) => {
    if (a === null || b === null) {
      return a === null ? 1 : -1;
    }

    return b.localeCompare(a);
  });

  const words = groups.map(([day, accounts]) => {
    const names = lists[locale].format(accounts);

    return day === null
      ? m.reviewImportedNone({ accounts: names })
      : m.reviewImportedGroupTo({ accounts: names, day: shortDay(day, locale, today) });
  });

  return words.length === 0 ? undefined : words.join(", ");
}

/** "€42.00 on MealCard expires Dec 31": each benefit credit the month flags. */
function expiringWords(
  flags: MonthReview["flags"]["flags"],
  locale: Locale,
  today: string,
): ReadonlyArray<string> {
  return flags.flatMap((flag) => {
    if (flag.kind !== "expiring") {
      return [];
    }

    const words = {
      amount: formatMoney(flag.amount, { locale }),
      account: flag.account,
      day: shortDay(flag.day, locale, today),
    };

    return [flag.day < today ? m.reviewWarnExpired(words) : m.reviewWarnExpires(words)];
  });
}

/**
 * The status line (#508, decision 1): the day, and how far the statements go, said once; a closed
 * account and a loan kept by its schedule expect none, so are not counted. Beside it, the benefit
 * credits that expire this month or the next with money left on them (#515).
 */
function StatusLine({ month }: { month: string }) {
  const locale = getLocale();
  const { importState, summary, today, flags } = useMonthReview(month);
  const number = numbers[locale];

  const counts = {
    imported: number.format(importState.imported),
    accounts: number.format(importState.accounts),
    day: shortDay(importState.expected, locale, today),
  };

  return (
    <ReviewStatus
      day={
        summary.partial === null
          ? undefined
          : m.reviewDayOf({
              day: number.format(summary.partial.day),
              days: number.format(summary.partial.days),
            })
      }
      imports={
        importState.accounts === 0
          ? undefined
          : {
              text: isOne(importState.accounts, locale)
                ? m.reviewImportedToOne(counts)
                : m.reviewImportedToOther(counts),
              behind: importState.imported < importState.accounts,
              rest: behindWords(importState, locale, today),
            }
      }
      warnings={expiringWords(flags.flags, locale, today)}
      action={<AppLink to="/import">{m.reviewImportLink()}</AppLink>}
    />
  );
}

/** The month block's aside in a month under way: "7 of 31 days". */
function DaysGone({ month }: { month: string }) {
  const locale = getLocale();
  const { partial } = useMonthReview(month).summary;

  return partial === null
    ? null
    : m.reviewDaysGone({
        day: numbers[locale].format(partial.day),
        days: numbers[locale].format(partial.days),
      });
}

/** Still to come's aside: "until Dec 31". */
function ToComeUntil({ month }: { month: string }) {
  const locale = getLocale();
  const { today } = useMonthReview(month);

  return m.reviewToComeUntil({ day: shortDay(lastDayOf(month), locale, today) });
}

/**
 * The pace (#508, decision 3): a month under way against the same days of the others, in words;
 * a month over against the whole months' average. No percentage, no colour.
 */
function paceOf(summary: MonthReview["summary"], locale: Locale): ReadonlyArray<MonthPace> {
  const months = { months: numbers[locale].format(summary.monthsAveraged) };

  const note = isOne(summary.monthsAveraged, locale)
    ? m.reviewPaceMonthsOne()
    : m.reviewPaceMonthsOther(months);

  if (summary.partial === null) {
    return summary.averageSpent === null
      ? []
      : [
          { id: "spent", label: m.reviewPaceSpent(), amount: summary.spent },
          { id: "usually", label: m.reviewPaceAverage(), amount: summary.averageSpent, note },
        ];
  }

  const day = { day: ordinalDay(summary.partial.day, locale) };
  const spent: MonthPace = { id: "spent", label: m.reviewPaceSpentBy(day), amount: summary.spent };

  return summary.averageSpent === null
    ? [spent]
    : [
        spent,
        {
          id: "usually",
          label: m.reviewPaceUsuallyBy(day),
          amount: summary.averageSpent,
          note,
        },
      ];
}

/** "left once €470.91 is spent and €1,196.86 set aside", "and €500.00 received" when some is. */
function afterPlannedNote(toCome: StillToCome, locale: Locale): string {
  const exact = (value: Money) => formatMoney(value, { locale });
  const amounts = { spent: exact(toCome.toSpend), saved: exact(toCome.toSetAside) };

  return toCome.toReceive.minor === 0
    ? m.reviewAfterPlannedNote(amounts)
    : m.reviewAfterPlannedNoteReceived({ ...amounts, received: exact(toCome.toReceive) });
}

/**
 * The restricted credits, said apart (#508, decision 4), and what benefit accounts paid, out of
 * spent (the maintainer's decision of 2026-12-08), each account a link to its page.
 */
function RestrictedWords({ summary }: { summary: MonthReview["summary"] }) {
  const locale = getLocale();

  const accounts = (
    sums: MonthReview["summary"]["paidWith"],
    words: (amount: string) => string,
    sign: "always" | "auto",
  ) =>
    sums.map((each, index) => (
      <span key={each.accountId}>
        {index === 0 ? null : ", "}
        {words(formatMoney(each.amount, { locale, sign }))}
        <AppLink to="/accounts/$accountId" params={{ accountId: each.accountId }}>
          {each.account}
        </AppLink>
      </span>
    ));

  return (
    <>
      {summary.restrictedIn.length === 0 ? null : (
        <span data-slot="month-restricted-in">
          {m.reviewRestrictedLead()}
          {accounts(
            summary.restrictedIn,
            (amount) => m.reviewRestrictedAmount({ amount }),
            "always",
          )}
          {m.reviewRestrictedTail()}
        </span>
      )}
      {summary.restrictedIn.length === 0 || summary.paidWith.length === 0 ? null : " "}
      {summary.paidWith.length === 0 ? null : (
        <span data-slot="month-paid-with">
          {m.reviewRestrictedLead()}
          {accounts(summary.paidWith, (amount) => m.reviewPaidWithAmount({ amount }), "auto")}
          {m.reviewPaidWithTail()}
        </span>
      )}
    </>
  );
}

function Summary({ month }: { month: string }) {
  const locale = getLocale();
  const { summary, today } = useMonthReview(month);
  const toCome = useToCome(month);
  const exact = (value: Money) => formatMoney(value, { locale });
  const planned = { ...toCome.toSpend, minor: toCome.toSpend.minor + toCome.toSetAside.minor };
  const pace = paceOf(summary, locale);

  return (
    <MonthBar
      received={summary.received}
      spent={summary.spent}
      saved={summary.setAside}
      left={summary.left}
      note={
        summary.receivedFrom.length === 0
          ? undefined
          : lists[locale].format(summary.receivedFrom.map((from) => from.name))
      }
      savedNote={
        toCome.toSetAside.minor === 0
          ? undefined
          : m.reviewSavedPlanned({ amount: exact(toCome.toSetAside) })
      }
      afterPlanned={
        toCome.afterPlanned === null
          ? undefined
          : { amount: toCome.afterPlanned, note: afterPlannedNote(toCome, locale) }
      }
      planned={toCome.afterPlanned === null ? undefined : planned}
      plannedLabel={m.reviewPlannedKey({ day: shortDay(lastDayOf(month), locale, today) })}
      maybeRefunds={summary.maybeRefunds}
      pace={pace.length === 0 ? undefined : pace}
      restricted={
        summary.restrictedIn.length === 0 && summary.paidWith.length === 0 ? undefined : (
          <RestrictedWords summary={summary} />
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
        <Suspense fallback={<BreakdownSkeleton rows={SPENDING_ROWS} benchmarks />}>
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

/**
 * The categories the money went to (#508, decision 6): only those with spending, all of them,
 * each with its benchmark in words; a line under them says what the bars run to.
 */
function CategoryRows({ month }: { month: string }) {
  const locale = getLocale();
  const { categories, summary } = useMonthReview(month);

  const rows = categories.rows.flatMap((category) =>
    category.spent.minor > 0 ? [{ row: categoryRow(category), figures: category }] : [],
  );

  return (
    <SpendingRows
      month={month}
      by="category"
      rows={rows}
      all
      footnote={
        rows.length === 0
          ? undefined
          : m.reviewSpendingFootnote({ amount: formatMoney(summary.spent, { locale }) })
      }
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

/** A row of "where the money went", with what its detail holds it against. */
type SpendingEntry = {
  row: BreakdownRow;
  figures: { readonly average: Money | null; readonly previous: Money | null };
};

function SpendingRows({
  month,
  by,
  rows,
  all = false,
  footnote,
}: {
  month: string;
  by: DaysBy;
  rows: ReadonlyArray<SpendingEntry>;
  /** Every row at once, never "+ N more": the categories with spending (#508). */
  all?: boolean;
  /** A last grey line under the rows. */
  footnote?: string;
}) {
  const locale = getLocale();
  const [more, setMore] = useState(false);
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
        label: capitalised(previous, locale),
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
      limit={all || more ? undefined : SPENDING_ROWS}
      onMore={() => setMore(true)}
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

/** What a payment to come will be, as its key's colour says it. */
function comingRole(payment: ComingPayment): ToComeRole {
  if (payment.kind === "income") {
    return "income";
  }

  if (payment.setAside.minor === 0) {
    return "spent";
  }

  return payment.spent.minor === 0 ? "saved" : "both";
}

/** Where a payment to be spent comes from, in words. */
function spentFrom(source: ComingPayment["source"]): string {
  switch (source) {
    case "planned":
      return m.reviewComingSpentPlanned();
    case "loan":
      return m.reviewComingSpentLoan();
    case "detected":
      return m.reviewComingSpentDetected();
  }
}

/** Under a payment's name: what it will be, and where it comes from. */
function comingSplit(payment: ComingPayment, locale: Locale): string {
  const exact = (value: Money) => formatMoney(value, { locale });

  switch (comingRole(payment)) {
    case "income":
      return m.reviewComingReceived();
    case "both":
      return m.reviewComingBoth({ spent: exact(payment.spent), saved: exact(payment.setAside) });
    case "saved":
      return m.reviewComingSavedLoan();
    case "spent":
      return spentFrom(payment.source);
  }
}

/** Where a payment that did not come was expected from. */
function missedFrom(source: MissedPayment["source"]): string {
  switch (source) {
    case "planned":
      return m.reviewMissedPlanned();
    case "loan":
      return m.reviewMissedLoan();
    case "detected":
      return m.reviewMissedDetected();
  }
}

/** A payment that did not come, as its row says it (#515). A late one is in no sum. */
function missedRow(
  payment: MissedPayment,
  current: boolean,
  day: (value: string) => string,
): ToComeRow {
  const { warning } = payment;

  return {
    id: payment.id,
    day: day(payment.dueOn),
    name: payment.name,
    role: comingRole(payment),
    split: missedFrom(payment.source),
    warning:
      warning.kind === "stopped"
        ? m.reviewWarnStopped({ day: day(warning.lastOn) })
        : current
          ? m.reviewWarnLateNotCounted()
          : m.reviewWarnLate(),
    amount: payment.amount,
  };
}

/** What there is to heed of a payment made: its other amount, or its risen price (#515). */
function paidWarning(warning: PaidPayment["warning"], locale: Locale): string | undefined {
  if (warning === null) {
    return undefined;
  }

  switch (warning.kind) {
    case "changed":
      return m.reviewWarnChanged({
        gap: formatMoney(warning.difference, { locale, sign: "always" }),
        planned: formatMoney(warning.planned, { locale }),
      });
    case "price-rise":
      return m.reviewWarnPriceRise({
        from: formatMoney(warning.from, { locale }),
        to: formatMoney(warning.to, { locale }),
      });
  }
}

/** What was paid in the month, folded under a line that names its first payments. */
function paidOf(toCome: StillToCome, locale: Locale, day: (value: string) => string) {
  const rows = toCome.paid.map((each) => ({
    id: each.id,
    name: each.name,
    day: day(each.day),
    warning: paidWarning(each.warning, locale),
  }));

  return {
    summary: rows
      .slice(0, PAID_NAMED)
      .map((each) => `${each.name} ${each.day}`)
      .join(" · "),
    rows,
  };
}

/**
 * Still to come (#508, decision 7): one list by day, planned, detected and a loan's instalment,
 * each spent or set aside; its two sums; what was paid, folded; the planned payments, and each
 * account's expected end of month. What is late or stopped is listed with it, in no sum (#515).
 */
function StillToComeBlock({ month }: { month: string }) {
  const locale = getLocale();
  const toCome = useToCome(month);
  const { today } = useMonthReview(month);
  const day = (value: string) => shortDay(value, locale, today);
  const last = lastDayOf(month);

  const rows = [
    ...toCome.payments.map((payment) => ({
      dueOn: payment.dueOn,
      row: {
        id: payment.id,
        day: day(payment.dueOn),
        name: payment.name,
        role: comingRole(payment),
        split: comingSplit(payment, locale),
        amount: payment.amount,
      },
    })),
    ...toCome.missed.map((payment) => ({
      dueOn: payment.dueOn,
      row: missedRow(payment, true, day),
    })),
  ]
    .toSorted((a, b) => a.dueOn.localeCompare(b.dueOn))
    .map((each): ToComeRow => each.row);

  return (
    <ToCome
      key={month}
      rows={rows}
      toSpend={toCome.toSpend}
      toSetAside={toCome.toSetAside}
      toReceive={toCome.toReceive}
      paid={paidOf(toCome, locale, day)}
      footer={
        <>
          <AppLink to="/planned">{m.reviewComingPlannedLink()}</AppLink>
          {toCome.accounts.map((each) => (
            <span key={each.accountId}>
              {m.reviewComingExpected({
                account: each.account,
                day: day(last),
                amount: formatMoney(each.expected, { locale }),
              })}
            </span>
          ))}
        </>
      }
      emptyText={m.reviewToComeEmpty()}
      locale={locale}
    />
  );
}

/**
 * A month over with something to heed (#515): what did not come, then what was paid; no sums, and
 * the planned payments' page on that month.
 */
function DueAndPaidBlock({ month }: { month: string }) {
  const locale = getLocale();
  const toCome = useToCome(month);
  const { today } = useMonthReview(month);
  const day = (value: string) => shortDay(value, locale, today);

  return (
    <ToCome
      key={month}
      label={m.reviewDueAndPaid()}
      rows={toCome.missed.map((payment) => missedRow(payment, false, day))}
      paid={paidOf(toCome, locale, day)}
      footer={
        <AppLink to="/planned" search={{ month }}>
          {m.reviewComingPlannedLink()}
        </AppLink>
      }
      locale={locale}
    />
  );
}

/** Money in, and between the user's own accounts (#508, decision 8): a phone folds it to a row. */
function MoneyIn({ month }: { month: string }) {
  const locale = getLocale();
  const { movements, today } = useMonthReview(month);

  return (
    <Folded
      title={m.reviewMoneyInTitle()}
      summary={<Count value={movements.movements.length} locale={locale} />}
    >
      <MovementList
        movements={movements.movements.map((movement, index) => ({
          id: `${movement.day}-${String(index)}`,
          day: shortDay(movement.day, locale, today),
          from: movementFrom(movement, locale, today),
          to: movement.to,
          note: movementNote(movement),
          amount: movement.amount,
          maybeRefund: movement.kind === "maybe-refund",
          income: movement.kind === "income",
          restricted: movement.kind === "restricted",
        }))}
        label={m.reviewMoneyInTitle()}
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
    case "restricted":
    case "maybe-refund":
    case "transfer":
    case "payback":
      return movement.from;
  }
}

/**
 * What a movement is, after its accounts: an income's category, the subject a payback pays back
 * (#217: "pays back Lyon trip", never income), nothing for a transfer, a maybe refund (#208), a
 * restricted credit (#508: its lock says it) nor a change in value or in debt (#270, #285).
 */
function movementNote(movement: Movement): string | undefined {
  switch (movement.kind) {
    case "income":
    case "maybe-refund":
    case "transfer":
    case "value":
    case "debt":
      return movement.note ?? undefined;
    case "restricted":
      return undefined;
    case "payback":
      return m.reviewMovementPaysBack({ subject: movement.subject?.name ?? movement.note ?? "" });
  }
}

/** To review (#508, decision 5): the month's first lines, and the screen's one main action. */
function ToReview({ month }: { month: string }) {
  const locale = getLocale();
  const { linesToReview, today } = useMonthReview(month);
  const count = { count: numbers[locale].format(linesToReview.count) };

  return (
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
        <AppButtonLink to="/operations" search={{ review: true, month }} icon="reviewLines">
          {isOne(linesToReview.count, locale)
            ? m.reviewToReviewActionOne(count)
            : m.reviewToReviewActionOther(count)}
        </AppButtonLink>
      }
      footerNote={m.reviewToReviewNote()}
      label={m.reviewToReviewTitle()}
      locale={locale}
    />
  );
}
