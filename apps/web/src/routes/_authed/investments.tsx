import type { InvestmentAccount, OperationRead, PositionRead } from "@gousset/core";
import { AccountId } from "@gousset/core/account-values";
import { m } from "@gousset/i18n/messages";
import { Page, ScreenBlock } from "@gousset/ui/components/app-shell";
import { Button } from "@gousset/ui/components/button";
import { AlertDialog } from "@gousset/ui/components/dialog";
import { EmptyState } from "@gousset/ui/components/empty-state";
import { EnvelopeRules, EnvelopeRulesSkeleton } from "@gousset/ui/components/envelope-rules";
import { FormMessage } from "@gousset/ui/components/form-message";
import {
  HandPriceForm,
  InvestmentFigures,
  InvestmentFiguresSkeleton,
  InvestmentOperations,
  InvestmentOperationsSkeleton,
  InvestmentsOverall,
  OperationForm,
  PositionSplit,
  PositionsTable,
  PositionsTableSkeleton,
} from "@gousset/ui/components/investments";
import type {
  HandPriceErrors,
  HandPriceValues,
  InvestmentOperationRow,
  OperationFormErrors,
  OperationFormValues,
} from "@gousset/ui/components/investments";
import { Select } from "@gousset/ui/components/select";
import { StatusMessage } from "@gousset/ui/components/status-message";
import { ValueChart, ValueChartSkeleton } from "@gousset/ui/components/value-chart";
import { usePageLanguage } from "@gousset/ui/hooks/use-page-language";
import { useUiMessages } from "@gousset/ui/hooks/use-ui-messages";
import { formatMoney, formatUnitAmount } from "@gousset/ui/lib/money";
import type { UnitAmount } from "@gousset/ui/lib/money";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Effect, Option, Schema } from "effect";
import { useState } from "react";

import { AppButtonLink } from "@/components/app-link";
import { DataBlock } from "@/components/data-block";
import {
  correctOperation,
  deleteOperation,
  deletePrice,
  enterOperation,
  enterPrice,
  getInvestmentOperations,
} from "@/functions/investments";
import type {
  PriceRefusalCode,
  ShownInvestmentAccount,
  ShownOverall,
} from "@/functions/investments";
import { operationRefusalMessage, priceRefusalMessage } from "@/i18n/messages";
import { longDay, shortDay } from "@/lib/account-day";
import { accountChoiceLabel, accountEnvelopeLabel } from "@/lib/account-labels";
import { formValuesOf, operationOf, refusalField, tradeAmountOf } from "@/lib/investment-form";
import type { OperationRefusal } from "@/lib/investment-form";
import { accountValueOf, positionRowOf } from "@/lib/position-prices";
import { accountReturnsOf, overallOf, valueDaysOf } from "@/lib/returns";
import { whileBusy } from "@/lib/while-busy";
import { invalidateAccounts } from "@/queries/accounts";
import { invalidateCategories } from "@/queries/categories";
import { invalidatePositionValues } from "@/queries/invalidate";
import { investmentQueries } from "@/queries/investments";

// The investments page (#250; docs/wireframes, screen 4): one investment account at a time, its
// head (#399: its value, then its gain, net contributions and annualised return, #252), the chart
// of its value over time with its net contributions beneath it, and, when it holds positions, its
// figures at cost and its split by security; its positions by ISIN at cost, at their latest price
// and with their gain (#251, #252), and its operations, entered, corrected and deleted by hand.
// With several accounts, a strip above the blocks gives the returns over all of them, per currency
// (mockup A), with their chart. Any position's price can be entered by hand, and one entered by
// hand deleted; the account's value is told when every position is valued in its currency. With
// several accounts, a select above the blocks chooses which, kept in the address (`?account=`) so
// that a link and the back button reach the same one: a select holds any number of accounts and any
// name on a phone, where tabs would overflow, and the wireframe draws the page for one account.
//
// Motion: the figures' amounts roll to their new value once an operation or a price is entered,
// corrected or deleted (200 ms, ease-out; `Amount`); the charts' lines are uncovered from the left
// in 300 ms (`ValueChart`); the split's bars move to a new length in 200 ms (`Breakdown`); the
// operation just entered or corrected slides in from the side and fades in (200 ms, ease-out); the
// positions' rows, a card each on a phone, fade and slide up on first paint (200 ms, staggered);
// the form's dialog fades and grows in 200 ms, rising from the bottom on a phone (300 ms); the
// price's sheet slides in from the right, from the bottom on a phone, in 300 ms and out in 200 ms
// (`Sheet`); a deleted operation leaves at once, as a trade's amount prefilled and the difference
// said under one typed otherwise appear. Everything is cut under reduced motion.

