import { MAX_NOTE, MAX_SHARES } from "@gousset/core/values";
import type {
  AccountList,
  ExpensePart,
  FundedExpense,
  LineAccount,
  LineCategory,
  LineDetail as Line,
  LineExpenses,
  LineRow,
  LineTransfer as Transfer,
  QueuedLine,
  RestOf,
  SubjectList,
  TransferFunding,
  TransferSide,
} from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import { Page, ScreenBlock } from "@gousset/ui/components/app-shell";
import { EmptyState } from "@gousset/ui/components/empty-state";
import { ErrorState } from "@gousset/ui/components/error-state";
import { FormMessage } from "@gousset/ui/components/form-message";
import { LineDetail } from "@gousset/ui/components/line-detail";
import { LinePlanned } from "@gousset/ui/components/line-planned";
import { LineExpense, LinkLine, SplitLine } from "@gousset/ui/components/line-expense";
import type { ExpenseLineView } from "@gousset/ui/components/line-expense";
import { LineFundedBy, LineFunds } from "@gousset/ui/components/line-funding";
import type { FundedExpenseView } from "@gousset/ui/components/line-funding";
import { LineMerchant } from "@gousset/ui/components/line-merchant";
import { LineNote } from "@gousset/ui/components/line-note";
import { LinePayback } from "@gousset/ui/components/line-payback";
import {
  LineTransfer,
  LineTransferCandidates,
  LineTransferToAccount,
} from "@gousset/ui/components/line-transfer";
import type { BalanceAccountView, TransferSideView } from "@gousset/ui/components/line-transfer";
import { ClearFilters, OperationsFilters } from "@gousset/ui/components/operations-filters";
import type { OperationsFilterValues } from "@gousset/ui/components/operations-filters";
import { OperationsLayout } from "@gousset/ui/components/operations-layout";
import { CategoryPicker } from "@gousset/ui/components/category-picker";
import { OperationsList, OperationsListSkeleton } from "@gousset/ui/components/operations-list";
import type { OperationRow } from "@gousset/ui/components/operations-list";
import { ReviewAnnouncer } from "@gousset/ui/components/review-proposal";
import { LineSubjects } from "@gousset/ui/components/subject-chips";
import type { SubjectChipView } from "@gousset/ui/components/subject-chips";
import { usePageLanguage } from "@gousset/ui/hooks/use-page-language";
import { FilterLinks } from "@gousset/ui/lib/filter-links";
import type { RenderFilterLink } from "@gousset/ui/lib/filter-links";
import { formatMoney, minorDigits, toDecimalString } from "@gousset/ui/lib/money";
import { notify } from "@gousset/ui/lib/notify";
import { hasOperationsFilters } from "@gousset/ui/lib/operations";
import { useHotkey } from "@tanstack/react-hotkeys";
import { useDebouncer } from "@tanstack/react-pacer";
import { noop, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Schema } from "effect";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import { AppFilterLink, AppLink } from "@/components/app-link";
import { LineReceiptsOf } from "@/components/line-receipts";
import { LineReview, proposalText } from "@/components/line-review";
import { ProposedRule } from "@/components/proposed-rule";
import type { ProposedRuleSets } from "@/components/proposed-rule";
import { RuleJobNotice } from "@/components/rule-job";
import {
  classifyLine,
  fundLine,
  linkLine,
  linkLines,
  pairLine,
  pairLineWithAccount,
  refuseRefund,
  noteLine,
  splitLine,
  unfundLine,
  unlinkLine,
  unpairLine,
} from "@/functions/lines";
import type {
  ExpenseRefusalCode,
  FundRefusalCode,
  NoteRefusalCode,
  TransferRefusalCode,
} from "@/functions/lines";
import { assignLineMerchant } from "@/functions/merchants";
import { unlinkPlanned } from "@/functions/planned";
import { setExpenseSubject } from "@/functions/subjects";
import {
  categoryRefusalMessage,
  merchantRefusalMessage,
  subjectRefusalMessage,
} from "@/i18n/messages";
import { dayRange, longDay, separatorMonth, shortDay, shortDays } from "@/lib/account-day";
import { amountWords, markOfPlanned } from "@/lib/planned-words";
import { categoryPath, choicesOf } from "@/lib/categories";
import { aDialogIsOpen } from "@/lib/dialog-open";
import { loadBlocks } from "@/lib/load-blocks";
import { institutionAvatar } from "@/lib/institution-logo";
import { cashMoveReading, tradeReading } from "@/lib/trade-words";
import { merchantAvatar } from "@/lib/merchant-logo";
import {
  OperationsSearch,
  filtersKey,
  filtersOf,
  lineFiltersOf,
  searchOf,
  withFilter,
} from "@/lib/operations-search";
import { subjectChoices } from "@/lib/subjects";
import { accountQueries } from "@/queries/accounts";
import { categoryQueries, invalidateCategories } from "@/queries/categories";
import { invalidateTouched } from "@/queries/invalidate";
import { lineKeys } from "@/queries/line-keys";
import { lineQueries } from "@/queries/lines";
import { merchantQueries } from "@/queries/merchants";
import { invalidatePlanned } from "@/queries/planned";
import { receiptQueries } from "@/queries/receipts";
import { reviewQueries } from "@/queries/review";
import { invalidateSubjects, subjectQueries } from "@/queries/subjects";
import { appHotkeys } from "@/shortcuts";

/** How long the search's words and the amounts wait for the typing to stop before they apply. */
const TYPING_WAIT_MS = 300;

/**
 * Every line of every account (issue #21), its filters and the open line in the URL
 * (`?q=greenmarket&account=…&from=2026-10-01&line=…`): an address opens the same list and line.
 * With "To review only" on, it is the review mode (#35): the open line's detail starts with what
 * Gousset proposes, accepted or corrected by a button or a key (J, K, A, C), and once done the line
 * folds away and the next one opens.
 */
export const Route = createFileRoute("/_authed/operations")({
  validateSearch: Schema.toStandardSchemaV1(OperationsSearch),
  loaderDeps: ({ search }) => search,
  loader: async ({ context: { queryClient }, deps }) => {
    const filters = lineFiltersOf(filtersOf(deps));

    // On the server the page waits, so that it is drawn filled; in the browser it opens at once and
    // the list keeps the last search's rows (or its skeleton) until the new one comes.
    await loadBlocks([
      queryClient.ensureInfiniteQueryData(lineQueries.search(filters)).then(noop),
      queryClient.ensureQueryData(accountQueries.list()).then(noop),
      // The subject filter is drawn with the page, among the others (#37).
      queryClient.ensureQueryData(subjectQueries.list()).then(noop),
      // The names of the merchant and the category a click set, as their chips say them (#415).
      ...(deps.merchant === undefined
        ? []
        : [queryClient.ensureQueryData(merchantQueries.detail(deps.merchant)).then(noop)]),
      ...(deps.category === undefined
        ? []
        : [queryClient.ensureQueryData(categoryQueries.list()).then(noop)]),
      ...(deps.line === undefined
        ? []
        : [
            queryClient.ensureQueryData(lineQueries.detail(deps.line)).then(noop),
            queryClient.ensureQueryData(receiptQueries.limits()).then(noop),
            // Who it paid, and whether it asks (#30), drawn with it.
            queryClient.ensureQueryData(lineQueries.merchant(deps.line)).then(noop),
            // The open line's category is chosen among them.
            queryClient.ensureQueryData(categoryQueries.list()).then(noop),
            // In review mode, what Gousset proposes for it (#35).
            ...(deps.review === true
              ? [queryClient.ensureQueryData(reviewQueries.line(deps.line)).then(noop)]
              : []),
          ]),
    ]);
  },
  component: Operations,
});

/** How an account is named on the page: with its institution when another account has its name. */
function accountNames(list: AccountList | undefined) {
  const counts = new Map<string, number>();

  for (const account of [
    ...(list?.groups.flatMap((group) => group.accounts) ?? []),
    ...(list?.closed ?? []),
  ]) {
    counts.set(account.name, (counts.get(account.name) ?? 0) + 1);
  }

  return (account: LineAccount) =>
    (counts.get(account.name) ?? 0) > 1 && account.institution !== null
      ? m.operationsAccountWithInstitution({ name: account.name, institution: account.institution })
      : account.name;
}

