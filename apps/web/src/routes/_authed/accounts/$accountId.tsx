import type {
  AccountDetail,
  DayBalance,
  EnvelopeFigures,
  LineRow,
  LoanSchedule,
} from "@gousset/core";
import { listedBy, termsShown } from "@gousset/core/planned-values";
import { m } from "@gousset/i18n/messages";
import { AccountDetails } from "@gousset/ui/components/account-details";
import { AccountEnvelope } from "@gousset/ui/components/account-envelope";
import {
  AccountFirstBlock,
  AccountHeadline,
  AccountHeadlineSkeleton,
  AccountPart,
  ShareBar,
} from "@gousset/ui/components/account-headline";
import type { AccountFigure } from "@gousset/ui/components/account-headline";
import { AccountMonths, AccountMonthsSkeleton } from "@gousset/ui/components/account-months";
import type { AccountLineFold, AccountMonthLine } from "@gousset/ui/components/account-months";
import { AccountQuestion } from "@gousset/ui/components/account-question";
import { AccountSettings } from "@gousset/ui/components/account-settings";
import { Page, ScreenBlock } from "@gousset/ui/components/app-shell";
import { BalanceChart } from "@gousset/ui/components/balance-chart";
import { BalanceCheck } from "@gousset/ui/components/balance-check";
import { BenefitCredits } from "@gousset/ui/components/benefit-credits";
import { Button } from "@gousset/ui/components/button";
import { DatePicker } from "@gousset/ui/components/date-picker";
import { AlertDialog, Dialog } from "@gousset/ui/components/dialog";
import { EmptyState } from "@gousset/ui/components/empty-state";
import { Block } from "@gousset/ui/components/data-block";
import { FormMessage } from "@gousset/ui/components/form-message";
import { IconButton } from "@gousset/ui/components/icon-button";
import {
  InvestmentHeadline,
  PositionsTable,
  PositionsTableSkeleton,
} from "@gousset/ui/components/investments";
import { List } from "@gousset/ui/components/list";
import { LoanScheduleSkeleton } from "@gousset/ui/components/loan-schedule";
import { Menu, MenuItem } from "@gousset/ui/components/menu";
import { MoneyField } from "@gousset/ui/components/money-field";
import { Select } from "@gousset/ui/components/select";
import { StatusMessage } from "@gousset/ui/components/status-message";
import { usePageLanguage } from "@gousset/ui/hooks/use-page-language";
import { formatMoney } from "@gousset/ui/lib/money";
import type { Money } from "@gousset/ui/lib/money";
import { useQueries, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, notFound, useNavigate } from "@tanstack/react-router";
import { Suspense, useRef, useState } from "react";

import { AccountForm, accountFormInput } from "@/components/account-form";
import { AppButtonLink, AppLink, ListRowLink } from "@/components/app-link";
import type { AccountFormResult, AccountFormValues } from "@/components/account-form";
import { DataBlock } from "@/components/data-block";
import { LoanScheduleBlock } from "@/components/loan-schedule-block";
import {
  closeAccount,
  deleteAccount,
  editAccount,
  forgetAccountIdentifier,
  getAccountDeletion,
  noteAccountBalance,
  removeAccountBalance,
  reopenAccount,
  setCreditExpiry,
} from "@/functions/accounts";
import type { AccountDeletionView } from "@/functions/accounts";
import { accountDeletionDescription, accountHoldingsMessage } from "@/i18n/account-deletion";
import { accountRefusalMessage } from "@/i18n/messages";
import { longDay, shortDay } from "@/lib/account-day";
import { accountFolds } from "@/lib/account-folds";
import type { AccountFoldPeriod } from "@/lib/account-folds";
import { accountChoiceLabel, lockedWords } from "@/lib/account-labels";
import { benefitCreditsOf, creditOrderLabel, expiringFigure } from "@/lib/benefit-credits";
import { shownPath } from "@/lib/categories";
import { categoryPath } from "@/lib/categories";
import { avatarOf, readingOf } from "@/lib/line-reading";
import { amountWords, markOfPlanned, stateWords } from "@/lib/planned-words";
import { positionRowOf, pricesOf, shareOf, valueOf } from "@/lib/position-prices";
import { accountReturnsOf, employerPaid } from "@/lib/returns";
import { cashMoveReading, tradeReading } from "@/lib/trade-words";
import { whileBusy } from "@/lib/while-busy";
import { accountKeys } from "@/queries/account-keys";
import { accountQueries, invalidateAccounts } from "@/queries/accounts";
import { invalidateCategories } from "@/queries/categories";
import { investmentQueries } from "@/queries/investments";
import { lineQueries } from "@/queries/lines";
import { loanQueries } from "@/queries/loans";
import { plannedQueries } from "@/queries/planned";
import { invalidateRules } from "@/queries/rules";

// An account's page (#509; docs/prototypes/1.0/02-account.html): arriving from Accounts, "what is
// this account at, and is it right?". The answer depends on the kind, so the first block is the
// kind's own (decision 1): a current account's balance today with what came in and went out this
// month, a card's next debit and its last debits, a savings account's balance under its cap, a
// loan's capital owed with its next instalment, a benefit account's usable money and when it
// expires, an investment account's value with its positions, a closed account's day and where its
// money went, an account just added what it will show. In and out of the month only where money
// moves through the account (decision 2); a chart of the last 12 months in steps, with euros and
// years, but for a card (decision 3). Then what is shared: the lines, read as Operations reads them,
// the latest month open and the older ones folded (decisions 5 and 10), and the details folded to
// one row at the bottom (decision 8).
//
// Motion: none of its own. The details unfold in place in 250 ms (`AccountDetails`), a fold of
// lines opens at once, a chart's line is uncovered in 300 ms and a figure that changes rolls its
// digits (200 ms); dialogs and menus move as theirs do. Everything is cut under reduced motion.

export const Route = createFileRoute("/_authed/accounts/$accountId")({
  loader: async ({ context: { queryClient }, params }) => {
    const [detail] = await Promise.all([
      queryClient.ensureQueryData(accountQueries.page(params.accountId)),
      queryClient.ensureQueryData(accountQueries.list()),
      queryClient.ensureQueryData(plannedQueries.list()),
    ]);

    if (!detail.ok) {
      // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router's not-found signal is a plain object it catches by design.
      throw notFound();
    }
  },
  notFoundComponent: AccountNotFound,
  component: AccountPage,
});

function AccountNotFound() {
  return (
    <Page title={m.accountNotFoundTitle()}>
      <ScreenBlock>
        <EmptyState
          icon="accounts"
          title={m.accountNotFoundTitle()}
          description={m.accountNotFoundDescription()}
        />
      </ScreenBlock>
    </Page>
  );
}

/** The detail, unwrapped: the loader already turned a refusal into "not found" before this runs. */
function useAccountDetail(accountId: string) {
  const { data } = useSuspenseQuery(accountQueries.page(accountId));

  if (!data.ok) {
    // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router's not-found signal is a plain object it catches by design.
    throw notFound();
  }

  return data.account;
}

type Detail = ReturnType<typeof useAccountDetail>;

/** What the page heads with: the account's kind, or closed, or just added with nothing yet. */
type PageKind = AccountDetail["account"]["kind"] | "closed" | "new";

