import type {
  AccountImportedTo,
  ImportHistory,
  ImportMonth,
  ImportSummary,
} from "@gousset/core/imports";
import { m } from "@gousset/i18n/messages";
import { getLocale } from "@gousset/i18n/runtime";
import type { Locale } from "@gousset/i18n/runtime";
import { Page } from "@gousset/ui/components/app-shell";
import { Button } from "@gousset/ui/components/button";
import { Block } from "@gousset/ui/components/data-block";
import { FileDrop } from "@gousset/ui/components/file-drop";
import type { FileDropStep } from "@gousset/ui/components/file-drop";
import { FormMessage } from "@gousset/ui/components/form-message";
import type { IconName } from "@gousset/ui/components/icon";
import { IconButton } from "@gousset/ui/components/icon-button";
import {
  ImportColumns,
  ImportDone,
  ImportFold,
  ImportWaiting,
} from "@gousset/ui/components/import-history";
import type { ImportDoneRow, ImportWaitingRow } from "@gousset/ui/components/import-history";
import { ImportReach } from "@gousset/ui/components/import-reach";
import type { ImportReachRow } from "@gousset/ui/components/import-reach";
import { Menu, MenuItem } from "@gousset/ui/components/menu";
import { CountChip } from "@gousset/ui/components/review-layout";
import { StatusMessage } from "@gousset/ui/components/status-message";
import { formatCount } from "@gousset/ui/lib/count";
import { noop, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAsyncQueuer } from "@tanstack/react-pacer";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { AppLink } from "@/components/app-link";
import { ColumnsSheet } from "@/components/confirm-columns";
import { ImportContent, doneNote, useUndo } from "@/components/import-content";
import { LibraryNotices } from "@/components/library-notices";
import { formatName, importFailureMessage } from "@/i18n/imports";
import { shortDay } from "@/lib/account-day";
import { loadBlocks } from "@/lib/load-blocks";
import { uploadStatement } from "@/lib/upload";
import { importKeys, importQueries } from "@/queries/imports";

/** The files a statement may be: the drop zone's picker offers these (a drop takes any file). */
const ACCEPT = ".ofx,.qfx,.qif,.xml,.sta,.mt940,.940,.txt,.csv";

/** How many files upload at once; the others wait their turn (TanStack Pacer). */
const UPLOADS_AT_ONCE = 2;

/** How many months before this one are a line each; the earlier ones fold under "Earlier". */
const MONTHS_FOLDED_APART = 3;

/** A file dropped whose upload has not answered yet. */
type Uploading = { readonly key: string; readonly file: File };

/**
 * The waiting import whose question is open over the page, as it was then, and the opening's
 * count: each opening starts from what detection proposed.
 */
type Asking = { readonly key: number; readonly summary: ImportSummary };

export const Route = createFileRoute("/_authed/import")({
  loader: async ({ context: { queryClient } }) => {
    await loadBlocks([
      queryClient
        .ensureQueryData(importQueries.history())
        .then(async (history) =>
          queryClient.ensureInfiniteQueryData(importQueries.month(history.today.slice(0, 7))),
        )
        .then(noop),
      queryClient.ensureQueryData(importQueries.accounts()).then(noop),
    ]);
  },
  component: Import,
});

/** Which plural form a count takes, per language: built once, since building one is slow. */
const plurals = new Map<string, Intl.PluralRules>();

function isOne(count: number, locale: string): boolean {
  const known = plurals.get(locale) ?? new Intl.PluralRules(locale);

  plurals.set(locale, known);

  return known.select(count) === "one";
}

const filesText = (count: number, locale: Locale) =>
  (isOne(count, locale) ? m.importFilesOne : m.importFilesOther)({
    count: formatCount(count, locale),
  });

const newLinesText = (count: number, locale: Locale) =>
  (isOne(count, locale) ? m.importNewLinesOne : m.importNewLinesOther)({
    count: formatCount(count, locale),
  });