/**
 * The filter bar's values and what a change does: the address takes the filters, the words and
 * amounts once the typing stops.
 */
function useFilterBar(applied: OperationsFilterValues) {
  const navigate = Route.useNavigate();
  const appliedKey = filtersKey(applied);

  // What the filter bar shows: ahead of the address while the typing waits.
  const [draft, setDraft] = useState(applied);
  const [seenKey, setSeenKey] = useState(appliedKey);
  // The filters this page last put in the address: coming back, they leave the bar as it is.
  const [sentKey, setSentKey] = useState<string | null>(null);

  // The address changed (Back, a link): the bar follows, unless it is what the page itself sent.
  if (seenKey !== appliedKey) {
    setSeenKey(appliedKey);

    if (appliedKey !== sentKey) {
      setDraft(applied);
    }
  }

  const apply = (values: OperationsFilterValues) => {
    setSentKey(filtersKey(values));
    void navigate({
      search: (previous) => searchOf(values, previous.line),
      replace: true,
      // The list scrolls in itself; the page stays where it is.
      resetScroll: false,
    });
  };

  const typing = useDebouncer(apply, { wait: TYPING_WAIT_MS });

  // The address changed from outside (a link): what was typed before it is stale, and applying it
  // would drop the link's filter.
  useEffect(() => {
    if (appliedKey !== sentKey) {
      typing.cancel();
    }
  }, [appliedKey, sentKey, typing]);

  const change = (values: OperationsFilterValues) => {
    const typed =
      values.accountId === draft.accountId &&
      values.subjectId === draft.subjectId &&
      values.merchantId === draft.merchantId &&
      values.categoryId === draft.categoryId &&
      values.from === draft.from &&
      values.to === draft.to &&
      values.toReview === draft.toReview &&
      hasOperationsFilters(values);

    setDraft(values);

    // Words and amounts wait for the typing to stop; a choice (and "Clear filters") applies at
    // once, with whatever was typed before it.
    if (typed) {
      typing.maybeExecute(values);
    } else {
      typing.cancel();
      apply(values);
    }
  };

  return { draft, change };
}

/**
 * The lines of the applied filters, page after page: the last search's while this one loads, and
 * still the last one's when the server refuses this one (`refusal` says why). When the server
 * fails this search, `failed` says so: neither the last list nor a skeleton stands for it.
 */
function useShownLines(applied: OperationsFilterValues) {
  const lines = useInfiniteQuery(lineQueries.search(lineFiltersOf(applied)));
  const answered = lines.data;
  const first = answered?.pages[0];
  const refusal = first !== undefined && !first.ok ? first.code : undefined;

  // A search the server refuses leaves the last list on screen, the reason under its field.
  const [shown, setShown] = useState(answered);

  if (answered !== undefined && refusal === undefined && answered !== shown) {
    setShown(answered);
  }

  const pages = (shown?.pages ?? []).flatMap((page) => (page.ok ? [page.page] : []));
  const total = pages[0]?.total ?? 0;

  return {
    lines,
    pages,
    refusal,
    /** This search's first page failed (a refetch that fails keeps what it read). */
    failed: lines.isError && answered === undefined,
    /** How many lines match; `undefined` until a first list comes. */
    total: shown === undefined ? undefined : total,
    /** No line at all, as the server says it with no filter (not the last search's, kept). */
    none:
      shown !== undefined &&
      !lines.isPlaceholderData &&
      total === 0 &&
      !hasOperationsFilters(applied) &&
      refusal === undefined,
  };
}

type ReviewModeInput = {
  applied: OperationsFilterValues;
  /** The rows of the pages read, in order. */
  loaded: ReadonlyArray<OperationRow>;
  /** How many lines match, as the server says; `undefined` until a first list comes. */
  total: number | undefined;
  openId: string | undefined;
  /** The open line's detail is read: its proposal shows with it. */
  detailRead: boolean;
  openLine: (id: string) => void;
};

/**
 * The review mode (#35), with "To review only" on: the lines to review, one by one, each with what
 * Gousset proposes, stepped through by J and K. A line reviewed folds away and the next one opens;
 * it is out of the rows and the count at once, until the list read again no longer holds it. Another
 * search, or the review mode left, hides none.
 */
function useReviewMode({ applied, loaded, total, openId, detailRead, openLine }: ReviewModeInput) {
  const navigate = Route.useNavigate();
  const queryClient = useQueryClient();
  const reviewing = applied.toReview;
  const appliedKey = filtersKey(applied);
  // The lines reviewed here, out of the rows at once, before the list is read again.
  const [reviewed, setReviewed] = useState<ReadonlySet<string>>(new Set());
  // The search they were reviewed in.
  const [reviewedIn, setReviewedIn] = useState(appliedKey);
  // The line reviewed last, which folds away from the list.
  const [foldingId, setFoldingId] = useState<string>();

  // The rule a correction proposed (#25), kept open while the next line opens.
  const [ruleProposal, setRuleProposal] = useState<{
    lineId: string;
    sets: ProposedRuleSets;
    turn: number;
  }>();

  const loadedIds = new Set(loaded.map((row) => row.id));
  const stillLoaded = [...reviewed].filter((id) => loadedIds.has(id));

  // Another search, or the review mode left or entered: no line of the last one stays hidden. Else
  // a line the list, read again, no longer holds needs hiding no more.
  if (reviewedIn !== appliedKey) {
    setReviewedIn(appliedKey);
    setReviewed(new Set());
  } else if (stillLoaded.length !== reviewed.size) {
    setReviewed(new Set(stillLoaded));
  }

  const rows = reviewing ? loaded.filter((row) => !reviewed.has(row.id)) : loaded;
  // The count goes down with each line reviewed, before the server says so.
  const shownTotal = total === undefined ? undefined : total - (loaded.length - rows.length);

  const { data: queuedOpen } = useQuery({
    ...reviewQueries.line(openId ?? ""),
    enabled: reviewing && openId !== undefined,
  });

  // In review mode, the open line's proposal, once read.
  const queued = reviewing && detailRead && queuedOpen?.ok === true ? queuedOpen : undefined;

  // In review mode a line opens once its detail and its proposal are read: the detail opens whole,
  // its proposal focused, as the one before it goes.
  const prefetchLine = (id: string) =>
    Promise.allSettled([
      queryClient.ensureQueryData(lineQueries.detail(id)),
      queryClient.ensureQueryData(lineQueries.merchant(id)),
      queryClient.ensureQueryData(reviewQueries.line(id)),
      queryClient.ensureQueryData(receiptQueries.limits()),
    ]);

  const goTo = async (id: string) => {
    await prefetchLine(id);
    openLine(id);
  };

  /** The line below or above the open one (`by`), or the first when none is open. */
  const step = (by: 1 | -1) => {
    const index = rows.findIndex((row) => row.id === openId);
    const target = index === -1 ? rows[0] : rows[index + by];

    if (target !== undefined) {
      void goTo(target.id);
    }
  };

  /**
   * A line's review is done: it folds away from the list, the count goes down, and the next line
   * opens (the one below, or above when it was the last); a correction proposes its rule.
   */
  const reviewedLine = async (lineId: string, category: LineCategory | null) => {
    const index = rows.findIndex((row) => row.id === lineId);
    const next = (rows[index + 1] ?? rows[index - 1])?.id;

    if (next !== undefined) {
      await prefetchLine(next);
    }

    setFoldingId(lineId);
    setReviewed((before) => new Set([...before, lineId]));

    if (category !== null) {
      setRuleProposal({
        lineId,
        sets: { kind: "category", id: category.id, name: categoryPath(category) },
        turn: (ruleProposal?.turn ?? 0) + 1,
      });
    }

    void navigate({ search: (previous) => ({ ...previous, line: next }), resetScroll: false });

    await Promise.all([
      invalidateTouched(queryClient, { everyMonth: true }),
      invalidateCategories(queryClient),
    ]);
  };

  // The review's keys: only in review mode, never while a dialog is open; a field that has the
  // focus keeps its keys (TanStack Hotkeys leaves typing alone). A and C are the open line's own
  // (`LineReview`); with no line open, they open the first, as J and K do.
  const onStep = (by: 1 | -1) => () => {
    if (reviewing && !aDialogIsOpen()) {
      step(by);
    }
  };

  const closed = reviewing && openId === undefined;

  useHotkey(appHotkeys["review.next"], onStep(1), { enabled: reviewing });
  useHotkey(appHotkeys["review.previous"], onStep(-1), { enabled: reviewing });
  useHotkey(closed ? appHotkeys["review.accept"] : null, onStep(1));
  useHotkey(closed ? appHotkeys["review.correct"] : null, onStep(1));

  return { reviewing, rows, shownTotal, foldingId, ruleProposal, queued, goTo, reviewedLine };
}