/** The account asked for in the address; anything else is dropped, as a typed address may be. */
const investmentsSearch = Schema.toStandardSchemaV1(
  Schema.Struct({
    account: Schema.optional(
      Schema.UndefinedOr(AccountId).pipe(
        Schema.catchDecoding(() => Effect.succeed(Option.some(undefined))),
      ),
    ),
  }),
);

/** The account shown: the one asked for, else the first open one, else the first. */
function shownAccount(
  accounts: ReadonlyArray<ShownInvestmentAccount>,
  asked: string | undefined,
): ShownInvestmentAccount | undefined {
  return (
    accounts.find((each) => each.id === asked) ??
    accounts.find((each) => each.closedOn === null) ??
    accounts[0]
  );
}

export const Route = createFileRoute("/_authed/investments")({
  validateSearch: investmentsSearch,
  loaderDeps: ({ search }) => ({ account: search.account }),
  loader: async ({ context: { queryClient }, deps }) => {
    const { accounts } = await queryClient.ensureQueryData(investmentQueries.list());
    const shown = shownAccount(accounts, deps.account);

    if (shown !== undefined) {
      await queryClient.ensureQueryData(investmentQueries.operations(shown.id));
    }
  },
  component: InvestmentsPage,
});

/** What the operation form is open for: a new operation, or one to correct. */
type FormTarget = {
  readonly operationId: string | null;
  readonly initial: OperationFormValues;
  /** Each opening starts anew, with no past refusal. */
  readonly opened: number;
};

/** The position a price is entered for. */
type PriceTarget = {
  readonly position: PositionRead;
  readonly initial: HandPriceValues;
  /** Each opening starts anew, with no past refusal. */
  readonly opened: number;
};

/** The field a price's refusal is said under: the one at fault, or the form itself. */
function priceRefusalField(code: PriceRefusalCode): keyof HandPriceErrors {
  switch (code) {
    case "DAY":
    case "FUTURE": {
      return "day";
    }

    case "INVALID_PRICE": {
      return "price";
    }

    case "SECURITY_NOT_FOUND":
    case "PRICE_NOT_FOUND": {
      return "form";
    }
  }
}

function InvestmentsPage() {
  const { data } = useSuspenseQuery(investmentQueries.list());
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const account = shownAccount(data.accounts, search.account);

  if (account === undefined) {
    return (
      <Page title={m.investmentsTitle()}>
        <ScreenBlock>
          <EmptyState
            icon="investments"
            title={m.investmentsEmptyTitle()}
            description={m.investmentsEmptyDescription()}
            links={<AppButtonLink to="/accounts">{m.investmentsEmptyAction()}</AppButtonLink>}
          />
        </ScreenBlock>
      </Page>
    );
  }

  return (
    <AccountInvestments
      // Another account starts from its own state: no form, no message of the last one's.
      key={account.id}
      account={account}
      accounts={data.accounts}
      overall={data.overall}
      day={data.day}
      onChoose={(accountId) => void navigate({ search: { account: accountId } })}
    />
  );
}