function pageKindOf(detail: Detail): PageKind {
  const { account } = detail;

  if (account.closedOn !== null) {
    return "closed";
  }

  // Just added: no statement, no line, no balance noted, nothing on it.
  const empty =
    account.statementsUntil === null &&
    detail.months.length === 0 &&
    detail.noted.length === 0 &&
    detail.balance.minor === 0 &&
    account.kind !== "loan";

  return empty ? "new" : account.kind;
}

/** A day with its year: "Dec 8, 2025". */
const dayWithYear = (day: string, locale: string) => shortDay(day, locale, "");

/** A month's name, as a figure's label says it: "December". */
const monthName = (day: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );

const isOne = (count: number, locale: string) =>
  new Intl.PluralRules(locale).select(count) === "one";

/** "64 lines". */
const linesWords = (count: number, locale: string) =>
  isOne(count, locale) ? m.accountLinesOne({ count }) : m.accountLinesOther({ count });

/** The line under the title: the bank, the kind, and how far its statements go. */
function captionOf(detail: Detail, kind: PageKind, locale: string): string {
  const { account } = detail;
  const until = account.statementsUntil;

  const kept =
    kind === "closed"
      ? m.accountCaptionClosed()
      : account.kind === "loan"
        ? m.accountCaptionSchedule()
        : until === null
          ? m.accountCaptionNoStatement()
          : m.accountCaptionStatementTo({ day: shortDay(until.day, locale, detail.day) });

  const what =
    account.settlesInto === null
      ? accountChoiceLabel(account.choice).toLocaleLowerCase(locale)
      : m.accountCaptionDebitedFrom({ account: account.settlesInto.name });

  return [account.institution, what, kept].filter((part) => part !== null).join(" · ");
}

function AccountPage() {
  const { accountId } = Route.useParams();
  const detail = useAccountDetail(accountId);
  const { account } = detail;
  const kind = pageKindOf(detail);
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closedOn, setClosedOn] = useState(detail.day);
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeError, setCloseError] = useState<string>();
  const [reopenError, setReopenError] = useState<string>();
  const [deletion, setDeletion] = useState<AccountDeletionView>();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string>();
  const navigate = useNavigate();
  const locale = usePageLanguage();
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteOpened, setNoteOpened] = useState(0);
  const [noteSaved, setNoteSaved] = useState<string>();
  // Each press of "Replace the schedule" opens the loan's sheet afresh.
  const [scheduleAsked, setScheduleAsked] = useState(0);

  const { data: list } = useSuspenseQuery(accountQueries.list());

  // A loan's schedule, once it has one, is replaced from the header; the block says how to add one.
  const { data: loan } = useQuery({
    ...loanQueries.schedule(accountId),
    enabled: account.kind === "loan",
  });

  const scheduled = loan?.ok === true && loan.schedule !== null;

  const settlesIntoChoices = list.groups
    .flatMap((group) => group.accounts)
    .filter((candidate) => candidate.kind === "current" && candidate.id !== account.id)
    .map((candidate) => ({ id: candidate.id, name: candidate.name }));

  function openNote() {
    setNoteOpened((count) => count + 1);
    setNoteOpen(true);
  }

  async function handleEdit(values: AccountFormValues): Promise<AccountFormResult> {
    try {
      const result = await editAccount({
        data: { accountId: account.id, settings: accountFormInput(values) },
      });

      if (!result.ok) {
        return result;
      }

      const movementsRemade = account.mode === "balance" || values.mode === "balance";

      // Kept by its balance, before or now: its movements were made again, which the months and
      // the categories count.
      await Promise.all([
        invalidateAccounts(queryClient),
        ...(movementsRemade ? [invalidateCategories(queryClient)] : []),
      ]);

      return { ok: true };
    } catch {
      return { ok: false, code: "UNKNOWN" };
    }
  }

  async function handleClose() {
    const result = await whileBusy(setCloseBusy, () =>
      closeAccount({ data: { accountId: account.id, closedOn } }),
    );

    if (!result.ok) {
      setCloseError(accountRefusalMessage(result.code));

      return;
    }

    setCloseError(undefined);
    await invalidateAccounts(queryClient);
    setCloseOpen(false);
  }

  async function handleReopen() {
    const result = await reopenAccount({ data: { accountId: account.id } });

    if (!result.ok) {
      setReopenError(accountRefusalMessage(result.code));

      return;
    }

    setReopenError(undefined);
    await invalidateAccounts(queryClient);
  }

  // What it holds is read first: an account that holds anything is refused here, saying what it
  // holds, and only one that holds nothing is asked about, naming the rules turned off with it.
  async function handleAskDelete() {
    const result = await getAccountDeletion({ data: { accountId: account.id } });

    if (!result.ok) {
      setDeleteError(accountRefusalMessage(result.code));

      return;
    }

    if (result.deletion.holdings.length > 0) {
      setDeleteError(accountHoldingsMessage(account, result.deletion.holdings, locale));

      return;
    }

    setDeleteError(undefined);
    setDeletion(result.deletion);
    setDeleteOpen(true);
  }

  async function handleDelete() {
    const result = await deleteAccount({ data: { accountId: account.id } });

    if (result.ok) {
      await navigate({ to: "/accounts" });
      // Gone: its page is never read again, and the list and the rules are.
      queryClient.removeQueries({ queryKey: accountKeys.of(account.id) });
      await Promise.all([invalidateAccounts(queryClient), invalidateRules(queryClient)]);

      return;
    }

    setDeleteError(
      result.code === "ACCOUNT_NOT_EMPTY"
        ? accountHoldingsMessage(account, result.holdings, locale)
        : accountRefusalMessage(result.code),
    );
  }

  const imports = account.kind !== "loan" && account.kind !== "investment" && kind !== "closed";

  return (
    <Page
      title={account.name}
      description={captionOf(detail, kind, locale)}
      actions={
        <>
          {account.mode === "balance" && kind !== "new" ? (
            <Button variant="secondary" onClick={openNote}>
              {m.accountBlockNoteBalance()}
            </Button>
          ) : null}
          {imports && kind !== "new" && account.mode === "lines" ? (
            <AppButtonLink to="/import" variant="secondary">
              {m.accountImport()}
            </AppButtonLink>
          ) : null}
          {scheduled && kind !== "closed" ? (
            <Button
              variant="secondary"
              icon="retry"
              onClick={() => setScheduleAsked((count) => count + 1)}
            >
              {m.loanScheduleReplace()}
            </Button>
          ) : null}
          {account.kind === "investment" ? (
            <AppButtonLink to="/investments" search={{ account: account.id }} variant="secondary">
              {m.accountOnInvestments()}
            </AppButtonLink>
          ) : null}
          <Menu align="end" trigger={<IconButton icon="more" label={m.accountMore()} />}>
            {account.closedOn === null ? (
              <MenuItem
                onSelect={() => {
                  setClosedOn(detail.day);
                  setCloseError(undefined);
                  setCloseOpen(true);
                }}
              >
                {m.accountClose()}
              </MenuItem>
            ) : (
              <MenuItem onSelect={handleReopen}>{m.accountReopen()}</MenuItem>
            )}
            <MenuItem icon="delete" destructive onSelect={handleAskDelete}>
              {m.accountDelete()}
            </MenuItem>
          </Menu>
        </>
      }
    >
      <FormMessage message={reopenError} />
      <FormMessage message={deleteError} />
      <StatusMessage message={noteSaved} />
      <FirstBlock
        accountId={accountId}
        kind={kind}
        onNote={openNote}
        onEdit={() => setEditOpen(true)}
      />
      {account.kind === "loan" ? (
        <DataBlock
          title={m.accountBlockSchedule()}
          skeleton={<LoanScheduleSkeleton />}
          resetKey={accountId}
        >
          <LoanScheduleBlock accountId={accountId} asked={scheduleAsked} />
        </DataBlock>
      ) : null}
      {detail.credits === null ? null : (
        <Block title={m.accountBlockCredits()} aside={creditOrderLabel(detail.credits.order)}>
          <Credits accountId={accountId} />
        </Block>
      )}
      {account.kind === "investment" ? (
        <DataBlock
          title={m.investmentsBlockPositions()}
          skeleton={<PositionsTableSkeleton />}
          resetKey={accountId}
        >
          <Positions accountId={accountId} />
        </DataBlock>
      ) : null}
      {account.kind === "current" ? <AccountPlanned accountId={accountId} /> : null}
      {account.kind === "loan" || account.kind === "investment" || kind === "new" ? null : (
        <Block
          title={account.kind === "card" ? m.accountPurchasesTitle() : m.accountBlockLines()}
          aside={
            <AppLink to="/operations" search={{ account: accountId }}>
              {m.accountLinesAll()}
            </AppLink>
          }
        >
          <Lines accountId={accountId} />
        </Block>
      )}
      <AccountDetails title={m.accountDetails()} summary={detailsSummary(detail, locale)}>
        <Settings accountId={accountId} onEdit={() => setEditOpen(true)} />
      </AccountDetails>
      {account.mode === "balance" ? (
        <NoteBalanceDialog
          // Each opening starts from today's day and an empty amount, with no past refusal.
          key={noteOpened}
          open={noteOpen}
          onOpenChange={setNoteOpen}
          accountId={accountId}
          currency={account.currency}
          day={detail.day}
          noted={detail.noted}
          onSaved={setNoteSaved}
        />
      ) : null}
      <AccountForm
        key={account.id}
        open={editOpen}
        onOpenChange={setEditOpen}
        title={m.accountFormEditTitle()}
        submitLabel={m.accountFormSaveSubmit()}
        initial={{
          name: account.name,
          choice: account.choice,
          institution: account.institution ?? "",
          currency: account.currency,
          mode: account.mode,
          openingBalanceMinor: account.openingBalance.minor,
          openedOn: account.openedOn,
          settlesIntoAccountId: account.settlesInto?.id ?? null,
          creditOrder: account.creditOrder,
          balanceCategoryId: account.balanceCategory?.id ?? null,
          topUpDays: account.topUpDays,
          topUpCapMinor: account.topUpCap?.minor ?? null,
          issuerAliases: account.issuerAliases,
          // Only an envelope of the user's own has a name of its own.
          ownEnvelope: account.envelopeFigures?.name ?? null,
          contributionCapMinor: account.envelopeOwn.capMinor,
          envelopeKeyDate: account.envelopeOwn.keyDate,
          borrowedMinor: account.borrowed?.minor ?? null,
        }}
        settlesIntoChoices={settlesIntoChoices}
        balanceCategory={account.balanceCategory}
        today={detail.day}
        onSubmit={handleEdit}
      />
      <AlertDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={m.accountDeleteTitle({ name: account.name })}
        description={accountDeletionDescription(account.name, deletion?.rules ?? [], locale)}
        confirmLabel={m.accountDeleteSubmit()}
        destructive
        onConfirm={handleDelete}
      />
      <CloseDialog
        open={closeOpen}
        onOpenChange={setCloseOpen}
        name={account.name}
        closedOn={closedOn}
        onClosedOnChange={setClosedOn}
        busy={closeBusy}
        error={closeError}
        onConfirm={() => void handleClose()}
      />
    </Page>
  );
}