/** What a screen reader hears of the line to review open: its day, label, amount and proposal. */
function announcementOf(
  queued: QueuedLine | undefined,
  locale: string,
  currentMonth: string,
  nameOf: (account: LineAccount) => string,
) {
  return queued === undefined
    ? undefined
    : m.reviewAnnounce({
        day: shortDay(queued.line.bookedOn, locale, currentMonth),
        label: lineLabel(queued.line),
        amount: formatMoney(queued.line.amount, { locale }),
        proposal: proposalText(queued.proposal, locale, currentMonth, nameOf),
      });
}

function Operations() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const locale = usePageLanguage();
  const { currentMonth } = Route.useRouteContext();
  const applied = filtersOf(search);
  const { draft, change } = useFilterBar(applied);
  const { lines, pages, refusal, failed, total, none } = useShownLines(applied);
  const { data: accounts } = useQuery(accountQueries.list());
  const { data: subjects } = useQuery(subjectQueries.list());
  const nameOf = accountNames(accounts);
  const dayOf = shortDays(locale, currentMonth);
  const monthOf = (day: string) => separatorMonth(day, locale, currentMonth);
  const filteredMerchant = useFilteredMerchant(applied.merchantId);
  const filteredCategory = useFilteredCategory(applied.categoryId);

  // What a line shows links to the lines that share it: this page, the filter added to the ones set.
  const renderFilter: RenderFilterLink = (target, children, title) => (
    <AppFilterLink to="/operations" search={withFilter(search, target)} title={title}>
      {children}
    </AppFilterLink>
  );

  const loaded = pages.flatMap((page) =>
    page.lines.map((line): OperationRow => toRow(line, monthOf, dayOf, nameOf, locale)),
  );

  const openId = search.line;

  const openLine = (id: string) => {
    void navigate({ search: (previous) => ({ ...previous, line: id }), resetScroll: false });
  };

  const open = useOpenedLine(openId);

  const { reviewing, rows, shownTotal, foldingId, ruleProposal, queued, goTo, reviewedLine } =
    useReviewMode({ applied, loaded, total, openId, detailRead: open !== undefined, openLine });

  // Rules a correction proposed and applied to the past: a toast follows each one's job, the line
  // closed or not.
  const [ruleJobs, setRuleJobs] = useState<ReadonlyArray<string>>([]);

  const close = () => {
    void navigate({
      search: (previous) => ({ ...previous, line: undefined }),
      resetScroll: false,
    });
  };

  // The list nears its last loaded row: the next page, unless one is on its way or none is left.
  const readOn = () => {
    if (lines.hasNextPage && !lines.isFetchingNextPage && refusal === undefined) {
      void lines.fetchNextPage();
    }
  };

  if (none) {
    return (
      <Page title={m.operationsTitle()}>
        <ScreenBlock>
          <EmptyState
            icon="operations"
            title={m.operationsEmptyTitle()}
            description={m.operationsEmptyDescription()}
          />
        </ScreenBlock>
      </Page>
    );
  }

  return (
    <FilterLinks value={renderFilter}>
      <Page title={m.operationsTitle()} fill>
        <OperationsLayout
          filters={
            <FilterBar
              draft={draft}
              onChange={change}
              refusal={refusal}
              accounts={accountChoices(accounts, nameOf)}
              subjects={filterSubjects(subjects)}
              merchantName={filteredMerchant}
              categoryName={filteredCategory}
              count={shownTotal}
              locale={locale}
            />
          }
          count={shownTotal}
          countAction={<ClearFilters values={draft} onChange={change} />}
          list={
            failed ? (
              <ErrorState onRetry={() => void lines.refetch()} />
            ) : shownTotal === undefined ? (
              <OperationsListSkeleton />
            ) : (
              <OperationsList
                rows={rows}
                total={shownTotal}
                openId={open?.line.id}
                onOpen={reviewing ? (id) => void goTo(id) : openLine}
                onEnd={readOn}
                loadingMore={lines.isFetchingNextPage}
                label={m.operationsTitle()}
                emptyText={m.operationsNoMatch()}
                locale={locale}
                withAvatars
                withCategory
                withSubjects
                foldingId={foldingId}
              />
            )
          }
          detail={
            open === undefined ? undefined : (
              <OpenLine
                key={open.line.id}
                line={open.line}
                review={
                  queued === undefined ? undefined : (
                    <LineReview
                      line={open.line}
                      queued={queued.queued}
                      seen={queued.key}
                      label={lineLabel(open.line)}
                      nameOf={nameOf}
                      locale={locale}
                      currentMonth={currentMonth}
                      onReviewed={reviewedLine}
                    />
                  )
                }
                transfer={open.transfer}
                expenses={open.expenses}
                balanceAccounts={balanceAccountsFor(open.line, accounts, nameOf)}
                nameOf={nameOf}
                locale={locale}
                onOpen={openLine}
                onClose={close}
                onRuleJob={(jobId) => setRuleJobs([...ruleJobs, jobId])}
              />
            )
          }
          locale={locale}
        />
        {ruleJobs.map((jobId) => (
          <RuleJobNotice key={jobId} jobId={jobId} />
        ))}
        {ruleProposal === undefined ? null : (
          <ProposedRule
            key={ruleProposal.turn}
            lineId={ruleProposal.lineId}
            sets={ruleProposal.sets}
            onApplied={(jobId) => setRuleJobs([...ruleJobs, jobId])}
          />
        )}
        <ReviewAnnouncer message={announcementOf(queued?.queued, locale, currentMonth, nameOf)} />
      </Page>
    </FilterLinks>
  );
}

/** The name of the merchant the address filters by, once read; none while it loads or is gone. */
function useFilteredMerchant(merchantId: string | null) {
  const { data } = useQuery({
    ...merchantQueries.detail(merchantId ?? ""),
    enabled: merchantId !== null,
  });

  return data?.ok === true ? data.merchant.name : undefined;
}

/** The path of the category the address filters by ("Food › Groceries"), once read. */
function useFilteredCategory(categoryId: string | null) {
  const { data: tree } = useQuery({ ...categoryQueries.list(), enabled: categoryId !== null });

  if (categoryId === null || tree === undefined) {
    return undefined;
  }

  for (const top of [...tree.expense, ...tree.income]) {
    if (top.id === categoryId) {
      return top.name;
    }

    const child = top.children.find((each) => each.id === categoryId);

    if (child !== undefined) {
      return categoryPath({ name: child.name, parentName: top.name });
    }
  }

  return undefined;
}

/**
 * The open line's detail, once read with what a receipt may be (#217): the detail opens whole, its
 * sheet never empty, and never grows once drawn.
 */
function useOpenedLine(openId: string | undefined) {
  const { data: opened } = useQuery({
    ...lineQueries.detail(openId ?? ""),
    enabled: openId !== undefined,
  });

  // Unread limits would draw the receipts after the sheet; failed, it opens without them.
  const { isPending: limitsPending } = useQuery({
    ...receiptQueries.limits(),
    enabled: openId !== undefined,
  });

  return openId !== undefined && opened?.ok === true && !limitsPending ? opened : undefined;
}

