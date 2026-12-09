import { listedBy, termsShown } from "@gousset/core/planned-values";
import { m } from "@gousset/i18n/messages";
import { Block, Page, ScreenBlock } from "@gousset/ui/components/app-shell";
import { Button } from "@gousset/ui/components/button";
import { EmptyState } from "@gousset/ui/components/empty-state";
import { PlannedList } from "@gousset/ui/components/planned-list";
import { SegmentedChoice } from "@gousset/ui/components/segmented-choice";
import { Select } from "@gousset/ui/components/select";
import { StatusMessage } from "@gousset/ui/components/status-message";
import { usePageLanguage } from "@gousset/ui/hooks/use-page-language";
import { FlagListSkeleton } from "@gousset/ui/components/flag-list";
import { RecurringListSkeleton } from "@gousset/ui/components/recurring-list";
import { noop, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Effect, Option, Schema } from "effect";
import { useDeferredValue, useState } from "react";

import { PlannedRowLink } from "@/components/app-link";
import { DataBlock } from "@/components/data-block";
import { MonthCalendar, MonthSubscriptions } from "@/components/month-recurring";
import { MonthSwitch } from "@/components/month-switch";
import { PlannedSheet } from "@/components/planned-sheet";
import { shortDay } from "@/lib/account-day";
import { merchantAvatar } from "@/lib/merchant-logo";
import {
  amountWords,
  latestDetail,
  rhythmWords,
  shortAmountWords,
  stateWords,
} from "@/lib/planned-words";
import { loadBlocks } from "@/lib/load-blocks";
import { Month } from "@/lib/month";
import { monthQueries } from "@/queries/month";
import { plannedQueries } from "@/queries/planned";

/** A search value that cannot be read is left out, rather than refusing the page. */
const lenient = <S extends Schema.Top>(schema: S) =>
  Schema.optional(
    Schema.UndefinedOr(schema).pipe(
      Schema.catchDecoding(() => Effect.succeed(Option.some(undefined))),
    ),
  );

/**
 * The page's address: the state shown (`?shown=paused`, active when it names none), an account
 * (`?account=<id>`, every account when none), as an account's "See all" opens it, and the month
 * whose recurring payments and subscriptions it shows (`?month=2026-10`, today's when none, #508).
 */
const PlannedSearch = Schema.Struct({
  shown: lenient(Schema.Literals(["active", "paused", "ended"])),
  account: lenient(Schema.String),
  month: lenient(Month),
});

/** The month the recurring blocks show: the address's, never one to come; today's when none. */
const recurringMonth = (asked: string | undefined, currentMonth: string) =>
  asked === undefined || asked > currentMonth ? currentMonth : asked;

/**
 * The planned payments (#282; docs/wireframes, screen 12): what the user knows in advance, by the
 * next occurrence, with filters on their state (active, paused, ended, each with its count) and on
 * the account; ended ones keep their past and stay findable here. A row puts the name first (#485),
 * says its account only while every account is shown, and opens the payment's page.
 * "New planned payment", beside the title, opens the side sheet (screen 13). Under the list, the
 * month's recurring payments' calendar and its subscriptions to answer on (today's month, or the
 * address's `month`), which the Overview held until #508, under a month switch of their own (#515).
 *
 * Motion: none of its own. The switch's label, the calendar and the subscriptions' rows move as
 * `MonthSwitcher`, `RecurringCalendar` and `RecurringList` do. The screen fades in as any screen does (200 ms); the filter's colours
 * change in 200 ms (`SegmentedChoice`); a row's background shows on hover in 150 ms; the sheet slides
 * in from its edge in 300 ms and out in 200 ms (`PlannedEditor`); each cut under reduced motion.
 */
export const Route = createFileRoute("/_authed/planned/")({
  validateSearch: Schema.toStandardSchemaV1(PlannedSearch),
  loaderDeps: ({ search }) => ({ month: search.month }),
  loader: async ({ context: { queryClient, currentMonth }, deps }) => {
    // The month's calendar and subscriptions wait in their own blocks (#508).
    void loadBlocks([
      queryClient
        .ensureQueryData(monthQueries.recurring(recurringMonth(deps.month, currentMonth)))
        .then(noop),
    ]);
    await queryClient.ensureQueryData(plannedQueries.list());
  },
  component: PlannedPage,
});

/**
 * A month's recurring payments, under the list (#508): their calendar, and the subscriptions and
 * instalment plans to answer on, as the Overview showed them before 1.0, after the switch that
 * picks their month (#515), as the Overview's does.
 */