function CloseDialog({
  open,
  onOpenChange,
  name,
  closedOn,
  onClosedOnChange,
  busy,
  error,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  closedOn: string;
  onClosedOnChange: (day: string) => void;
  busy: boolean;
  error: string | undefined;
  onConfirm: () => void;
}) {
  return (
    <Dialog
      title={m.accountCloseTitle({ name })}
      description={m.accountCloseDescription()}
      open={open}
      onOpenChange={onOpenChange}
      // While the form is sent it stays open: its answer lands on the form that sent it.
      sending={busy}
      onSubmit={(event) => {
        event.preventDefault();
        onConfirm();
      }}
      actions={
        <Button type="submit" loading={busy}>
          {m.accountCloseSubmit()}
        </Button>
      }
    >
      <DatePicker
        label={m.fieldClosedOn()}
        value={closedOn}
        onValueChange={(day) => onClosedOnChange(day ?? closedOn)}
        required
      />
      <FormMessage message={error} />
    </Dialog>
  );
}

/** The first block, in a block of its own: the kind's headline and what follows it. */
function FirstBlock({
  accountId,
  kind,
  onNote,
  onEdit,
}: {
  accountId: string;
  kind: PageKind;
  onNote: () => void;
  onEdit: () => void;
}) {
  const detail = useAccountDetail(accountId);

  return (
    <AccountFirstBlock label={m.accountFirstBlock({ name: detail.account.name })}>
      <FirstOfKind detail={detail} kind={kind} onNote={onNote} onEdit={onEdit} />
    </AccountFirstBlock>
  );
}

function FirstOfKind({
  detail,
  kind,
  onNote,
  onEdit,
}: {
  detail: Detail;
  kind: PageKind;
  onNote: () => void;
  onEdit: () => void;
}) {
  switch (kind) {
    case "new": {
      return <NewAccount detail={detail} onNote={onNote} onEdit={onEdit} />;
    }

    // Their figures come from another read: the block holds its place meanwhile.
    case "loan": {
      return (
        <Suspense fallback={<AccountHeadlineSkeleton />}>
          <LoanFirst detail={detail} />
        </Suspense>
      );
    }

    case "investment": {
      return (
        <Suspense fallback={<AccountHeadlineSkeleton />}>
          <InvestmentFirst detail={detail} onEdit={onEdit} />
        </Suspense>
      );
    }

    case "current":
    case "card":
    case "savings":
    case "benefit":
    case "closed": {
      return <CashFirst detail={detail} kind={kind} onNote={onNote} onEdit={onEdit} />;
    }
  }
}

/** The balance's chart, the last 12 months, or under a cap. */
function Chart({ detail, cap }: { detail: Detail; cap?: { minor: number; label: string } }) {
  const locale = usePageLanguage();
  const { account } = detail;
  const first = detail.daily.balances[0];

  const days = detail.daily.balances.map((balance) => ({
    date: new Date(`${balance.day}T00:00:00Z`),
    balanceMinor: balance.minor,
  }));

  return (
    <AccountPart>
      <BalanceChart
        days={days}
        currency={account.currency}
        label={m.accountChartLabel({ name: account.name })}
        valueLabel={m.accountChartValueLabel()}
        title={m.accountChartTitle()}
        aside={
          cap !== undefined || first === undefined
            ? undefined
            : m.accountChartFrom({
                amount: formatMoney({ minor: first.minor, currency: account.currency }, { locale }),
                day: dayWithYear(first.day, locale),
              })
        }
        cap={cap}
      />
    </AccountPart>
  );
}

/**
 * The latest statement disagrees with Gousset, or an earlier one did: said in the first block, where
 * "is it right?" is. An agreeing check alone stays off the page (MCP `show` gives it); an earlier
 * mismatch is never hidden, even once the latest statement agrees.
 */