type FilterBarProps = {
  draft: OperationsFilterValues;
  onChange: (values: OperationsFilterValues) => void;
  /** Why the server refused the applied filters, said under the field it is about. */
  refusal: ReturnType<typeof useShownLines>["refusal"];
  accounts: ReturnType<typeof accountChoices>;
  subjects: ReturnType<typeof filterSubjects>;
  merchantName: string | undefined;
  categoryName: string | undefined;
  count: number | undefined;
  locale: string;
};

/** The filters of the list, a refused amount or period said under its field. */
function FilterBar({
  draft,
  onChange,
  refusal,
  accounts,
  subjects,
  merchantName,
  categoryName,
  count,
  locale,
}: FilterBarProps) {
  const amountError = refusal === "AMOUNT_INVALID" ? m.operationsAmountRefused() : undefined;

  return (
    <>
      <OperationsFilters
        values={draft}
        onChange={onChange}
        accounts={accounts}
        subjects={subjects}
        merchantName={merchantName}
        categoryName={categoryName}
        minError={draft.min.trim() === "" ? undefined : amountError}
        maxError={draft.max.trim() === "" ? undefined : amountError}
        count={count}
        locale={locale}
      />
      <FormMessage
        message={refusal === "PERIOD_INVALID" ? m.operationsPeriodRefused() : undefined}
      />
    </>
  );
}

function toRow(
  line: LineRow,
  monthOf: (day: string) => string,
  dayOf: (day: string) => string,
  nameOf: (account: LineAccount) => string,
  locale: string,
): OperationRow {
  return {
    id: line.id,
    day: dayOf(line.bookedOn),
    month: monthOf(line.bookedOn),
    ...readingOf(line),
    // Only a merchant's name is a link: a bank's, which names no merchant, is not (#415).
    merchantId: line.fromBalance || line.merchant === null ? undefined : line.merchant.id,
    account: nameOf(line.account),
    accountId: line.account.id,
    amount: line.amount,
    toReview: line.toReview,
    restOf: line.restOf === null ? undefined : restOfText(line.restOf, dayOf),
    // A payback line is classified by its subject (#217), as a transfer's side by its transfer.
    category:
      line.payback !== null
        ? m.operationsPaysBack({ subject: line.payback.name })
        : line.category === null
          ? undefined
          : categoryPath(line.category),
    categoryId: line.payback !== null ? undefined : line.category?.id,
    subjects: line.subjects,
    avatar: avatarOf(line),
    categoryIcon: line.category?.icon ?? null,
    categoryColor: line.category?.color ?? null,
    maybeRefund: line.maybeRefund,
    valueChange: line.valueChange,
    refundsWith: line.refundsWith,
    planned: markOfPlanned(line.planned, line.amount, locale, dayOf),
    note: line.note ?? undefined,
    // A trade's cash line reads as the trade, at its broker (#455).
    ...(line.trade ? tradeReading(line.trade, locale) : undefined),
    ...cashMoveRowOf(line, nameOf),
  };
}

/** Every subject, archived ones too, to keep one's lines (#37), by its path in tree order. */
function filterSubjects(list: SubjectList | undefined) {
  return subjectChoices(list, false).map((each) => ({ value: each.id, label: each.name }));
}

/** What a row reads by, and the bank's label to put under it, when it has a name of its own. */
type Reading = { readonly label: string; readonly bankLabel?: string };

/**
 * What a line reads by (#413): its merchant's name, with the bank's label to put under it; a line
 * that names no one (an instalment, a fee, interest) by its bank, or "Instalment of <loan>" (#418),
 * the same way; any other line with no merchant (a transfer), or the movement a noted balance makes,
 * by its label alone.
 */
function readingOf(line: LineRow): Reading {
  if (line.fromBalance) {
    return { label: lineLabel(line) };
  }

  if (line.merchant !== null) {
    return { label: line.merchant.name, bankLabel: line.label };
  }

  const name =
    line.bank === null
      ? undefined
      : line.bank.loan === null
        ? line.bank.institution?.name
        : m.operationsInstalmentOf({ loan: line.bank.loan });

  return name === undefined ? { label: lineLabel(line) } : { label: name, bankLabel: line.label };
}

/** The bank of a line that names no one (#418), by logo or initials, when its account has one. */
function bankAvatarOf(line: LineRow) {
  const bank = line.bank?.institution;

  return bank === null || bank === undefined ? undefined : institutionAvatar(bank);
}

/**
 * What a trade's cash line puts in its detail (#455): the trade's words as the title, its security,
 * its broker, and the way to its position, on the investments page of its account.
 */
function tradeDetailOf(line: Line, locale: string) {
  if (!line.trade) {
    return;
  }

  const { label, trade, avatar } = tradeReading(line.trade, locale);

  return {
    label,
    trade: {
      security: trade.security,
      broker: avatar,
      position: (
        <AppLink to="/investments" search={{ account: line.account.id }}>
          {trade.security === undefined
            ? m.operationsTradeInvestments()
            : m.operationsTradePosition()}
        </AppLink>
      ),
    },
  };
}

/**
 * What a deposit's or a withdrawal's cash line puts in its row (#482): its words in place of any
 * name, at its broker, so no bank label and no merchant to filter by.
 */
function cashMoveRowOf(line: LineRow, nameOf: (account: LineAccount) => string) {
  if (!line.cashMove) {
    return;
  }

  return {
    ...cashMoveReading(line.cashMove, nameOf),
    bankLabel: undefined,
    merchantId: undefined,
  };
}

/** The same in its detail, whose bank words keep the line's own label. */
function cashMoveDetailOf(line: Line, nameOf: (account: LineAccount) => string) {
  if (!line.cashMove) {
    return;
  }

  const { label, cashMove, avatar } = cashMoveReading(line.cashMove, nameOf);

  return {
    label,
    bankLabel: undefined,
    bank: undefined,
    cashMove: { transfer: cashMove.transfer, broker: avatar },
  };
}

/** Who a line paid, by logo or initials: its merchant's, else its bank's (#418). */
function avatarOf(line: LineRow) {
  return line.merchant === null ? bankAvatarOf(line) : merchantAvatar(line.merchant);
}

/** The purchase a meal card's top-up paid the rest of (#417): "Rest of Riverside Market, May 6". */
function restOfText(restOf: RestOf, dayOf: (day: string) => string): string {
  const day = dayOf(restOf.bookedOn);

  return restOf.merchant === null
    ? m.operationsRestOfPurchase({ day })
    : m.operationsRestOf({ merchant: restOf.merchant.name, day });
}

/** A line's label; the movement a noted balance makes has none of its own: the app names it. */
function lineLabel(line: LineRow): string {
  return line.fromBalance ? m.lineFromBalance() : line.label;
}

/**
 * The accounts a line may be paired with, whose side the app makes (#31): the open accounts kept by
 * their balance, in the line's currency, but its own. None for a line that cannot be a side: one
 * already, held for review, of no amount, or a balance's own movement.
 */
function balanceAccountsFor(
  line: Line,
  list: AccountList | undefined,
  nameOf: (account: LineAccount) => string,
): ReadonlyArray<BalanceAccountView> {
  if (line.fromBalance || line.toReview || line.amount.minor === 0) {
    return [];
  }

  return (list?.groups.flatMap((group) => group.accounts) ?? []).flatMap((account) =>
    account.mode === "balance" &&
    account.currency === line.amount.currency &&
    account.id !== line.account.id
      ? [{ id: account.id, name: nameOf(account) }]
      : [],
  );
}

/** Every account the user has, open or closed, to choose one in the filters. */
function accountChoices(list: AccountList | undefined, nameOf: (account: LineAccount) => string) {
  return [...(list?.groups.flatMap((group) => group.accounts) ?? []), ...(list?.closed ?? [])].map(
    (account) => ({ value: account.id, label: nameOf(account) }),
  );
}

/**
 * The open line's category, chosen among the categories of its kind in use (its own too, when it
 * is archived: the line keeps it). The choice shows at once; refused, it goes back to the line's
 * and a toast says why. Done, the lines and the categories are read again, and a rule is proposed
 * for the lines like it (#25), applied to the past through `onRuleJob`'s job if the user wants.
 */