/** "November 2026", "Jan 2025": a month as its fold, or as a span of them, says it. */
function monthText(month: string, locale: Locale, form: "long" | "short"): string {
  return new Intl.DateTimeFormat(locale, { month: form, year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
}

/** "Dec 1 to Dec 7": the days a statement covers; `null` while unknown. */
function period(summary: ImportSummary, locale: Locale, today: string): string | null {
  const { periodFrom, periodTo } = summary;

  if (periodFrom === null || periodTo === null) {
    return null;
  }

  return m.importPeriod({
    from: shortDay(periodFrom, locale, today),
    to: shortDay(periodTo, locale, today),
  });
}

/** What is known of a waiting file: "OFX · Livret A · Dec 1 to Dec 7 · 9 lines". */
function waitingFacts(summary: ImportSummary, locale: Locale, today: string): string {
  const lines = summary.linesRead;

  return [
    formatName(summary.format),
    summary.account?.name ?? null,
    period(summary, locale, today),
    lines === 0
      ? null
      : (isOne(lines, locale) ? m.importLinesOne : m.importLinesOther)({
          count: formatCount(lines, locale),
        }),
  ]
    .filter((fact) => fact !== null)
    .join(" · ");
}

/** A finished file's menu: undoing its import. */
function DoneMenu({ summary }: { summary: ImportSummary }) {
  const undo = useUndo(summary);

  return (
    <Menu
      align="end"
      trigger={
        <IconButton icon="more" size="sm" label={m.importDoneActions({ file: summary.fileName })} />
      }
    >
      <MenuItem icon="undo" onSelect={undo}>
        {m.importUndo()}
      </MenuItem>
    </Menu>
  );
}

/** A finished file, one line (#510, decision 2). */
function doneRow(summary: ImportSummary, locale: Locale, today: string): ImportDoneRow {
  const undone = summary.status === "undone";
  const day = summary.createdAt.slice(0, 10);
  const account = summary.account;

  return {
    id: summary.id,
    file: summary.fileName,
    facts: [account?.name ?? null, period(summary, locale, today)]
      .filter((fact) => fact !== null)
      .join(" · "),
    added: undone ? null : m.importDoneAdded({ count: formatCount(summary.linesAdded, locale) }),
    known: undone
      ? null
      : m.importDoneKnown({ count: formatCount(summary.linesDuplicate, locale) }),
    undone: undone ? m.importStateUndone() : undefined,
    review:
      undone || summary.linesHeld === 0 || account === null ? undefined : (
        <AppLink to="/operations" search={{ review: true, account: account.id }}>
          {m.importDoneReview({ count: formatCount(summary.linesHeld, locale) })}
        </AppLink>
      ),
    day: day === today ? m.importDoneToday() : shortDay(day, locale, today),
    note: undone ? undefined : doneNote(summary),
    actions: undone ? undefined : <DoneMenu summary={summary} />,
  };
}

/** A month's finished files, newest first, read once shown; more on demand. */
function MonthFiles({
  month,
  today,
  separator,
}: {
  month: string;
  today: string;
  separator?: string;
}) {
  const locale = getLocale();

  const { data, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery(
    importQueries.month(month),
  );

  const files = data?.pages.flatMap((page) => page.imports) ?? [];

  return (
    <>
      <ImportDone
        label={monthText(month, locale, "long")}
        month={separator}
        rows={files.map((summary) => doneRow(summary, locale, today))}
      />
      {hasNextPage ? (
        <div className="pt-3">
          <Button
            variant="quiet"
            size="sm"
            loading={isFetchingNextPage}
            onClick={() => void fetchNextPage()}
          >
            {m.importDoneMore()}
          </Button>
        </div>
      ) : null}
    </>
  );
}

function MonthFold({ month, today }: { month: ImportMonth; today: string }) {
  const locale = getLocale();

  return (
    <ImportFold
      title={monthText(month.month, locale, "long")}
      summary={`${filesText(month.files, locale)} · ${newLinesText(month.linesAdded, locale)}`}
    >
      <MonthFiles month={month.month} today={today} />
    </ImportFold>
  );
}

/**
 * The files imported (#510, decisions 2 and 3): this month's as rows, the three months before it
 * a line each, the earlier ones under "Earlier".
 */
function Imported({ history }: { history: ImportHistory }) {
  const locale = getLocale();
  const current = history.today.slice(0, 7);
  const months = history.months;
  const files = months.reduce((sum, each) => sum + each.files, 0);
  const first = months.at(-1);
  // This month's files are rows; a later month is only a harness's day fixed before the import's.
  const recent = months.filter((each) => each.month >= current);
  const before = months.filter((each) => each.month < current);
  const apart = before.slice(0, MONTHS_FOLDED_APART);
  const earlier = before.slice(MONTHS_FOLDED_APART);
  const oldest = earlier.at(-1);
  const newest = earlier.at(0);

  return (
    <Block
      title={m.importDoneTitle()}
      aside={
        first === undefined
          ? undefined
          : (isOne(files, locale) ? m.importDoneSinceOne : m.importDoneSinceOther)({
              count: formatCount(files, locale),
              month: monthText(first.month, locale, "short"),
            })
      }
    >
      <div className="flex flex-col">
        {recent.map((month) => (
          <MonthFiles
            key={month.month}
            month={month.month}
            today={history.today}
            separator={monthText(month.month, locale, "long")}
          />
        ))}
        {apart.map((month) => (
          <MonthFold key={month.month} month={month} today={history.today} />
        ))}
        {oldest === undefined || newest === undefined ? null : (
          <ImportFold
            title={m.importFoldEarlier()}
            summary={m.importFoldEarlierSummary({
              files: filesText(
                earlier.reduce((sum, each) => sum + each.files, 0),
                locale,
              ),
              from: monthText(oldest.month, locale, "short"),
              to: monthText(newest.month, locale, "short"),
            })}
          >
            {earlier.map((month) => (
              <MonthFold key={month.month} month={month} today={history.today} />
            ))}
          </ImportFold>
        )}
      </div>
    </Block>
  );
}

/** An account kind's icon, as the accounts' column draws it. */
const KIND_ICONS = {
  current: "bank",
  savings: "savings",
  card: "card",
  investment: "investments",
  loan: "loan",
  benefit: "wallet",
} as const satisfies { readonly [Kind in AccountImportedTo["kind"]]: IconName };

function reachText(account: AccountImportedTo, locale: Locale, today: string): string {
  switch (account.asks) {
    case "schedule":
      return m.importReachSchedule();
    case "hand":
      return m.importReachHand();
    case "statements":
      return account.importedTo === null
        ? m.importReachNone()
        : shortDay(account.importedTo, locale, today);
  }
}

/** How far each account is imported (#510, decision 4): those behind first. */
function Accounts({ history }: { history: ImportHistory }) {
  const locale = getLocale();

  const rows = history.accounts.map((account): ImportReachRow => ({
    id: account.id,
    name: account.name,
    icon: KIND_ICONS[account.kind],
    reach: reachText(account, locale, history.today),
    behind: account.behind,
    quiet: account.asks !== "statements",
  }));

  const closed = history.closed.map((each) =>
    m.importReachClosed({
      account: each.name,
      day: shortDay(each.closedOn, locale, history.today),
    }),
  );

  return (
    <Block title={m.importAccountsTitle()} aside={m.importAccountsAside()}>
      <ImportReach
        label={m.importAccountsLabel()}
        rows={rows}
        foot={closed.length === 0 ? undefined : closed.join(" ")}
      />
    </Block>
  );
}

const FIRST_STEPS = (): ReadonlyArray<FileDropStep> => [
  { icon: "file", title: m.importStepFormatsTitle(), text: m.importStepFormatsText() },
  { icon: "bank", title: m.importStepAccountTitle(), text: m.importStepAccountText() },
  { icon: "password", title: m.importStepStaysTitle(), text: m.importStepStaysText() },
];

function Import() {
  const queryClient = useQueryClient();
  const { data: history } = useQuery(importQueries.history());
  const [uploading, setUploading] = useState<ReadonlyArray<Uploading>>([]);
  const [notice, setNotice] = useState<string>();
  const [refusals, setRefusals] = useState<ReadonlyArray<string>>([]);
  // The last question opened stays drawn while it closes, so that it leaves as it came.
  const [asking, setAsking] = useState<Asking>();
  const [open, setOpen] = useState(false);
  const locale = getLocale();
  const today = history?.today ?? "";

  const ask = (summary: ImportSummary) => {
    setAsking({ key: (asking?.key ?? 0) + 1, summary });
    setOpen(true);
  };

  const upload = async (item: Uploading) => {
    const answer = await uploadStatement(item.file, null);

    if ("refused" in answer) {
      setRefusals((shown) => [
        ...shown,
        m.importFileRefused({ file: item.file.name, reason: importFailureMessage(answer.refused) }),
      ]);
    } else if (answer.sameFile !== null) {
      setNotice(
        m.importSameFile({
          file: answer.sameFile.fileName,
          date: shortDay(answer.sameFile.importedAt.slice(0, 10), locale, today),
        }),
      );
    }

    await queryClient.invalidateQueries({ queryKey: importKeys.list() });
    setUploading((shown) => shown.filter((other) => other.key !== item.key));
  };

  const queue = useAsyncQueuer(upload, { concurrency: UPLOADS_AT_ONCE, started: true });

  function add(files: ReadonlyArray<File>) {
    setRefusals([]);
    setNotice(undefined);

    const items = files.map((file) => ({ key: crypto.randomUUID(), file }));

    setUploading((shown) => [...items, ...shown]);

    for (const item of items) {
      queue.addItem(item);
    }
  }

  const waiting: ReadonlyArray<ImportWaitingRow> = [
    ...uploading.map((item): ImportWaitingRow => ({
      id: item.key,
      file: item.file.name,
      facts: m.importStateUploading(),
    })),
    ...(history?.waiting ?? []).map((summary): ImportWaitingRow => ({
      id: summary.id,
      file: summary.fileName,
      facts: waitingFacts(summary, locale, today),
      content: <ImportContent summary={summary} onAsk={() => ask(summary)} />,
    })),
  ];

  // The first import (Sam): the zone larger, what to know before it, nothing else to show.
  const first = history !== undefined && history.months.length === 0 && waiting.length === 0;

  return (
    <Page title={m.importTitle()}>
      {first ? (
        <FileDrop
          label={m.importDropFirstLabel()}
          description={m.importDropFirstDescription()}
          accept={ACCEPT}
          onFiles={add}
          steps={FIRST_STEPS()}
        />
      ) : (
        <FileDrop
          label={m.importDropLabel()}
          description={m.importDropDescription()}
          accept={ACCEPT}
          onFiles={add}
        />
      )}
      <StatusMessage message={notice} />
      {refusals.map((refusal) => (
        <FormMessage key={refusal} message={refusal} />
      ))}
      <LibraryNotices />
      {history === undefined || first ? null : (
        <ImportColumns aside={<Accounts history={history} />}>
          {waiting.length === 0 ? null : (
            <Block
              title={m.importWaitingTitle()}
              badge={<CountChip>{formatCount(waiting.length, locale)}</CountChip>}
            >
              <ImportWaiting label={m.importWaitingTitle()} rows={waiting} />
            </Block>
          )}
          {history.months.length === 0 ? null : <Imported history={history} />}
        </ImportColumns>
      )}
      {asking === undefined ? null : (
        <ColumnsSheet
          key={asking.key}
          summary={asking.summary}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </Page>
  );
}