function Mismatch({ detail }: { detail: Detail }) {
  const locale = usePageLanguage();
  const { check } = detail;

  if (check === null || (check.agrees && check.earlierMismatches.length === 0)) {
    return null;
  }

  const earlierMismatches = check.earlierMismatches.map((mismatch) => ({
    day: shortDay(mismatch.day, locale, detail.day),
    app: mismatch.app,
    statement: mismatch.statement,
    difference: mismatch.difference,
  }));

  return (
    <AccountPart>
      {check.agrees ? (
        <BalanceCheck
          state="agrees"
          app={check.app}
          statement={check.statement}
          day={shortDay(check.day, locale, detail.day)}
          earlierMismatches={earlierMismatches}
        />
      ) : (
        <BalanceCheck
          state="disagrees"
          app={check.app}
          statement={check.statement}
          day={shortDay(check.day, locale, detail.day)}
          difference={check.difference}
          earlierMismatches={earlierMismatches}
        />
      )}
    </AccountPart>
  );
}

/** What each envelope implies, under its figures. */
const IMPLIES = {
  pea: m.uiEnvelopeImpliesPea,
  life_insurance: m.uiEnvelopeImpliesLifeInsurance,
  livret_a: m.uiEnvelopeImpliesLivretA,
  other: m.uiEnvelopeImpliesOther,
  per: m.uiEnvelopeImpliesPer,
} satisfies { readonly [Envelope in EnvelopeFigures["envelope"]]: () => string };

/** How long until a key date, its two largest parts: "4 years and 3 months". */
function timeLeftWords(left: { years: number; months: number; days: number }, locale: string) {
  const parts = [
    left.years === 0
      ? null
      : isOne(left.years, locale)
        ? m.uiEnvelopeYearsOne({ count: left.years })
        : m.uiEnvelopeYearsOther({ count: left.years }),
    left.months === 0
      ? null
      : isOne(left.months, locale)
        ? m.uiEnvelopeMonthsOne({ count: left.months })
        : m.uiEnvelopeMonthsOther({ count: left.months }),
    left.days === 0
      ? null
      : isOne(left.days, locale)
        ? m.uiEnvelopeDaysOne({ count: left.days })
        : m.uiEnvelopeDaysOther({ count: left.days }),
  ].filter((part) => part !== null);

  const [first, second] = parts;

  if (first === undefined) {
    return null;
  }

  return second === undefined ? first : m.uiEnvelopeTwoParts({ first, second });
}

/** A tax envelope's words, counted from its opening date (decision 7). */
function Envelope({
  detail,
  figures,
  onEdit,
}: {
  detail: Detail;
  figures: EnvelopeFigures;
  onEdit: () => void;
}) {
  const locale = usePageLanguage();
  const { account } = detail;
  const money = (minor: number) => formatMoney({ minor, currency: account.currency }, { locale });
  const { countedMinor, capMinor, roomMinor } = figures;

  const counted =
    countedMinor === null ? m.uiEnvelopeUnknownOfCap({ cap: "" }) : money(countedMinor);

  const amounts =
    capMinor === null
      ? counted
      : countedMinor === null
        ? m.uiEnvelopeUnknownOfCap({ cap: money(capMinor) })
        : figures.measure === "deposits"
          ? m.accountEnvelopePaidInOfCap({ counted, cap: money(capMinor) })
          : m.uiEnvelopeCountedOfCap({ counted, cap: money(capMinor) });

  const over = capMinor !== null && countedMinor !== null && countedMinor > capMinor;

  const left =
    capMinor === null
      ? m.uiEnvelopeNoCap()
      : over
        ? m.uiEnvelopeOverCap({ amount: money((countedMinor ?? 0) - capMinor) })
        : roomMinor === null
          ? m.uiEnvelopeRoomUnknown()
          : figures.knownSince === null
            ? m.accountEnvelopeLeft({ amount: money(roomMinor) })
            : // Deposits before the first transfer may be missing (#397): said, with since when.
              `${m.uiEnvelopeLeftAtMost({ amount: money(roomMinor) })} · ${m.uiEnvelopeKnownSince({ day: longDay(figures.knownSince, locale) })}`;

  const until = figures.untilKey === null ? null : timeLeftWords(figures.untilKey, locale);

  const right = [
    figures.openedOn === null
      ? null
      : m.accountOpenedOn({ day: dayWithYear(figures.openedOn, locale) }),
    figures.envelope === "per"
      ? lockedWords(figures, locale, true)
      : figures.keyDate === null
        ? null
        : m.accountEnvelopeKeyDay({ day: dayWithYear(figures.keyDate, locale) }),
    until === null ? null : m.accountEnvelopeUntil({ time: until }),
  ].filter((part) => part !== null);

  // A rule counted from the day it opened, with no such day: ask for it, state no rule. A PER's
  // key date is the retirement day the user gives, never counted from the opening.
  const asks =
    figures.openedOn === null &&
    figures.keyDate === null &&
    figures.envelope !== "livret_a" &&
    figures.envelope !== "per";

  return (
    <AccountEnvelope
      name={figures.name ?? accountChoiceLabel(account.choice)}
      amounts={amounts}
      share={
        capMinor === null || countedMinor === null || capMinor <= 0 ? null : countedMinor / capMinor
      }
      left={left}
      right={right.length === 0 ? undefined : right.join(" · ")}
      note={IMPLIES[figures.envelope]()}
      missingOpening={
        asks
          ? {
              text: m.accountEnvelopeNoOpening(),
              actionLabel: m.accountEnvelopeSetOpening(),
              onAction: onEdit,
            }
          : undefined
      }
    />
  );
}

/** The first block of an account of cash: current, card, savings, benefit, or closed. */
function CashFirst({
  detail,
  kind,
  onNote,
  onEdit,
}: {
  detail: Detail;
  kind: "current" | "card" | "savings" | "benefit" | "closed";
  onNote: () => void;
  onEdit: () => void;
}) {
  const locale = usePageLanguage();
  const { account } = detail;
  const month = monthName(detail.day, locale);
  const signedIn = detail.monthIn;
  const signedOut = { ...detail.monthOut, minor: 0 - detail.monthOut.minor };
  const envelope = account.envelopeFigures;

  switch (kind) {
    case "current": {
      return (
        <AccountHeadline
          label={m.accountHeadBalanceToday()}
          value={detail.balance}
          figures={[
            { label: m.accountFigInMonth({ month }), value: signedIn, signed: true },
            { label: m.accountFigOutMonth({ month }), value: signedOut, signed: true },
          ]}
        >
          <Mismatch detail={detail} />
          {envelope === null ? null : (
            <Envelope detail={detail} figures={envelope} onEdit={onEdit} />
          )}
          <Chart detail={detail} />
        </AccountHeadline>
      );
    }

    case "card": {
      return <CardFirst detail={detail} />;
    }

    case "savings": {
      const statement = account.statementsUntil;

      return (
        <AccountHeadline
          label={m.accountHeadBalance()}
          value={detail.balance}
          why={
            statement === null
              ? undefined
              : m.accountHeadOnStatement({ day: shortDay(statement.day, locale, detail.day) })
          }
        >
          <Mismatch detail={detail} />
          {envelope === null ? null : (
            <Envelope detail={detail} figures={envelope} onEdit={onEdit} />
          )}
          <Chart
            detail={detail}
            cap={
              envelope?.capMinor === null || envelope === null || envelope.measure !== "balance"
                ? undefined
                : {
                    minor: envelope.capMinor,
                    label: m.accountChartCap({
                      amount: formatMoney(
                        { minor: envelope.capMinor, currency: account.currency },
                        { locale },
                      ),
                    }),
                  }
            }
          />
        </AccountHeadline>
      );
    }

    case "benefit": {
      const expires =
        detail.credits === null
          ? undefined
          : expiringFigure(detail.credits, detail.balance, detail.day, locale);

      const figures: Array<AccountFigure> = [
        { label: m.accountFigCreditedMonth({ month }), value: signedIn, signed: true },
        { label: m.accountFigSpentMonth({ month }), value: signedOut, signed: true },
      ];

      return (
        <AccountHeadline
          label={m.accountHeadUsable()}
          value={detail.balance}
          restricted
          why={m.accountHeadRestricted()}
          figures={
            expires === undefined
              ? figures
              : [
                  { label: m.accountFigExpires(), value: { text: expires.text }, why: expires.why },
                  ...figures,
                ]
          }
        >
          <Mismatch detail={detail} />
          <Chart detail={detail} />
        </AccountHeadline>
      );
    }

    case "closed": {
      return <ClosedFirst detail={detail} onNote={onNote} />;
    }
  }
}