function LineCategoryPicker({
  line,
  onRuleJob,
}: {
  line: Line;
  onRuleJob: (jobId: string) => void;
}) {
  const queryClient = useQueryClient();
  const { data: tree } = useQuery(categoryQueries.list());
  const current = line.category;
  const [chosen, setChosen] = useState(current?.id ?? null);

  // The rule the last correction proposes, each correction a new proposal.
  const [proposal, setProposal] = useState<{ sets: ProposedRuleSets; turn: number }>();

  if (current === null) {
    return null;
  }

  const offered = tree === undefined ? [] : choicesOf(tree, current.kind);

  const listed = offered.some(
    (top) => top.id === current.id || top.children.some((child) => child.id === current.id),
  );

  const categories = listed
    ? offered
    : [
        ...offered,
        {
          id: current.id,
          name: categoryPath(current),
          icon: current.icon,
          color: current.color,
          children: [],
        },
      ];

  async function choose(categoryId: string) {
    if (categoryId === chosen) {
      return;
    }

    const before = chosen;

    setChosen(categoryId);

    const answer = await classifyLine({ data: { lineId: line.id, categoryId } }).catch(() => ({
      ok: false as const,
      code: "UNKNOWN",
    }));

    if (!answer.ok) {
      setChosen(before);
      notify.failed({
        description: categoryRefusalMessage(answer.code, null, line.payback?.name),
      });

      return;
    }

    await invalidateCategories(queryClient);
    setProposal({
      sets: { kind: "category", id: categoryId, name: categoryPath(answer.category) },
      turn: (proposal?.turn ?? 0) + 1,
    });
  }

  return (
    <>
      <CategoryPicker
        label={m.operationsCategory()}
        placeholder={m.categoriesSearch()}
        size="sm"
        categories={categories}
        value={chosen}
        onValueChange={(categoryId) => void choose(categoryId)}
      />
      {proposal === undefined ? null : (
        <ProposedRule
          key={proposal.turn}
          lineId={line.id}
          sets={proposal.sets}
          onApplied={onRuleJob}
        />
      )}
    </>
  );
}

/**
 * Who the open line paid (#30): its merchant, and the payment intermediary its label names; a line
 * paid through one whose merchant nobody set asks for it. Once one is chosen (a new name makes a
 * merchant), the line, the lines, the merchants and the months are read again, as a category's
 * correction does (the entry may go in the merchant's default category), and a rule is proposed
 * that gives the same label's lines that merchant, applied to the past through `onRuleJob`'s job if
 * the user wants. A refusal shows under the dialog's field, which stays open.
 */
function LineMerchantOf({ line, onRuleJob }: { line: Line; onRuleJob: (jobId: string) => void }) {
  const queryClient = useQueryClient();
  const { data: paid } = useQuery(lineQueries.merchant(line.id));
  const { data: choices = [] } = useQuery(merchantQueries.choices());
  const [error, setError] = useState<string>();
  const [proposal, setProposal] = useState<{ sets: ProposedRuleSets; turn: number }>();

  if (paid === undefined || !paid.ok) {
    return null;
  }

  async function assign(name: string): Promise<boolean> {
    const answer = await assignLineMerchant({ data: { lineId: line.id, name } }).catch(() => ({
      ok: false as const,
      code: "UNKNOWN",
      name: undefined,
    }));

    if (!answer.ok) {
      setError(merchantRefusalMessage(answer.code, answer.name));

      return false;
    }

    setError(undefined);
    await invalidateCategories(queryClient);

    const chosen = answer.assigned.merchant;

    setProposal({
      sets: { kind: "merchant", id: chosen.id, name: chosen.name },
      turn: (proposal?.turn ?? 0) + 1,
    });

    return true;
  }

  const { merchant, intermediary, asks } = paid.merchant;

  return (
    <>
      <LineMerchant
        merchant={merchant?.name ?? null}
        merchantId={merchant?.id}
        avatar={merchant === null || asks ? undefined : merchantAvatar(merchant)}
        intermediary={intermediary?.name ?? null}
        asks={asks}
        // An intermediary is never who was paid: the server refuses it.
        merchants={choices.flatMap((choice) => (choice.intermediary ? [] : [choice.name]))}
        onAssign={assign}
        error={error}
      />
      {proposal === undefined ? null : (
        <ProposedRule
          key={proposal.turn}
          lineId={line.id}
          sets={proposal.sets}
          onApplied={onRuleJob}
        />
      )}
    </>
  );
}

/** A call that failed outright, as a refusal the detail can say. */
const SUBJECT_FAILED = { ok: false as const, code: "UNKNOWN", limit: null };

/**
 * The open line's subjects (#37): an expense of its own only, neither an income, a transfer, a held
 * line nor a split one (its shares have theirs, changed by its split). A subject added or removed
 * shows at once; refused, the chips go back and the reason is said under them. Done, the lines,
 * the subjects and the months are read again: the row's chips follow without reopening.
 */
function LineSubjectsOf({ expenses }: { expenses: LineExpenses }) {
  const queryClient = useQueryClient();
  const { data: list } = useQuery(subjectQueries.list());
  const [only, ...others] = expenses.expenses;
  const [error, setError] = useState<string>();
  // What a change waiting for the server shows, until the line is read again.
  const [pending, setPending] = useState<ReadonlyArray<SubjectChipView>>();
  const [read, setRead] = useState(only?.subjects);

  if (only?.subjects !== read) {
    setRead(only?.subjects);
    setPending(undefined);
  }

  if (only === undefined || others.length > 0 || only.kind !== "expense") {
    return null;
  }

  const expense = only;
  const chosen = pending ?? expense.subjects;
  const choices = subjectChoices(list, true);

  async function change(subjectId: string, remove: boolean) {
    const added = choices.find((each) => each.id === subjectId);

    if (remove) {
      setPending(chosen.filter((each) => each.id !== subjectId));
    } else if (added !== undefined) {
      setPending([...chosen, added]);
    }

    const answer = await setExpenseSubject({
      data: { subjectId, entryId: expense.id, remove },
    }).catch(() => SUBJECT_FAILED);

    if (!answer.ok) {
      setPending(undefined);
      setError(subjectRefusalMessage(answer.code));

      return;
    }

    setError(undefined);
    await invalidateSubjects(queryClient);
  }

  return (
    <LineSubjects
      chosen={chosen}
      choices={choices}
      onAdd={(id) => void change(id, false)}
      onRemove={(id) => void change(id, true)}
      error={error}
    />
  );
}

/** The import's period, worded: both days, one of them, or neither. */
function periodOf(from: string | null, to: string | null, locale: string): string {
  if (from !== null && to !== null) {
    return dayRange(from, to, locale);
  }

  const day = from ?? to;

  return day === null ? m.operationsPeriodUnknown() : longDay(day, locale);
}

/** A refusal to pair or unpair, worded. */
function transferRefusal(code: TransferRefusalCode): string {
  switch (code) {
    case "LINE_NOT_FOUND": {
      return m.operationsTransferLineGone();
    }

    case "ALREADY_PAIRED": {
      return m.operationsTransferAlreadyPaired();
    }

    case "CANNOT_PAIR": {
      return m.operationsTransferCannotPair();
    }

    case "NOT_A_TRANSFER": {
      return m.operationsTransferNotATransfer();
    }

    case "ACCOUNT_NOT_FOUND": {
      return m.operationsTransferAccountGone();
    }

    case "SAME_ACCOUNT": {
      return m.operationsTransferSameAccount();
    }

    case "ZERO_AMOUNT": {
      return m.operationsTransferZeroAmount();
    }

    case "NOT_COUNTED": {
      return m.operationsTransferNotCounted();
    }

    case "MADE_FROM_BALANCE": {
      return m.operationsTransferMadeFromBalance();
    }

    case "ACCOUNT_KEPT_BY_LINES": {
      return m.operationsTransferKeptByLines();
    }

    case "OTHER_CURRENCY": {
      return m.operationsTransferOtherCurrency();
    }

    case "PAYBACK": {
      return m.operationsRefusedPayback();
    }
  }
}