function MonthRecurring() {
  const { currentMonth } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  // Changing month keeps the month on screen until the next one has its data.
  const month = useDeferredValue(recurringMonth(search.month, currentMonth));

  return (
    <>
      <div className="flex max-md:*:flex-1 max-md:*:justify-between">
        <MonthSwitch
          month={month}
          currentMonth={currentMonth}
          onChange={(next) =>
            void navigate({
              search: { ...search, month: next === currentMonth ? undefined : next },
              resetScroll: false,
            })
          }
        />
      </div>
      <DataBlock
        title={m.reviewCalendarTitle()}
        foldOnPhone
        skeleton={<FlagListSkeleton rows={3} />}
        resetKey={month}
      >
        <MonthCalendar month={month} />
      </DataBlock>
      <DataBlock
        title={m.reviewRecurringTitle()}
        foldOnPhone
        skeleton={<RecurringListSkeleton />}
        resetKey={month}
      >
        <MonthSubscriptions month={month} />
      </DataBlock>
    </>
  );
}

function PlannedPage() {
  const { data: list } = useSuspenseQuery(plannedQueries.list());
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const locale = usePageLanguage();
  const shown = search.shown ?? "active";
  // A new sheet each time it opens; the last one stays drawn while it closes.
  const [sheet, setSheet] = useState({ key: 0, open: false });

  const accounts = [
    ...new Map(list.payments.map(({ payment }) => [payment.account.id, payment.account])).values(),
  ];

  const onAccount = list.payments.filter(
    ({ payment }) => search.account === undefined || payment.account.id === search.account,
  );

  const counts = { active: 0, paused: 0, ended: 0 };

  for (const { status } of onAccount) {
    counts[status] += 1;
  }

  // By the next occurrence, those with none (ended, or nothing to come) last, by name.
  const rows = listedBy(list.payments, { status: shown, accountId: search.account });

  const newButton = (
    <Button icon="add" onClick={() => setSheet({ key: sheet.key + 1, open: true })}>
      {m.plannedNew()}
    </Button>
  );

  const newSheet =
    sheet.key === 0 ? null : (
      <PlannedSheet
        key={sheet.key}
        open={sheet.open}
        onOpenChange={(open) => setSheet({ ...sheet, open })}
        subject={{ kind: "new", today: list.today, accountId: search.account ?? null }}
        onSaved={(saved) =>
          void navigate({ to: "/planned/$plannedId", params: { plannedId: saved.id } })
        }
      />
    );

  if (list.payments.length === 0) {
    return (
      <Page title={m.plannedTitle()}>
        <ScreenBlock>
          <EmptyState
            icon="planned"
            title={m.plannedEmptyTitle()}
            description={m.plannedEmptyDescription()}
            links={newButton}
          />
        </ScreenBlock>
        <MonthRecurring />
        {newSheet}
      </Page>
    );
  }

  const day = (value: string) => shortDay(value, locale, list.today);

  return (
    <Page title={m.plannedTitle()} actions={newButton}>
      <Block title={m.plannedListTitle()} description={m.plannedListDescription()}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <SegmentedChoice
            label={m.plannedShown()}
            value={shown}
            choices={[
              { value: "active", label: m.plannedShownActive({ count: counts.active }) },
              { value: "paused", label: m.plannedShownPaused({ count: counts.paused }) },
              { value: "ended", label: m.plannedShownEnded({ count: counts.ended }) },
            ]}
            onChange={(next) =>
              void navigate({ search: { ...search, shown: next === "active" ? undefined : next } })
            }
          />
          {accounts.length < 2 ? null : (
            <div className="w-56">
              <Select
                label={m.plannedAccount()}
                hideLabel
                items={[
                  { value: "all", label: m.plannedAllAccounts() },
                  ...accounts.map((account) => ({ value: account.id, label: account.name })),
                ]}
                value={search.account ?? "all"}
                onValueChange={(value) =>
                  void navigate({
                    search: {
                      ...search,
                      account: value === "all" || value === null ? undefined : value,
                    },
                  })
                }
              />
            </div>
          )}
        </div>
        {rows.length === 0 ? (
          <StatusMessage message={m.plannedNoneShown()} />
        ) : (
          <PlannedList label={m.plannedListTitle()}>
            {rows.map(({ payment, next, latest }) => {
              const shownTerms = { kind: payment.kind, ...termsShown(payment, next) };

              return (
                <PlannedRowLink
                  key={payment.id}
                  to="/planned/$plannedId"
                  params={{ plannedId: payment.id }}
                  name={payment.name}
                  avatar={payment.merchant === null ? undefined : merchantAvatar(payment.merchant)}
                  income={payment.kind === "income"}
                  // On one account alone, every row would repeat it (#485).
                  account={search.account === undefined ? payment.account.name : undefined}
                  rhythm={rhythmWords(payment.schedule, locale)}
                  next={next === null ? undefined : day(next.dueOn)}
                  amount={amountWords(shownTerms, locale)}
                  shortAmount={shortAmountWords(shownTerms, locale)}
                  latest={
                    latest === null
                      ? undefined
                      : {
                          ...stateWords(latest.state),
                          detail: latestDetail(latest, locale, list.today),
                        }
                  }
                />
              );
            })}
          </PlannedList>
        )}
      </Block>
      <MonthRecurring />
      {newSheet}
    </Page>
  );
}