/** An amount the other way: a debit as what left the current account. */
const negated = (amount: Money) => ({ ...amount, minor: 0 - amount.minor });

/** A deferred card's first block (decision 1): what its account will debit; no chart (decision 3). */
function CardFirst({ detail }: { detail: Detail }) {
  const locale = usePageLanguage();
  const { account, card } = detail;
  const month = monthName(detail.day, locale);
  const money = (amount: Money) => formatMoney(amount, { locale, sign: "always" });

  if (card === null) {
    return null;
  }

  const from = account.settlesInto?.name;
  const [last, ...before] = card.debits;

  const purchases =
    card.since === null
      ? isOne(card.purchases, locale)
        ? m.accountPurchasesOne({ count: card.purchases })
        : m.accountPurchasesOther({ count: card.purchases })
      : isOne(card.purchases, locale)
        ? m.accountPurchasesSinceOne({
            count: card.purchases,
            day: shortDay(card.since, locale, detail.day),
          })
        : m.accountPurchasesSinceOther({
            count: card.purchases,
            day: shortDay(card.since, locale, detail.day),
          });

  const figures: Array<AccountFigure> = [
    {
      label: m.accountFigPurchasesMonth({ month }),
      // Net of the month's refunds, which are the card's own lines, as its purchases are.
      value: card.month,
      signed: true,
    },
  ];

  if (last !== undefined) {
    const day = shortDay(last.day, locale, detail.day);

    figures.push({
      label: m.accountFigLastDebit(),
      value: negated(last.amount),
      signed: true,
      why: from === undefined ? day : m.accountDayFrom({ day, account: from }),
    });
  }

  if (before.length > 0) {
    figures.push({
      label: m.accountFigBefore(),
      value: { text: before.map((each) => money(negated(each.amount))).join(" · ") },
      why: before.map((each) => shortDay(each.day, locale, detail.day)).join(" · "),
    });
  }

  return (
    <AccountHeadline
      label={m.accountHeadToBeDebited()}
      value={card.toBeDebited}
      why={from === undefined ? purchases : m.accountFromFor({ account: from, purchases })}
      figures={figures}
    >
      <Mismatch detail={detail} />
    </AccountHeadline>
  );
}

/** A closed account's first block (decision 9): its day, where its money went, what is left. */
function ClosedFirst({ detail, onNote }: { detail: Detail; onNote: () => void }) {
  const locale = usePageLanguage();
  const { account, closing } = detail;

  if (closing === null || account.closedOn === null) {
    return null;
  }

  const why = [
    m.accountClosedOut(),
    account.openedOn === null
      ? null
      : m.accountOpenedOn({ day: dayWithYear(account.openedOn, locale) }),
    linesWords(closing.lines, locale),
  ].filter((part) => part !== null);

  const { left, out } = closing;
  const figures: Array<AccountFigure> = [];

  // The transfer that took its money out, one booked a day or two after it closed included.
  if (out !== null) {
    const day = shortDay(out.day, locale, detail.day);

    figures.push({
      label: m.accountFigMovedOut(),
      value: negated(out.amount),
      signed: true,
      why: out.to === null ? day : m.accountDayTo({ day, account: out.to.name }),
    });
  }

  const amount = formatMoney({ ...left, minor: Math.abs(left.minor) }, { locale });

  return (
    <AccountHeadline
      label={m.accountHeadClosedOn()}
      value={{ text: dayWithYear(account.closedOn, locale) }}
      why={why.join(" · ")}
      figures={figures}
    >
      {left.minor === 0 ? null : account.mode === "balance" ? (
        // Kept by its balance: what is on it is its last balance noted, put right by noting one.
        <AccountQuestion
          title={m.accountClosedNoted({ amount })}
          question={m.accountClosedNotedQuestion()}
          answers={
            <Button variant="primary" onClick={onNote}>
              {m.accountBlockNoteBalance()}
            </Button>
          }
        />
      ) : (
        <AccountQuestion
          title={left.minor < 0 ? m.accountClosedOwed({ amount }) : m.accountClosedLeft({ amount })}
          question={
            left.minor < 0
              ? m.accountClosedOwedQuestion()
              : out === null
                ? m.accountClosedQuestion()
                : m.accountClosedLeftQuestion()
          }
          answers={
            <AppButtonLink to="/operations" search={{ account: account.id }} variant="primary">
              {m.accountClosedFind()}
            </AppButtonLink>
          }
        />
      )}
    </AccountHeadline>
  );
}

/**
 * An account just added (Empty): what it will show, and how to fill it. Its tax envelope is known
 * before any statement: it follows, with its cap and its key date.
 */
function NewAccount({
  detail,
  onNote,
  onEdit,
}: {
  detail: Detail;
  onNote: () => void;
  onEdit: () => void;
}) {
  const { account } = detail;
  const envelope = account.envelopeFigures;

  const empty =
    account.mode === "balance" ? (
      <EmptyState
        icon="import"
        title={m.accountEmptyTitle()}
        description={m.accountEmptyBalance()}
        action={{ label: m.accountBlockNoteBalance(), onClick: onNote }}
      />
    ) : (
      <EmptyState
        icon="import"
        title={m.accountEmptyTitle()}
        description={m.accountEmptyLines()}
        links={
          <AppButtonLink to="/import" variant="primary">
            {m.accountEmptyImport()}
          </AppButtonLink>
        }
      />
    );

  return (
    <div className="flex flex-col gap-4">
      {empty}
      {envelope === null ? null : <Envelope detail={detail} figures={envelope} onEdit={onEdit} />}
    </div>
  );
}

/** A loan's first block (decision 4): the capital owed, repaid, the next instalment, its curve. */
function LoanFirst({ detail }: { detail: Detail }) {
  const { data } = useSuspenseQuery(loanQueries.schedule(detail.account.id));
  const locale = usePageLanguage();
  const schedule = data.ok ? data.schedule : null;

  if (schedule === null) {
    return (
      <AccountHeadline
        label={m.accountHeadCapitalOwed()}
        value={{ ...detail.balance, minor: 0 - detail.balance.minor }}
      />
    );
  }

  return <LoanHeadline schedule={schedule} detail={detail} locale={locale} />;
}