/**
 * What pairing or unpairing two lines touched: the months of both, whose figures count a transfer
 * apart from spending, and with them the lines and the accounts (a side the app made, deleted with
 * its transfer, changes its account's balance).
 */
const touchedBy = (line: Line, other: TransferSide | undefined) => ({
  months: [
    ...new Set([line.bookedOn, other?.bookedOn ?? line.bookedOn].map((day) => day.slice(0, 7))),
  ],
});

/** A refusal to fund or unfund an expense, worded; `FAILED` when the server failed. */
function fundRefusal(code: FundRefusalCode | "FAILED"): string {
  switch (code) {
    case "LINE_NOT_FOUND": {
      return m.operationsTransferLineGone();
    }

    case "FUND_NOT_FROM_BENEFIT": {
      return m.operationsFundRefusedNotFromBenefit();
    }

    case "FUND_NOT_AN_EXPENSE": {
      return m.operationsFundRefusedNotAnExpense();
    }

    case "FUND_SPLIT": {
      return m.operationsFundRefusedSplit();
    }

    case "FUND_CURRENCY": {
      return m.operationsFundRefusedCurrency();
    }

    case "FUND_LATER": {
      return m.operationsFundRefusedLater();
    }

    case "FUND_OVER_COST": {
      return m.operationsFundRefusedOverCost();
    }

    case "FUND_ALREADY_FUNDING": {
      return m.operationsFundRefusedAlreadyFunding();
    }

    case "NOT_FUNDING": {
      return m.operationsFundNotFunding();
    }

    case "FAILED": {
      return m.operationsTransferFailed();
    }
  }
}

/**
 * The open line's works council refund (#29), a side of a transfer from a benefit account: the
 * expense it funds, which `onOpen` opens, and "Unfund"; or the expenses it may fund, to fund one.
 * Funding moves no figure, the expense keeping its cost: done, the lines are read again, the
 * expense's detail with them.
 */