function AccountInvestments({
  account,
  accounts,
  overall,
  day,
  onChoose,
}: {
  account: ShownInvestmentAccount;
  accounts: ReadonlyArray<ShownInvestmentAccount>;
  overall: ReadonlyArray<ShownOverall>;
  day: string;
  onChoose: (accountId: string) => void;
}) {
  const queryClient = useQueryClient();
  const locale = usePageLanguage();
  const kinds = useUiMessages().investments.kinds;
  const [target, setTarget] = useState<FormTarget>();
  const [formOpen, setFormOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [errors, setErrors] = useState<OperationFormErrors>({});
  const [status, setStatus] = useState<string>();
  const [justChanged, setJustChanged] = useState<string>();
  const [deleting, setDeleting] = useState<OperationRead>();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string>();
  const [priceTarget, setPriceTarget] = useState<PriceTarget>();
  const [priceOpen, setPriceOpen] = useState(false);
  const [priceSending, setPriceSending] = useState(false);
  const [priceErrors, setPriceErrors] = useState<HandPriceErrors>({});
  const [unpricing, setUnpricing] = useState<PositionRead>();
  const [unpriceOpen, setUnpriceOpen] = useState(false);
  const byHand = account.mode === "lines";

  const positionOf = (securityId: string) =>
    account.positions.find((each) => each.security.id === securityId);

  /** A price entered or deleted, as the page says it: its security, its price, its day. */
  const priceSaid = (position: PositionRead, price: { day: string; price: UnitAmount }) => ({
    security: position.security.name,
    price: formatUnitAmount(price.price, locale),
    day: shortDay(price.day, locale, day),
  });

  function openPrice(securityId: string) {
    const position = positionOf(securityId);

    if (position === undefined) {
      return;
    }

    setPriceTarget({
      position,
      initial: { day, price: "" },
      opened: (priceTarget?.opened ?? 0) + 1,
    });
    setPriceErrors({});
    setPriceOpen(true);
  }

  async function submitPrice(values: HandPriceValues) {
    if (priceTarget === undefined) {
      return;
    }

    const { position } = priceTarget;
    const data = { securityId: position.security.id, day: values.day, price: values.price.trim() };

    // A failed call answers `undefined`: the React Compiler has no `try` to handle in a component.
    const result = await whileBusy(setPriceSending, () =>
      enterPrice({ data }).then(
        (answer) => answer,
        () => undefined,
      ),
    );

    if (result === undefined) {
      setPriceErrors({ form: m.errorUnknown() });

      return;
    }

    if (!result.ok) {
      setPriceErrors({ [priceRefusalField(result.code)]: priceRefusalMessage(result.code) });

      return;
    }

    setPriceErrors({});
    setStatus(m.investmentsPriceEntered(priceSaid(position, result.price)));
    await invalidatePositionValues(queryClient);
    setPriceOpen(false);
  }

  async function removePrice() {
    const value = unpricing?.value;

    if (unpricing === undefined || value === undefined || "none" in value) {
      return;
    }

    const data = { securityId: unpricing.security.id, day: value.day };

    const result = await deletePrice({ data }).then(
      (answer) => answer,
      () => undefined,
    );

    if (result === undefined || !result.ok) {
      setDeleteError(
        m.investmentsPriceDeleteFailed({
          reason: result === undefined ? m.errorUnknown() : priceRefusalMessage(result.code),
        }),
      );

      return;
    }

    setDeleteError(undefined);
    setStatus(m.investmentsPriceDeleted(priceSaid(unpricing, result.price)));
    await invalidatePositionValues(queryClient);
  }

  function openForm(operationId: string | null, initial: OperationFormValues) {
    setTarget({ operationId, initial, opened: (target?.opened ?? 0) + 1 });
    setErrors({});
    setFormOpen(true);
  }

  const said = (operation: OperationRead) => ({
    kind: kinds[operation.kind],
    day: shortDay(operation.bookedOn, locale, day),
  });

  /** Everything an operation moves: the account's cash and lines, a deposit's month and entry. */
  const reread = () =>
    Promise.all([invalidateAccounts(queryClient), invalidateCategories(queryClient)]);

  async function submit(values: OperationFormValues) {
    if (target === undefined) {
      return;
    }

    const operation = operationOf(values);

    // A failed call answers `undefined`: the React Compiler has no `try` to handle in a component.
    const result = await whileBusy(setSending, () =>
      (target.operationId === null
        ? enterOperation({ data: { accountId: account.id, operation } })
        : correctOperation({ data: { operationId: target.operationId, operation } })
      ).then(
        (answer) => answer,
        () => undefined,
      ),
    );

    if (result === undefined) {
      setErrors({ form: m.errorUnknown() });

      return;
    }

    if (!result.ok) {
      const refusal: OperationRefusal = { code: result.code, text: result.text };
      const field = refusalField(refusal, values);

      setErrors({ [field]: operationRefusalMessage(result.code, field === "unitPrice") });

      return;
    }

    setErrors({});
    setStatus(
      target.operationId === null
        ? m.investmentsEntered(said(result.operation))
        : m.investmentsCorrected(said(result.operation)),
    );
    setJustChanged(result.operation.id);
    await reread();
    setFormOpen(false);
  }

  async function remove() {
    if (deleting === undefined) {
      return;
    }

    const result = await deleteOperation({ data: { operationId: deleting.id } }).then(
      (answer) => answer,
      () => undefined,
    );

    if (result === undefined || !result.ok) {
      setDeleteError(
        m.investmentsDeleteFailed({
          reason: result === undefined ? m.errorUnknown() : operationRefusalMessage(result.code),
        }),
      );

      return;
    }

    setDeleteError(undefined);
    setStatus(m.investmentsDeleted(said(result.operation)));
    await reread();
  }

  return (
    <Page
      title={m.investmentsTitle()}
      actions={
        <>
          {accounts.length > 1 ? (
            <Select
              label={m.investmentsAccount()}
              hideLabel
              items={accounts.map((each) => ({
                value: each.id,
                label:
                  each.closedOn === null
                    ? each.name
                    : m.investmentsAccountClosed({ name: each.name }),
              }))}
              value={account.id}
              onValueChange={(next) => {
                if (next !== null) {
                  onChoose(next);
                }
              }}
            />
          ) : null}
          {byHand ? (
            <Button
              icon="add"
              onClick={() =>
                openForm(null, {
                  kind: "purchase",
                  bookedOn: day,
                  amountMinor: null,
                  isin: "",
                  securityName: "",
                  quantity: "",
                  unitPrice: "",
                  feesMinor: null,
                })
              }
            >
              {m.investmentsAddOperation()}
            </Button>
          ) : null}
        </>
      }
    >
      <StatusMessage message={status} />
      <FormMessage message={deleteError} />
      {accounts.length > 1 && overall.length > 0 ? (
        <InvestmentsOverall overall={overall.map((each) => overallOf(each, locale))} />
      ) : null}
      <DataBlock
        title={account.name}
        skeleton={
          <div className="flex flex-col gap-6">
            <InvestmentFiguresSkeleton />
            <ValueChartSkeleton />
          </div>
        }
        resetKey={account.id}
      >
        <Glance account={account} locale={locale} day={day} />
      </DataBlock>
      {account.envelopeFigures === null ? null : (
        <DataBlock
          title={m.accountBlockEnvelope()}
          skeleton={<EnvelopeRulesSkeleton />}
          resetKey={account.id}
        >
          <Envelope account={account} locale={locale} />
        </DataBlock>
      )}
      <DataBlock
        title={m.investmentsBlockPositions()}
        skeleton={<PositionsTableSkeleton rows={account.positions.length} />}
        resetKey={account.id}
      >
        <PositionsTable
          label={m.investmentsPositionsCaption({ name: account.name })}
          cash={account.cash}
          positions={account.positions.map((each) => positionRowOf(each, day, locale))}
          onEnterPrice={openPrice}
          onDeletePrice={(securityId) => {
            const position = positionOf(securityId);

            if (position !== undefined) {
              setUnpricing(position);
              setDeleteError(undefined);
              setUnpriceOpen(true);
            }
          }}
        />
      </DataBlock>
      <DataBlock
        title={m.investmentsBlockOperations()}
        skeleton={<InvestmentOperationsSkeleton />}
        resetKey={account.id}
      >
        <Operations
          account={account}
          day={day}
          justChanged={justChanged}
          onCorrect={(operation) => openForm(operation.id, formValuesOf(operation))}
          onDelete={(operation) => {
            setDeleting(operation);
            setDeleteError(undefined);
            setDeleteOpen(true);
          }}
        />
      </DataBlock>
      {target === undefined ? null : (
        <OperationForm
          key={target.opened}
          open={formOpen}
          onOpenChange={setFormOpen}
          title={
            target.operationId === null ? m.investmentsEnterTitle() : m.investmentsCorrectTitle()
          }
          description={
            target.operationId === null
              ? m.investmentsEnterDescription({ name: account.name })
              : m.investmentsCorrectDescription({ name: account.name })
          }
          submitLabel={
            target.operationId === null ? m.investmentsEnterSubmit() : m.investmentsCorrectSubmit()
          }
          currency={account.currency}
          initial={target.initial}
          errors={errors}
          sending={sending}
          onSubmit={(values) => void submit(values)}
          onInput={() => setErrors({})}
          tradeAmount={(values) => tradeAmountOf(values, account.currency)}
        />
      )}
      <AlertDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={m.investmentsDeleteTitle()}
        description={
          deleting === undefined
            ? ""
            : m.investmentsDeleteDescription({
                ...said(deleting),
                amount: formatMoney(deleting.amount, { locale, sign: "always" }),
              })
        }
        confirmLabel={m.investmentsDeleteConfirm()}
        destructive
        onConfirm={remove}
      />
      {priceTarget === undefined ? null : (
        <HandPriceForm
          key={priceTarget.opened}
          open={priceOpen}
          onOpenChange={setPriceOpen}
          description={m.investmentsPriceDescription({
            security: priceTarget.position.security.name,
            currency: priceTarget.position.security.currency,
          })}
          currency={priceTarget.position.security.currency}
          today={day}
          initial={priceTarget.initial}
          errors={priceErrors}
          sending={priceSending}
          onSubmit={(values) => void submitPrice(values)}
          onInput={() => setPriceErrors({})}
        />
      )}
      <AlertDialog
        open={unpriceOpen}
        onOpenChange={setUnpriceOpen}
        title={m.investmentsPriceDeleteTitle()}
        description={
          unpricing === undefined || "none" in unpricing.value
            ? ""
            : m.investmentsPriceDeleteDescription(priceSaid(unpricing, unpricing.value))
        }
        confirmLabel={m.investmentsPriceDeleteConfirm()}
        destructive
        onConfirm={removePrice}
      />
    </Page>
  );
}

/** What one held position is worth in the account's currency; undefined without a value in it. */
function splitRowOf(position: PositionRead, currency: string) {
  const { value } = position;

  return "none" in value || value.value.currency !== currency
    ? undefined
    : { id: position.security.id, name: position.security.name, value: value.value };
}

/**
 * An investment account at a glance (#399): its head, the chart of its value over time; and, kept
 * by its lines with positions, its figures at cost and, once every position is valued in its
 * currency, its split by security. Kept by its balance, all cash, it shows neither: they would
 * only repeat its value.
 */
function Glance({
  account,
  locale,
  day,
}: {
  account: ShownInvestmentAccount;
  locale: string;
  day: string;
}) {
  const holds = account.mode === "lines" && account.positions.length > 0;
  const { figures } = account.returns;

  const split = account.positions.flatMap((each) => {
    const row = splitRowOf(each, account.currency);

    return row === undefined ? [] : [row];
  });

  return (
    <div className="flex flex-col gap-6">
      <InvestmentFigures
        envelope={accountEnvelopeLabel(account.choice)}
        institution={account.institution ?? undefined}
        closed={
          account.closedOn === null
            ? undefined
            : m.investmentsClosedOn({ day: shortDay(account.closedOn, locale, day) })
        }
        holdings={
          holds
            ? {
                cash: account.cash,
                positionsCost: {
                  minor: account.positions.reduce((sum, each) => sum + each.cost.minor, 0),
                  currency: account.currency,
                },
              }
            : undefined
        }
        notedOn={
          account.mode === "balance" && !("none" in figures)
            ? shortDay(figures.valuedOn, locale, day)
            : undefined
        }
        value={accountValueOf(account.total, account.currency, locale)}
        {...accountReturnsOf(account.returns, locale)}
      />
      <ValueChart
        days={valueDaysOf(account.history)}
        currency={account.currency}
        label={m.investmentsChartLabel({ name: account.name })}
        emptyText={
          account.mode === "balance"
            ? m.investmentsChartEmptyBalance()
            : m.investmentsChartEmptyLines()
        }
      />
      {holds && !("missing" in account.total) && split.length === account.positions.length ? (
        <PositionSplit
          label={m.investmentsSplitLabel({ name: account.name })}
          cash={account.cash}
          positions={split}
        />
      ) : null}
    </div>
  );
}

/** An account gone meanwhile: no operation, one value for every render. */
const NO_PAGE = { operations: [], next: null, total: 0 } as const;

/** An investment account's tax envelope (#253), as the account's page draws it. */
function Envelope({ account, locale }: { account: ShownInvestmentAccount; locale: string }) {
  const figures = account.envelopeFigures;

  if (figures === null) {
    return null;
  }

  const inCurrency = (minor: number | null) =>
    minor === null ? null : { minor, currency: account.currency };

  return (
    <EnvelopeRules
      name={figures.name ?? accountChoiceLabel(account.choice)}
      envelope={figures.envelope}
      measure={figures.measure}
      counted={inCurrency(figures.countedMinor)}
      knownSince={figures.knownSince === null ? null : longDay(figures.knownSince, locale)}
      cap={inCurrency(figures.capMinor)}
      keyDate={figures.keyDate === null ? null : longDay(figures.keyDate, locale)}
      openedOn={figures.openedOn === null ? null : longDay(figures.openedOn, locale)}
      untilKey={figures.untilKey}
      ageShare={figures.ageShare}
    />
  );
}

function rowOf(operation: OperationRead, locale: string, today: string): InvestmentOperationRow {
  return {
    id: operation.id,
    day: shortDay(operation.bookedOn, locale, today),
    kind: operation.kind,
    amount: operation.amount,
    security: operation.security?.name ?? null,
    quantity: operation.quantity,
    fees: operation.fees,
    paired: operation.paired,
  };
}

/** The account's operations, newest first, a page at a time. */
function Operations({
  account,
  day,
  justChanged,
  onCorrect,
  onDelete,
}: {
  account: InvestmentAccount;
  /** Today, on the server's clock: a day of another year carries its year (#288). */
  day: string;
  justChanged: string | undefined;
  onCorrect: (operation: OperationRead) => void;
  onDelete: (operation: OperationRead) => void;
}) {
  const { data } = useSuspenseQuery(investmentQueries.operations(account.id));
  const locale = usePageLanguage();
  const first = data.ok ? data.page : NO_PAGE;
  const [firstPage, setFirstPage] = useState(first.operations);
  const [older, setOlder] = useState<ReadonlyArray<OperationRead>>([]);
  const [next, setNext] = useState(first.next);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string>();

  // The first page changed (an operation entered, corrected, deleted): drop the older ones loaded.
  if (firstPage !== first.operations) {
    setFirstPage(first.operations);
    setOlder([]);
    setNext(first.next);
    setOlderError(undefined);
  }

  async function showOlder() {
    if (next === null || loadingOlder) {
      return;
    }

    const result = await whileBusy(setLoadingOlder, () =>
      getInvestmentOperations({ data: { accountId: account.id, after: next } }).then(
        (answer) => answer,
        () => undefined,
      ),
    );

    if (result === undefined) {
      setOlderError(m.investmentsOlderFailed());

      return;
    }

    if (result.ok) {
      setOlder((current) => [...current, ...result.page.operations]);
      setNext(result.page.next);
      setOlderError(undefined);
    } else {
      setNext(null);
    }
  }

  const operations = [...first.operations, ...older];
  const find = (id: string) => operations.find((each) => each.id === id);
  const byHand = account.mode === "lines";

  return (
    <InvestmentOperations
      label={m.investmentsOperationsLabel({ name: account.name })}
      rows={operations.map((operation) => rowOf(operation, locale, day))}
      justChanged={justChanged}
      emptyText={byHand ? undefined : m.investmentsKeptByBalance()}
      onCorrect={
        byHand
          ? (id) => {
              const operation = find(id);

              if (operation !== undefined) {
                onCorrect(operation);
              }
            }
          : undefined
      }
      onDelete={
        byHand
          ? (id) => {
              const operation = find(id);

              if (operation !== undefined) {
                onDelete(operation);
              }
            }
          : undefined
      }
      onShowOlder={next === null ? undefined : () => void showOlder()}
      loadingOlder={loadingOlder}
      olderError={olderError}
    />
  );
}