function LoanHeadline({
  schedule,
  detail,
  locale,
}: {
  schedule: LoanSchedule;
  detail: Detail;
  locale: string;
}) {
  const money = (amount: Money) => formatMoney(amount, { locale });
  const { borrowed, capitalLeft, paid, next } = schedule;
  const repaid = schedule.repaid.amount;
  const last = schedule.instalments.at(-1);
  const left = schedule.instalments.filter((each) => each.dueOn > schedule.day).length;
  // What was borrowed unknown, no share of it is known: the bar is left out.
  const share = borrowed === null || borrowed.minor <= 0 ? null : repaid.minor / borrowed.minor;
  const payer = schedule.instalments.findLast((each) => each.line !== null)?.line?.account.name;

  const figures: Array<AccountFigure> = [];

  if (next !== null) {
    const parts = m.accountFigNextParts({
      capital: money(next.capital),
      interest: money(next.interest),
      insurance: money(next.insurance),
    });

    figures.push({
      label: m.accountFigNextInstalment({ day: shortDay(next.dueOn, locale, detail.day) }),
      value: next.instalment,
      why: payer === undefined ? parts : m.accountPartsFrom({ parts, account: payer }),
    });
  }

  // A table that starts mid-loan (#396): the capital it starts from, never named borrowed.
  if (schedule.capitalBefore !== null) {
    figures.push({
      label: m.loanFigureCapitalBefore({ day: dayWithYear(schedule.capitalBefore.day, locale) }),
      value: schedule.capitalBefore.amount,
      why: m.loanFigureCapitalBeforeLine(),
    });
  }

  figures.push({
    label: m.accountFigCostSoFar(),
    value: { ...paid.interest, minor: paid.interest.minor + paid.insurance.minor },
    why: m.accountFigCostParts({
      interest: money(paid.interest),
      insurance: money(paid.insurance),
    }),
  });

  if (last !== undefined) {
    figures.push({
      label: m.accountFigEnds(),
      value: { text: dayWithYear(last.dueOn, locale) },
      why: isOne(left, locale)
        ? m.accountInstalmentsLeftOne({ count: left })
        : m.accountInstalmentsLeftOther({ count: left }),
    });
  }

  const first = schedule.instalments[0];
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });

  const days: Array<DayBalance> = [
    ...(first === undefined
      ? []
      : [{ day: first.dueOn, minor: first.capitalLeft.minor + first.capital.minor }]),
    ...schedule.instalments.map((each) => ({ day: each.dueOn, minor: each.capitalLeft.minor })),
  ];

  const span =
    first === undefined || last === undefined
      ? undefined
      : m.accountCapitalOwedChart({ from: first.dueOn.slice(0, 4), to: last.dueOn.slice(0, 4) });

  return (
    <AccountHeadline
      label={m.accountHeadCapitalOwed()}
      value={capitalLeft}
      why={
        borrowed === null
          ? schedule.repaid.sinceTableStart
            ? m.accountHeadRepaidSinceTable({ repaid: money(repaid) })
            : m.accountHeadRepaid({ repaid: money(repaid) })
          : m.accountHeadBorrowedRepaid({ borrowed: money(borrowed), repaid: money(repaid) })
      }
      figures={figures}
    >
      {share === null ? null : (
        <AccountPart>
          <ShareBar
            share={share}
            label={m.accountRepaidShare({ percent: percent.format(share) })}
          />
        </AccountPart>
      )}
      {days.length === 0 ? null : (
        <AccountPart>
          <BalanceChart
            days={days.map((each) => ({
              date: new Date(`${each.day}T00:00:00Z`),
              balanceMinor: each.minor,
            }))}
            currency={capitalLeft.currency}
            label={span ?? m.accountHeadCapitalOwed()}
            valueLabel={m.accountHeadCapitalOwed()}
            title={span}
            aside={m.accountTodayMarked()}
            today={new Date(`${schedule.day}T00:00:00Z`)}
          />
        </AccountPart>
      )}
    </AccountHeadline>
  );
}

/** An investment account's first block: as Investments heads it (#511), then its envelope. */
function InvestmentFirst({ detail, onEdit }: { detail: Detail; onEdit: () => void }) {
  const { data } = useSuspenseQuery(investmentQueries.list());
  const locale = usePageLanguage();
  const navigate = useNavigate();
  const shown = data.accounts.find((each) => each.id === detail.account.id);
  const envelope = detail.account.envelopeFigures;

  if (shown === undefined) {
    return null;
  }

  const value = valueOf(shown, locale, data.day, () => {
    void navigate({ to: "/investments", search: { account: shown.id } });
  });

  const known = "worth" in value;
  const returns = known ? accountReturnsOf(shown.returns, locale) : undefined;

  return (
    <div className="flex flex-col gap-4">
      <InvestmentHeadline
        name={shown.name}
        putIn={shown.returns.contributed}
        employer={employerPaid(shown.returns.employer)}
        value={value}
        prices={
          known && shown.mode === "lines" ? pricesOf(shown.positions, locale, data.day) : undefined
        }
        annualised={returns?.annualised}
        parts={returns?.parts}
      />
      {envelope === null ? null : <Envelope detail={detail} figures={envelope} onEdit={onEdit} />}
    </div>
  );
}

/** An investment account's positions, read only: the same table as Investments (#511). */
function Positions({ accountId }: { accountId: string }) {
  const { data } = useSuspenseQuery(investmentQueries.list());
  const locale = usePageLanguage();
  const shown = data.accounts.find((each) => each.id === accountId);

  if (shown === undefined) {
    return null;
  }

  const worth = "missing" in shown.total ? undefined : shown.total.withCash;

  return (
    <PositionsTable
      label={m.investmentsPositionsCaption({ name: shown.name })}
      cash={shown.cash}
      cashShare={worth === undefined ? undefined : shareOf(shown.cash, worth)}
      positions={shown.positions.map((each) => positionRowOf(each, data.day, locale, worth))}
    />
  );
}

/** What a credit's expiry dialog edits: the credit chosen, as it was when the dialog opened. */
type ExpiryTarget = { lineId: string; expiresOn: string | null; opened: number };

/** A benefit account's credits (decision 6), in their order of use. */
function Credits({ accountId }: { accountId: string }) {
  const detail = useAccountDetail(accountId);
  const locale = usePageLanguage();

  if (detail.credits === null) {
    return null;
  }

  const shown = benefitCreditsOf(detail.credits, detail.day, locale);

  return <BenefitCredits credits={shown.credits} uncovered={shown.uncovered} />;
}

/** A benefit account's credits whose expiry can be set, in the details (decision 6). */
function CreditExpiry({ accountId }: { accountId: string }) {
  const detail = useAccountDetail(accountId);
  const locale = usePageLanguage();
  const [target, setTarget] = useState<ExpiryTarget>();
  const [open, setOpen] = useState(false);

  const credits = (detail.credits?.open ?? []).flatMap((credit) =>
    credit.lineId === null || credit.creditedOn === null
      ? []
      : [
          {
            lineId: credit.lineId,
            creditedOn: credit.creditedOn,
            amount: credit.amount,
            expiresOn: credit.expiresOn,
          },
        ],
  );

  const first = credits[0];

  if (first === undefined) {
    return null;
  }

  return (
    <>
      <div>
        <Button
          variant="secondary"
          size="sm"
          icon="calendar"
          onClick={() => {
            setTarget({
              lineId: first.lineId,
              expiresOn: first.expiresOn,
              opened: (target?.opened ?? 0) + 1,
            });
            setOpen(true);
          }}
        >
          {m.accountCreditExpirySet()}
        </Button>
      </div>
      {target === undefined ? null : (
        <ExpiryDialog
          // Each opening starts from the first credit as it is then, with no past refusal.
          key={target.opened}
          open={open}
          onOpenChange={setOpen}
          credits={credits.map((credit) => ({
            value: credit.lineId,
            label: `${dayWithYear(credit.creditedOn, locale)} · ${formatMoney(credit.amount, { locale })}`,
            expiresOn: credit.expiresOn,
          }))}
          initial={target}
        />
      )}
    </>
  );
}