function FundingOf({
  line,
  funding,
  locale,
  onOpen,
}: {
  line: Line;
  funding: TransferFunding;
  locale: string;
  onOpen: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const { currentMonth } = Route.useRouteContext();
  const [error, setError] = useState<string>();

  const view = (expense: FundedExpense): FundedExpenseView => ({
    id: expense.line.lineId,
    day: shortDay(expense.happenedOn, locale, currentMonth),
    category: categoryPath(expense.category),
    label: expense.line.label,
    net: expense.net,
  });

  /** Runs a change: true once done, the refusal shown otherwise. */
  const run = async (
    change: () => Promise<{ ok: true } | { ok: false; code: FundRefusalCode }>,
  ) => {
    try {
      const answer = await change();

      if (!answer.ok) {
        setError(fundRefusal(answer.code));

        return false;
      }

      setError(undefined);
      await invalidateTouched(queryClient, { months: [] });

      return true;
    } catch {
      setError(fundRefusal("FAILED"));

      return false;
    }
  };

  return (
    <LineFunds
      funds={funding.funds === null ? undefined : view(funding.funds)}
      candidates={funding.candidates.map(view)}
      ownMoney={funding.ownMoney}
      onOpenExpense={onOpen}
      onFund={(expenseLineId) => run(() => fundLine({ data: { lineId: line.id, expenseLineId } }))}
      onUnfund={async () => {
        await run(() => unfundLine({ data: { lineId: line.id } }));
      }}
      error={error}
      locale={locale}
    />
  );
}

/**
 * The open line's transfer: the other side, which `onOpen` opens, and "Not a transfer", with the
 * expense a works council refund funds or may fund; or the lines that may be its other side, to
 * pair with one, and the accounts kept by their balance it may be paired with. Nothing when it is
 * neither.
 */
function TransferOf({
  line,
  transfer,
  funding,
  balanceAccounts,
  nameOf,
  locale,
  onOpen,
}: {
  line: Line;
  transfer: Transfer;
  funding: TransferFunding | null;
  balanceAccounts: ReadonlyArray<BalanceAccountView>;
  nameOf: (account: LineAccount) => string;
  locale: string;
  onOpen: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const { currentMonth } = Route.useRouteContext();
  const [error, setError] = useState<string>();

  const view = (side: TransferSide): TransferSideView => ({
    id: side.id,
    day: shortDay(side.bookedOn, locale, currentMonth),
    label: side.label,
    account: nameOf(side.account),
    amount: side.amount,
  });

  const unpair = async () => {
    try {
      const result = await unpairLine({ data: { lineId: line.id } });

      if (!result.ok) {
        setError(transferRefusal(result.code));

        return;
      }

      setError(undefined);

      // A side the app made is deleted with the transfer: on an account kept by its balance, that
      // remakes its movements, in later months too.
      const madeSide = result.other.madeByApp || line.source === "counterpart";

      // The lines are expenses or incomes again: the categories' figures change too.
      await Promise.all([
        invalidateTouched(
          queryClient,
          madeSide ? { everyMonth: true } : touchedBy(line, result.other),
        ),
        invalidateCategories(queryClient),
      ]);

      // This line was the side Gousset had made: gone with the transfer, its other side opens.
      if (result.lineDeleted) {
        onOpen(result.other.id);
      }
    } catch {
      setError(m.operationsTransferFailed());
    }
  };

  const pair = async (otherId: string) => {
    try {
      const result = await pairLine({ data: { lineId: line.id, otherId } });

      if (!result.ok) {
        setError(transferRefusal(result.code));

        return false;
      }

      setError(undefined);
      // Both lines are no expense nor income any more: the categories' figures change too.
      await Promise.all([
        invalidateTouched(
          queryClient,
          touchedBy(
            line,
            transfer.candidates.find((candidate) => candidate.id === otherId),
          ),
        ),
        invalidateCategories(queryClient),
      ]);

      return true;
    } catch {
      setError(m.operationsTransferFailed());

      return false;
    }
  };

  const pairWithAccount = async (accountId: string) => {
    try {
      const result = await pairLineWithAccount({ data: { lineId: line.id, accountId } });

      if (!result.ok) {
        setError(transferRefusal(result.code));

        return false;
      }

      setError(undefined);
      // The line is no expense nor income any more, and the account's movements were made again
      // from its day on, in later months too.
      await Promise.all([
        invalidateTouched(queryClient, { everyMonth: true }),
        invalidateCategories(queryClient),
      ]);

      return true;
    } catch {
      setError(m.operationsTransferFailed());

      return false;
    }
  };

  const { paired, candidates } = transfer;

  if (paired !== null) {
    return (
      <>
        <LineTransfer
          direction={paired.direction}
          other={view(paired.other)}
          setAside={paired.setAside}
          madeOn={
            paired.other.madeByApp
              ? nameOf(paired.other.account)
              : line.source === "counterpart"
                ? nameOf(line.account)
                : undefined
          }
          onOpenOther={onOpen}
          onUnpair={unpair}
          error={error}
          locale={locale}
        />
        {funding === null ? null : (
          <FundingOf line={line} funding={funding} locale={locale} onOpen={onOpen} />
        )}
      </>
    );
  }

  return (
    <>
      {candidates.length === 0 ? null : (
        <LineTransferCandidates
          candidates={candidates.map(view)}
          onPair={pair}
          error={error}
          locale={locale}
        />
      )}
      {balanceAccounts.length === 0 ? null : (
        <LineTransferToAccount accounts={balanceAccounts} onPair={pairWithAccount} error={error} />
      )}
    </>
  );
}

/** A refusal to link, unlink or split, worded; `FAILED` when the server failed. */
function expenseRefusal(code: ExpenseRefusalCode | "FAILED"): string {
  switch (code) {
    case "LINE_NOT_FOUND": {
      return m.operationsTransferLineGone();
    }

    case "LINK_TRANSFER": {
      return m.operationsLinkRefusedTransfer();
    }

    case "LINK_SPLIT": {
      return m.operationsLinkRefusedSplit();
    }

    case "LINK_LINKED": {
      return m.operationsLinkRefusedLinked();
    }

    case "LINK_ALREADY_LINKED": {
      return m.operationsLinkRefusedAlreadyLinked();
    }

    case "LINK_EXCEEDS": {
      return m.operationsLinkRefusedExceeds();
    }

    case "LINK_CURRENCY": {
      return m.operationsLinkRefusedCurrency();
    }

    case "LINK_OTHER": {
      return m.operationsLinkRefusedOther();
    }

    case "LINE_PAYBACK": {
      return m.operationsRefusedPayback();
    }

    case "SPLIT_REFUSED": {
      return m.operationsSplitRefused();
    }

    case "SPLIT_SUBJECT_UNKNOWN": {
      return m.operationsSplitRefusedSubjectUnknown();
    }

    case "SPLIT_SUBJECT_ARCHIVED": {
      return m.operationsSplitRefusedSubjectArchived();
    }

    case "SPLIT_SUBJECT_INCOME": {
      return m.operationsSplitRefusedSubjectIncome();
    }

    case "NOT_LINKED": {
      return m.operationsExpenseNotLinked();
    }

    case "REFUND_NOT_PROPOSED": {
      return m.operationsRefundNotProposed();
    }

    case "FAILED": {
      return m.operationsTransferFailed();
    }
  }
}

/** Where a refusal is said: under its share when it names one (#37), under the actions otherwise. */
function placedRefusal(code: ExpenseRefusalCode, index: number | null) {
  const message = expenseRefusal(code);

  return index === null
    ? { error: message, share: undefined }
    : { error: undefined, share: { index, message } };
}

/**
 * The shares a split starts from: the line's split, each share with its subjects, or its one
 * category with the whole amount and its expense's subjects (#37).
 */
function splitStart(expenses: LineExpenses, whole: { minor: number }) {
  const [only, ...others] = expenses.expenses;

  if (only === undefined) {
    return [];
  }

  if (others.length === 0) {
    return [{ categoryId: only.category.id, minor: whole.minor, subjects: only.subjects }];
  }

  return expenses.expenses.map((each) => ({
    categoryId: each.category.id,
    minor: each.net.minor,
    subjects: each.subjects,
  }));
}

/**
 * The open line's expense (#27): the expense of several lines it is part of, with "Separate this
 * line"; its split; the expenses it may refund, each linked once the user confirms, or "Not a
 * refund" (#208), which makes it an ordinary income at once; "Link to an
 * expense" for a line alone, and "Split" for a line that is no part of an expense of several lines.
 * Nothing for a line with no entry (held, of no amount, a side of a transfer). Done, the lines, the
 * months and the categories are read again.
 */
function ExpenseOf({
  line,
  expenses,
  nameOf,
  locale,
  onOpen,
}: {
  line: Line;
  expenses: LineExpenses;
  nameOf: (account: LineAccount) => string;
  locale: string;
  onOpen: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const { currentMonth } = Route.useRouteContext();
  const [error, setError] = useState<string>();
  // A split's refusal about one of its shares, said under it (#37).
  const [shareError, setShareError] = useState<{ index: number; message: string }>();
  const [search, setSearch] = useState("");
  const { data: subjectList } = useQuery(subjectQueries.list());
  // The link dialog's lines are searched once it opens, not for every line shown.
  const [linking, setLinking] = useState(false);
  const kind = line.amount.minor < 0 ? "expense" : "income";
  const { data: tree } = useQuery(categoryQueries.list());

  const { data: found = [] } = useQuery({
    ...lineQueries.linkCandidates(line.id, line.bookedOn, search.trim()),
    enabled: linking,
  });

  const view = (part: ExpensePart): ExpenseLineView => ({
    id: part.lineId,
    day: shortDay(part.bookedOn, locale, currentMonth),
    label: part.label,
    account: nameOf(part.account),
    amount: part.amount,
  });

  const changed = () =>
    Promise.all([
      invalidateTouched(queryClient, { everyMonth: true }),
      invalidateCategories(queryClient),
    ]);

  /** Runs a change: true once done, the refusal shown otherwise, under its share when it names one. */
  const run = async (
    change: () => Promise<
      { ok: true } | { ok: false; code: ExpenseRefusalCode; index: number | null }
    >,
  ) => {
    try {
      const answer = await change();

      if (!answer.ok) {
        const placed = placedRefusal(answer.code, answer.index);

        setError(placed.error);
        setShareError(placed.share);

        return false;
      }

      setError(undefined);
      setShareError(undefined);
      await changed();

      return true;
    } catch {
      setError(expenseRefusal("FAILED"));

      return false;
    }
  };

  const linkTo = (intoId: string) => run(() => linkLine({ data: { lineId: line.id, intoId } }));

  const [only, ...others] = expenses.expenses;

  // A line of no expense (held, of no amount, a side of a transfer): nothing to show or change.
  if (only === undefined) {
    return null;
  }

  const together = others.length === 0 && only.payments.length + only.refunds.length > 1;
  const split = others.length > 0;
  // A works council refund funds it (#29): it is split once unfunded, from the refund's line.
  const funded = only.fundings.length > 0;
  const digits = minorDigits(line.amount.currency);
  const whole = { minor: Math.abs(line.amount.minor), currency: line.amount.currency };
  // Only an expense's shares have subjects, chosen among those in use (#37).
  const shareSubjects = kind === "expense" ? subjectChoices(subjectList, true) : undefined;

  const candidates = found.map((row): ExpenseLineView => ({
    id: row.id,
    day: shortDay(row.bookedOn, locale, currentMonth),
    label: row.label,
    account: nameOf(row.account),
    amount: row.amount,
  }));

  return (
    <>
      <LineExpense
        lineId={line.id}
        expense={
          together
            ? {
                kind: only.kind,
                payments: only.payments.map(view),
                refunds: only.refunds.map(view),
                net: only.net,
              }
            : undefined
        }
        shares={
          split
            ? expenses.expenses.map((each) => ({
                id: each.id,
                category: categoryPath(each.category),
                amount: each.net,
                subjects: each.subjects,
              }))
            : undefined
        }
        proposals={expenses.proposals.map((proposal) => ({
          ...view(proposal.line),
          category: categoryPath(proposal.category),
          net: proposal.net,
          together: proposal.together.map(view),
        }))}
        openLine={{
          id: line.id,
          day: shortDay(line.bookedOn, locale, currentMonth),
          label: line.label,
          account: nameOf(line.account),
          amount: whole,
        }}
        onOpenLine={onOpen}
        onUnlink={
          together
            ? async () => {
                await run(() => unlinkLine({ data: { lineId: line.id } }));
              }
            : undefined
        }
        maybeRefund={expenses.maybeRefund}
        onConfirmRefund={async (intoId, others) => {
          // With the other refunds of that purchase the user kept (#207), all linked or none.
          if (others.length === 0) {
            await linkTo(intoId);
          } else {
            await run(() => linkLines({ data: { lineIds: [line.id, ...others], intoId } }));
          }
        }}
        onRefuseRefund={
          expenses.proposals.length === 0
            ? undefined
            : async () => {
                await run(() => refuseRefund({ data: { lineId: line.id } }));
              }
        }
        actions={
          <>
            {/* A line joins an expense from its own: alone, neither linked nor split. */}
            {together || split ? null : (
              <LinkLine
                candidates={candidates}
                search={search}
                onSearchChange={setSearch}
                onOpen={() => setLinking(true)}
                onLink={linkTo}
                error={error}
                locale={locale}
              />
            )}
            {together || funded ? null : (
              <SplitLine
                total={whole}
                categories={tree === undefined ? [] : choicesOf(tree, kind)}
                initial={splitStart(expenses, whole)}
                max={MAX_SHARES}
                subjects={shareSubjects}
                lineSubjects={line.subjects}
                onSplit={(shares) =>
                  run(() =>
                    splitLine({
                      data: {
                        lineId: line.id,
                        shares: shares.map((share) => ({
                          categoryId: share.categoryId,
                          amount: toDecimalString(share.minor, digits),
                          subjectIds: share.subjectIds,
                        })),
                      },
                    }),
                  )
                }
                error={error}
                shareError={shareError}
                locale={locale}
              />
            )}
          </>
        }
        error={error}
        locale={locale}
      />
      {funded ? (
        <LineFundedBy
          fundings={only.fundings.map((funding) => ({
            id: funding.outLineId,
            day: shortDay(funding.bookedOn, locale, currentMonth),
            label: funding.label,
            account: nameOf(funding.account),
            amount: funding.amount,
          }))}
          funded={only.funded}
          net={only.net}
          onOpenLine={onOpen}
          locale={locale}
        />
      ) : null}
    </>
  );
}

/**
 * The planned payment's occurrence a line paid (#282; docs/wireframes, screen 16): its name, a link
 * to its page, the occurrence's day, what was expected and the gap, and Unlink.
 */
function LinePlannedOf({ line, locale }: { line: Line; locale: string }) {
  const queryClient = useQueryClient();
  const { currentMonth } = Route.useRouteContext();
  const planned = line.planned ?? null;

  if (planned === null) {
    return null;
  }

  const { payment } = planned;
  const currency = line.amount.currency;
  const paid = Math.abs(line.amount.minor);

  const expected = m.operationsPlannedExpected({
    amount: amountWords(
      {
        kind: payment.kind,
        amount: { minor: payment.amountMinor, currency },
        tolerance: payment.tolerance,
      },
      locale,
    ),
  });

  const gap = paid - payment.amountMinor;

  return (
    <LinePlanned
      payment={
        <AppLink to="/planned/$plannedId" params={{ plannedId: payment.id }}>
          {payment.name}
        </AppLink>
      }
      day={shortDay(planned.occursOn, locale, currentMonth)}
      expected={
        gap === 0
          ? expected
          : m.operationsPlannedChanged({
              expected,
              gap: formatMoney({ minor: gap, currency }, { locale, sign: "always" }),
            })
      }
      onUnlink={async () => {
        const answer = await unlinkPlanned({
          data: { plannedId: payment.id, day: planned.occursOn },
        }).catch(() => ({ ok: false as const }));

        if (answer.ok) {
          notify.saved({ description: m.operationsPlannedUnlinked({ name: payment.name }) });
        } else {
          notify.failed({});
        }

        await invalidatePlanned(queryClient);
      }}
    />
  );
}

/** Why a note was not saved (#457), worded; `FAILED` when the server failed. */
function noteRefusal(code: NoteRefusalCode | "FAILED"): string {
  switch (code) {
    case "NOTE_TOO_LONG": {
      return m.operationsNoteTooLong({ max: MAX_NOTE });
    }

    case "LINE_NOT_FOUND": {
      return m.operationsTransferLineGone();
    }

    case "FAILED": {
      return m.operationsTransferFailed();
    }
  }
}

/**
 * The user's own words on the open line (#457), written in a dialog. Written, the lines are read
 * again.
 */
function LineNoteOf({ line }: { line: Line }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string>();

  return (
    <LineNote
      note={line.note ?? null}
      maxLength={MAX_NOTE}
      error={error}
      // A refusal is of the last opening's words: the dialog opens with none.
      onOpen={() => setError(undefined)}
      onSave={async (note) => {
        const answer = await noteLine({ data: { lineId: line.id, note } }).catch(() => ({
          ok: false as const,
          code: "FAILED" as const,
        }));

        if (!answer.ok) {
          setError(noteRefusal(answer.code));

          return false;
        }

        setError(undefined);
        await queryClient.invalidateQueries({ queryKey: lineKeys.all });

        return true;
      }}
    />
  );
}

function OpenLine({
  line,
  review,
  transfer,
  expenses,
  balanceAccounts,
  nameOf,
  locale,
  onOpen,
  onClose,
  onRuleJob,
}: {
  line: Line;
  /** In review mode (#35), what Gousset proposes for it, at the top of its detail. */
  review: ReactNode;
  transfer: Transfer;
  expenses: LineExpenses;
  /** The accounts kept by their balance the line may be paired with: none once it is a side. */
  balanceAccounts: ReadonlyArray<BalanceAccountView>;
  nameOf: (account: LineAccount) => string;
  locale: string;
  onOpen: (id: string) => void;
  onClose: () => void;
  /** A rule its correction proposed was applied to the past: its job. */
  onRuleJob: (jobId: string) => void;
}) {
  const { currentMonth } = Route.useRouteContext();
  const twin = line.duplicateOf;
  const source = line.import;

  return (
    <LineDetail
      review={review}
      category={
        line.category === null ? undefined : (
          <LineCategoryPicker line={line} onRuleJob={onRuleJob} />
        )
      }
      categoryFilter={
        line.category === null || line.payback !== null
          ? undefined
          : { id: line.category.id, name: categoryPath(line.category) }
      }
      // A trade's cash line paid no one (#455), nor did a deposit's or a withdrawal's, unless a
      // merchant was found in its label (#482).
      merchant={
        line.trade || (line.cashMove && line.merchant === null) ? undefined : (
          <LineMerchantOf line={line} onRuleJob={onRuleJob} />
        )
      }
      bank={bankAvatarOf(line)}
      restOf={
        line.restOf === null
          ? undefined
          : restOfText(line.restOf, (day) => shortDay(day, locale, currentMonth))
      }
      subjects={<LineSubjectsOf expenses={expenses} />}
      // Keyed apart from the receipts, its sibling: one key for both would double the row.
      note={<LineNoteOf key={`note-${line.id}`} line={line} />}
      planned={<LinePlannedOf line={line} locale={locale} />}
      {...readingOf(line)}
      {...tradeDetailOf(line, locale)}
      {...cashMoveDetailOf(line, nameOf)}
      amount={line.amount}
      account={nameOf(line.account)}
      accountId={line.account.id}
      bookedOn={longDay(line.bookedOn, locale)}
      valueOn={line.valueOn === null ? undefined : longDay(line.valueOn, locale)}
      rawLabel={line.label}
      memo={line.memo ?? undefined}
      counterparty={line.counterpartyName ?? undefined}
      originalAmount={line.originalAmount ?? undefined}
      expiresOn={line.expiresOn === null ? undefined : longDay(line.expiresOn, locale)}
      looksLike={
        twin === null
          ? undefined
          : m.operationsLooksLike({
              day: shortDay(twin.bookedOn, locale, currentMonth),
              label: twin.label,
              amount: formatMoney(twin.amount, { locale }),
            })
      }
      importedFrom={
        source === null
          ? undefined
          : {
              fileName: source.fileName,
              // The day the file was dropped, as the server's clock wrote it (UTC).
              importedOn: longDay(source.importedAt.slice(0, 10), locale),
              period: periodOf(source.periodFrom, source.periodTo, locale),
            }
      }
      origin={line.fromBalance ? m.operationsMadeFromBalance() : undefined}
      valueChange={line.valueChange}
      transfer={
        // A trade's cash moves inside the account: it is never a transfer's side (#455).
        line.trade ? undefined : line.payback === null ? (
          <TransferOf
            line={line}
            transfer={transfer}
            funding={expenses.funding}
            balanceAccounts={transfer.paired === null ? balanceAccounts : []}
            nameOf={nameOf}
            locale={locale}
            onOpen={onOpen}
          />
        ) : (
          <LinePayback
            subject={
              <AppLink to="/subjects/$subjectId" params={{ subjectId: line.payback.id }}>
                {line.payback.name}
              </AppLink>
            }
          />
        )
      }
      expense={
        <ExpenseOf
          line={line}
          expenses={expenses}
          nameOf={nameOf}
          locale={locale}
          onOpen={onOpen}
        />
      }
      receipts={
        // A balance's movement takes no receipt (#347): one attached before stays shown, to delete.
        line.fromBalance && line.receipts.length === 0 ? undefined : (
          <LineReceiptsOf key={line.id} lineId={line.id} receipts={line.receipts} />
        )
      }
      onClose={onClose}
      locale={locale}
    />
  );
}