function ExpiryDialog({
  open,
  onOpenChange,
  credits,
  initial,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  credits: ReadonlyArray<{ value: string; label: string; expiresOn: string | null }>;
  initial: ExpiryTarget;
}) {
  const queryClient = useQueryClient();
  const [lineId, setLineId] = useState(initial.lineId);
  const [expiresOn, setExpiresOn] = useState(initial.expiresOn);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  function choose(chosen: string) {
    setLineId(chosen);
    setExpiresOn(credits.find((credit) => credit.value === chosen)?.expiresOn ?? null);
  }

  async function save() {
    const result = await whileBusy(setBusy, () =>
      setCreditExpiry({ data: { lineId, expiresOn } }).then(
        (answer) => answer,
        () => ({ ok: false as const, code: "UNKNOWN" }),
      ),
    );

    if (!result.ok) {
      setError(accountRefusalMessage(result.code));

      return;
    }

    setError(undefined);
    await invalidateAccounts(queryClient);
    onOpenChange(false);
  }

  return (
    <Dialog
      title={m.accountCreditExpirySet()}
      description={m.accountCreditExpiryDescription()}
      open={open}
      onOpenChange={onOpenChange}
      sending={busy}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      actions={
        <Button type="submit" loading={busy}>
          {m.accountCreditExpirySubmit()}
        </Button>
      }
    >
      <Select
        label={m.fieldCredit()}
        value={lineId}
        onValueChange={(chosen) => choose(chosen ?? lineId)}
        items={credits.map(({ value, label }) => ({ value, label }))}
        required
      />
      <DatePicker label={m.fieldExpiresOn()} value={expiresOn} onValueChange={setExpiresOn} />
      <FormMessage message={error} />
    </Dialog>
  );
}

/** The details' line: its bank, currency, opening date and how it is kept (decision 8). */
function detailsSummary(detail: Detail, locale: string): string {
  const { account } = detail;

  const kept =
    account.closedOn !== null
      ? m.accountClosedOnDay({ day: dayWithYear(account.closedOn, locale) })
      : account.kind === "loan"
        ? m.accountCaptionSchedule()
        : account.mode === "balance"
          ? m.accountKeptBalance()
          : m.accountKeptLines();

  return [
    account.institution,
    account.currency,
    account.openedOn === null
      ? null
      : m.accountOpenedOn({ day: dayWithYear(account.openedOn, locale) }),
    kept,
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

function Settings({ accountId, onEdit }: { accountId: string; onEdit: () => void }) {
  const { account, credits } = useAccountDetail(accountId);
  const locale = usePageLanguage();
  const queryClient = useQueryClient();
  const [forgetError, setForgetError] = useState<string>();

  /** The row of what the account is recognised by, while it has it. */
  function identifier(which: "iban" | "number") {
    const value = account[which];

    if (value === null) {
      return;
    }

    async function onForget() {
      const result = await forgetAccountIdentifier({ data: { accountId, which } });

      setForgetError(result.ok ? undefined : accountRefusalMessage(result.code));
      await invalidateAccounts(queryClient);
    }

    return { value, onForget };
  }

  return (
    <div className="flex flex-col gap-3">
      <FormMessage message={forgetError} />
      <AccountSettings
        kind={accountChoiceLabel(account.choice)}
        tracking={account.mode}
        currency={account.currency}
        openedOn={account.openedOn === null ? null : longDay(account.openedOn, locale)}
        institution={account.institution ?? undefined}
        settlesInto={account.settlesInto?.name}
        creditOrder={account.kind === "benefit" ? creditOrderLabel(account.creditOrder) : undefined}
        balanceCategory={account.mode === "balance" ? balanceCategoryLabel(account) : undefined}
        iban={identifier("iban")}
        number={identifier("number")}
        action={
          <Button variant="secondary" size="sm" icon="edit" onClick={onEdit}>
            {m.accountEdit()}
          </Button>
        }
      />
      {credits === null ? null : <CreditExpiry accountId={accountId} />}
    </div>
  );
}

/** The category an account kept by its balance sends its movements to, worded: "None" for none. */
function balanceCategoryLabel(account: AccountDetail["account"]): string {
  const category = account.balanceCategory;

  if (category === null) {
    return m.accountBalanceCategoryNone();
  }

  return category.archived
    ? m.accountBalanceCategoryArchived({ name: shownPath(category.name) })
    : shownPath(category.name);
}

/** A line as the account's page lists it, read as Operations reads it (decision 5). */
function lineOf(line: LineRow, today: string, locale: string): AccountMonthLine {
  const reading = line.trade
    ? tradeReading(line.trade, locale)
    : line.cashMove
      ? cashMoveReading(line.cashMove, (other) => other.name)
      : readingOf(line);

  const category =
    line.payback !== null
      ? m.operationsPaysBack({ subject: line.payback.name })
      : line.category === null
        ? undefined
        : categoryPath(line.category);

  const avatar = avatarOf(line);

  return {
    id: line.id,
    day: shortDay(line.bookedOn, locale, today),
    label: reading.label,
    // The bank's words when the label is a name of its own, then what it is classified in.
    bankLabel: "bankLabel" in reading ? reading.bankLabel : undefined,
    category,
    toReview: line.toReview,
    amount: line.amount,
    avatar,
    icon: line.cashMove || line.category === null ? "transfer" : "operations",
    subjects: line.subjects,
    planned: markOfPlanned(line.planned, line.amount, locale, (day) =>
      shortDay(day, locale, today),
    ),
  };
}

/** The lines of each fold, as the page reads them: its days' lines, as many pages as it asked. */
function useFoldLines(
  accountId: string,
  periods: ReadonlyArray<AccountFoldPeriod>,
  pages: ReadonlyMap<string, number>,
) {
  return useQueries({
    queries: periods.map((period) =>
      lineQueries.ofAccount(accountId, period.from, period.to, pages.get(period.id) ?? 1),
    ),
  });
}

/** The account's lines, folded by month, a savings account's by year (decisions 5 and 10). */
function Lines({ accountId }: { accountId: string }) {
  const detail = useAccountDetail(accountId);
  const { account } = detail;
  const locale = usePageLanguage();
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  // How many pages each fold shows past its first: a month of more lines than a page (#509).
  const [pages, setPages] = useState<ReadonlyMap<string, number>>(() => new Map());

  const folds = accountFolds(
    detail.months,
    account.kind === "savings" ? "year" : "month",
    locale,
    (count, net) =>
      isOne(count, locale)
        ? m.accountFoldOne({ count, net: formatMoney(net, { locale, sign: "always" }) })
        : m.accountFoldOther({ count, net: formatMoney(net, { locale, sign: "always" }) }),
  );

  const read = folds.filter((fold, index) => index === 0 || opened.has(fold.id));
  const answers = useFoldLines(accountId, read, pages);

  const shown: ReadonlyArray<AccountLineFold> = folds.map((fold) => {
    const at = read.findIndex((each) => each.id === fold.id);
    const answer = at === -1 ? undefined : answers[at];

    if (answer === undefined) {
      return { id: fold.id, title: fold.title, summary: fold.summary };
    }

    const page = answer.data;

    return {
      id: fold.id,
      title: fold.title,
      summary: fold.summary,
      rows:
        page?.ok === true
          ? page.page.lines.map((line) => lineOf(line, detail.day, locale))
          : undefined,
      loading: answer.isPending || answer.isPlaceholderData,
      error: answer.isError || page?.ok === false ? m.accountLinesFailed() : undefined,
      // A failure is read again; a fold whose page says more remain reads one page more, so that
      // its rows reach what its heading counts.
      onShowMore: answer.isError
        ? () => void answer.refetch()
        : page?.ok === true && page.page.next !== null
          ? () => setPages(new Map(pages).set(fold.id, (pages.get(fold.id) ?? 1) + 1))
          : undefined,
    };
  });

  if (folds.length > 0 && answers[0]?.isPending === true) {
    return <AccountMonthsSkeleton rows={Math.min(detail.months[0]?.lines ?? 3, 8)} />;
  }

  return (
    <AccountMonths
      folds={shown}
      label={m.accountLinesLabel({ name: account.name })}
      emptyText={account.mode === "balance" ? m.accountLinesEmptyBalance() : m.accountLinesEmpty()}
      headless={account.kind === "card"}
      onOpen={(id) => setOpened(new Set(opened).add(id))}
    />
  );
}

/** The balance noted on a day, null for none. */
function notedMinorOn(noted: ReadonlyArray<DayBalance>, day: string): number | null {
  return noted.find((each) => each.day === day)?.minor ?? null;
}

/**
 * A balance-mode account: note its balance at the end of a day, one a day, in a dialog the page's
 * "Note a balance" button opens (an action that asks for input never sits inline in a page). A day
 * already noted shows its balance, which saving corrects, and a "Remove" button that asks first
 * (#274).
 */
function NoteBalanceDialog({
  open,
  onOpenChange,
  accountId,
  currency,
  day,
  noted,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accountId: string;
  currency: string;
  day: string;
  noted: ReadonlyArray<DayBalance>;
  onSaved: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const locale = usePageLanguage();
  const [noteDay, setNoteDay] = useState(day);
  // What was typed for the day chosen, read when the form is sent and never shown: `undefined`
  // until the field changes, which keeps the day's noted balance, `null` while it is empty.
  const typedMinor = useRef<number | null | undefined>(undefined);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const already = notedMinorOn(noted, noteDay);

  function chooseDay(chosen: string) {
    setNoteDay(chosen);
    // The field starts again from the day's noted balance, or empty (its `key` below).
    typedMinor.current = undefined;
  }

  async function remove() {
    const result = await whileBusy(setBusy, () =>
      removeAccountBalance({ data: { accountId, day: noteDay } }),
    );

    // A receipt on its movement keeps it, named so that it is deleted first (#347).
    if (!result.ok) {
      const receipts = "receipts" in result ? result.receipts : [];

      setError(accountRefusalMessage(result.code, { receipts, today: day }));

      return;
    }

    setError(undefined);
    onSaved(m.accountNoteBalanceRemoved({ day: shortDay(noteDay, locale, day) }));
    // Its movement went with it, and the next one counts from the balance before.
    await Promise.all([invalidateAccounts(queryClient), invalidateCategories(queryClient)]);
    onOpenChange(false);
  }

  async function submit() {
    const typed =
      typedMinor.current === undefined ? notedMinorOn(noted, noteDay) : typedMinor.current;

    if (typed === null) {
      return;
    }

    const result = await whileBusy(setBusy, () =>
      noteAccountBalance({ data: { accountId, day: noteDay, balanceMinor: typed } }),
    );

    if (!result.ok) {
      setError(accountRefusalMessage(result.code));

      return;
    }

    setError(undefined);

    onSaved(
      already === null
        ? m.accountNoteBalanceSaved({ day: shortDay(noteDay, locale, day) })
        : m.accountNoteBalanceCorrected({ day: shortDay(noteDay, locale, day) }),
    );

    // The balance made its movement, and the one after it again: the months and the categories
    // count them.
    await Promise.all([invalidateAccounts(queryClient), invalidateCategories(queryClient)]);
    onOpenChange(false);
  }

  return (
    <Dialog
      title={m.accountBlockNoteBalance()}
      description={m.accountNoteBalanceDescription()}
      open={open}
      onOpenChange={onOpenChange}
      sending={busy}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      actions={
        <>
          {already === null ? null : (
            <AlertDialog
              trigger={
                <Button type="button" variant="secondary" disabled={busy}>
                  {m.accountNoteBalanceRemove()}
                </Button>
              }
              title={m.accountNoteBalanceRemoveTitle({ day: shortDay(noteDay, locale, day) })}
              description={m.accountNoteBalanceRemoveDescription()}
              confirmLabel={m.accountNoteBalanceRemove()}
              destructive
              onConfirm={remove}
            />
          )}
          <Button type="submit" loading={busy}>
            {already === null ? m.accountNoteBalanceSubmit() : m.accountNoteBalanceCorrect()}
          </Button>
        </>
      }
    >
      <DatePicker
        label={m.fieldDay()}
        value={noteDay}
        onValueChange={(value) => chooseDay(value ?? noteDay)}
        required
      />
      <MoneyField
        // A day already noted starts from its balance, another from an empty field.
        key={noteDay}
        label={m.fieldAmount()}
        currency={currency}
        defaultValue={already}
        description={
          already === null
            ? undefined
            : m.accountNoteBalanceAlready({
                amount: formatMoney({ minor: already, currency }, { locale }),
              })
        }
        onValueChange={(minor) => {
          typedMinor.current = minor;
        }}
        required
      />
      <FormMessage message={error} />
    </Dialog>
  );
}

/**
 * The account's planned payments (#282; docs/wireframes, screen 17): the active ones, by next
 * occurrence, each with its day and amount, a mark beside one whose latest occurrence is late or
 * changed; a row opens its page, "See all" the list filtered on the account. No block when the
 * account has none. Motion: none of its own; a row's background shows on hover in 150 ms.
 */
function AccountPlanned({ accountId }: { accountId: string }) {
  const { data: list } = useQuery(plannedQueries.list());
  const locale = usePageLanguage();

  const active = listedBy(list?.payments ?? [], { status: "active", accountId });

  if (list === undefined || active.length === 0) {
    return null;
  }

  return (
    <Block
      title={m.accountBlockPlanned()}
      aside={
        <AppLink to="/planned" search={{ account: accountId }}>
          {m.accountPlannedSeeAll()}
        </AppLink>
      }
    >
      <List label={m.accountBlockPlanned()}>
        {active.map(({ payment, next, latest }) => (
          <ListRowLink
            key={payment.id}
            to="/planned/$plannedId"
            params={{ plannedId: payment.id }}
            title={payment.name}
            description={[
              next === null ? m.plannedNoNext() : shortDay(next.dueOn, locale, list.today),
              amountWords({ kind: payment.kind, ...termsShown(payment, next) }, locale),
            ].join(" · ")}
            tags={
              latest !== null && (latest.state === "late" || latest.state === "changed")
                ? [stateWords(latest.state).label]
                : []
            }
          />
        ))}
      </List>
    </Block>
  );
}
