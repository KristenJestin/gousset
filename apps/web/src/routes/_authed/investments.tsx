import type { InvestmentAccount, OperationRead, PositionRead } from "@gousset/core";
import { AccountId } from "@gousset/core/account-values";
import { m } from "@gousset/i18n/messages";
import { Page, ScreenBlock } from "@gousset/ui/components/app-shell";
import { Button } from "@gousset/ui/components/button";
import { AlertDialog } from "@gousset/ui/components/dialog";
import { EmptyState } from "@gousset/ui/components/empty-state";
import { FormMessage } from "@gousset/ui/components/form-message";
import {
  HandPriceForm,
  InvestmentHeadline,
  InvestmentHeadlineSkeleton,
  InvestmentOperations,
  InvestmentOperationsSkeleton,
  InvestmentsOverall,
  OperationForm,
  PositionsTable,
  PositionsTableSkeleton,
} from "@gousset/ui/components/investments";
import type {
  HandPriceErrors,
  HandPriceValues,
  InvestmentHeadlineProps,
  InvestmentOperationRow,
  OperationFoldRows,
  OperationFormErrors,
  OperationFormValues,
} from "@gousset/ui/components/investments";
import { Select } from "@gousset/ui/components/select";
import { StatusMessage } from "@gousset/ui/components/status-message";
import { ValueChart, ValueChartSkeleton } from "@gousset/ui/components/value-chart";
import type { ValueDay } from "@gousset/ui/components/value-chart";
import { usePageLanguage } from "@gousset/ui/hooks/use-page-language";
import { useUiMessages } from "@gousset/ui/hooks/use-ui-messages";
import { formatMoney, formatUnitAmount } from "@gousset/ui/lib/money";
import type { UnitAmount } from "@gousset/ui/lib/money";
import { operationFolds } from "@gousset/ui/lib/operation-folds";
import type { OperationFold } from "@gousset/ui/lib/operation-folds";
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
import { shortDay } from "@/lib/account-day";
import { formValuesOf, operationOf, refusalField, tradeAmountOf } from "@/lib/investment-form";
import type { OperationRefusal } from "@/lib/investment-form";
import { missingPricesText, positionRowOf, shareOf } from "@/lib/position-prices";
import { accountReturnsOf, overallOf, valueDaysOf } from "@/lib/returns";
import { whileBusy } from "@/lib/while-busy";
import { invalidateAccounts } from "@/queries/accounts";
import { invalidateCategories } from "@/queries/categories";
import { invalidatePositionValues } from "@/queries/invalidate";
import { investmentQueries } from "@/queries/investments";

// The investments page (#250; docs/prototypes/1.0/04-investments.html, #511): one investment
// account at a time. Its first block answers "how much is it worth, and what did it earn me": the
// value as its one headline, the same as on Accounts (#491), one sentence against what was put in,
// one line with the return over its period, the gain's parts and the prices' day; then the chart of
// its value over time over what was put in, with euros and years on its axes. Without a price, the
// headline is what was put in, with "Enter prices", and the chart draws what was put in alone.
// Then its positions, each with its share of the value as a bar in its row ("By security" joined
// them), and its operations folded by month, the latest open, each fold read when it opens. Any
// position's price can be entered by hand, and one entered by hand deleted. With several accounts,
// a strip above the blocks gives the returns over all of them, per currency, and a select chooses
// which account, kept in the address (`?account=`) so that a link and the back button reach the
// same one. The account's tax envelope is on its own page (docs/prototypes/1.0/02-account.html).
//
// Motion: the headline's amounts roll to their new value once an operation or a price is entered,
// corrected or deleted (200 ms, ease-out; `Amount`); the chart's lines are uncovered from the left
// in 300 ms and a crosshair follows the pointer over it (`ValueChart`); the operation just entered
// or corrected slides in from the side and fades in (200 ms, ease-out); the form's dialog fades and
// grows in 200 ms, rising from the bottom on a phone (300 ms); the price's sheet slides in from the
// right, from the bottom on a phone, in 300 ms and out in 200 ms (`Sheet`). Nothing else moves: a
// fold opens at once, a deleted operation leaves at once. Everything is cut under reduced motion.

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
            links={
              <>
                <AppButtonLink to="/accounts" variant="primary">
                  {m.investmentsEmptyAction()}
                </AppButtonLink>
                <AppButtonLink to="/import">{m.investmentsEmptyImport()}</AppButtonLink>
              </>
            }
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
  const worth = "missing" in account.total ? undefined : account.total.withCash;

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
              variant="secondary"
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
      <DataBlock title={account.name} skeleton={<GlanceSkeleton />} resetKey={account.id}>
        <Glance account={account} locale={locale} day={day} onEnterPrice={openPrice} />
      </DataBlock>
      <DataBlock
        title={m.investmentsBlockPositions()}
        skeleton={<PositionsTableSkeleton rows={account.positions.length} />}
        resetKey={account.id}
      >
        <PositionsTable
          label={m.investmentsPositionsCaption({ name: account.name })}
          cash={account.cash}
          cashShare={worth === undefined ? undefined : shareOf(account.cash, worth)}
          positions={account.positions.map((each) => positionRowOf(each, day, locale, worth))}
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

/** A day with its year, as the chart's title says where it starts: "Jan 12, 2025". */
const dayWithYear = (day: string, locale: string) => shortDay(day, locale, "");

/** The day of the account's prices, the oldest of its positions', and how they came. */
function pricesOf(
  positions: ReadonlyArray<PositionRead>,
  locale: string,
  day: string,
): InvestmentHeadlineProps["prices"] {
  const priced = positions.flatMap((each) => ("none" in each.value ? [] : [each.value]));
  const oldest = priced.map((each) => each.day).toSorted()[0];

  if (oldest === undefined) {
    return undefined;
  }

  const entered = priced.filter((each) => each.origin === "entered").length;

  return {
    day: shortDay(oldest, locale, day),
    origin: entered === priced.length ? "entered" : entered === 0 ? "fetched" : "both",
  };
}

/** What the headline says of the value: known, or why not and what to do about it. */
function valueOf(
  account: ShownInvestmentAccount,
  locale: string,
  day: string,
  onEnterPrice: (securityId: string) => void,
): InvestmentHeadlineProps["value"] {
  const { total } = account;
  const { figures } = account.returns;

  if (!("missing" in total)) {
    return {
      worth: total.withCash,
      notedOn:
        account.mode === "balance" && !("none" in figures)
          ? shortDay(figures.valuedOn, locale, day)
          : undefined,
    };
  }

  const unpriced = account.positions.find((each) => "none" in each.value);

  const fetchingOff = account.positions.some(
    (each) => "none" in each.value && each.value.none === "fetchingOff",
  );

  return {
    missing: missingPricesText(total.missing.length, account.currency, locale),
    onEnterPrices: unpriced === undefined ? undefined : () => onEnterPrice(unpriced.security.id),
    fetchHint: fetchingOff ? m.investmentsFetchHint() : undefined,
  };
}

/** `Glance` on its way: the headline's place, the chart's. */
function GlanceSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <InvestmentHeadlineSkeleton />
      <ValueChartSkeleton />
    </div>
  );
}

/**
 * An investment account at a glance (#511, decisions 1, 2, 3 and 6): its headline, then the chart
 * of its value over time over what was put in; without a value, what was put in alone.
 */
function Glance({
  account,
  locale,
  day,
  onEnterPrice,
}: {
  account: ShownInvestmentAccount;
  locale: string;
  day: string;
  onEnterPrice: (securityId: string) => void;
}) {
  const value = valueOf(account, locale, day, onEnterPrice);
  const known = "worth" in value;

  // Without a value, what was put in alone: the chart draws its steps and no value line.
  const days: Array<ValueDay> = known
    ? valueDaysOf(account.history)
    : account.contributions.map((each) => ({
        date: new Date(`${each.day}T00:00:00Z`),
        valueMinor: each.contributedMinor,
        contributedMinor: each.contributedMinor,
      }));

  const first = known ? account.history[0]?.day : account.contributions[0]?.day;
  const returns = known ? accountReturnsOf(account.returns, locale) : undefined;

  return (
    <div className="flex flex-col gap-6">
      <InvestmentHeadline
        name={account.name}
        closed={
          account.closedOn === null
            ? undefined
            : m.investmentsClosedOn({ day: shortDay(account.closedOn, locale, day) })
        }
        putIn={account.returns.contributed}
        value={value}
        prices={
          known && account.mode === "lines" ? pricesOf(account.positions, locale, day) : undefined
        }
        annualised={returns?.annualised}
        parts={returns?.parts}
      />
      <div className="flex flex-col gap-2 border-t pt-4">
        <ValueChart
          days={days}
          currency={account.currency}
          label={m.investmentsChartLabel({ name: account.name })}
          title={
            first === undefined
              ? undefined
              : m.investmentsChartSince({ day: dayWithYear(first, locale) })
          }
          valueMissing={known ? undefined : m.investmentsValueStarts()}
          emptyText={
            account.mode === "balance"
              ? m.investmentsChartEmptyBalance()
              : m.investmentsChartEmptyLines()
          }
        />
      </div>
    </div>
  );
}

/** An account gone meanwhile: no operation, one value for every render. */
const NO_PAGE = { operations: [], next: null, total: 0, months: [] } as const;

/** A fold's rows as read so far, and whether more remain. */
type FoldRead = {
  readonly operations: ReadonlyArray<OperationRead>;
  readonly next: string | null;
  readonly loading: boolean;
  readonly error?: string;
};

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

/** Whether an operation falls in a fold's period. */
const inFold = (operation: OperationRead, fold: OperationFold) =>
  operation.bookedOn >= fold.from && operation.bookedOn <= fold.to;

/**
 * The account's operations folded by month (#511, decision 5): the latest month open, from the
 * first page the loader read; each other fold read when it first opens, a page at a time.
 */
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
  const [read, setRead] = useState<ReadonlyMap<string, FoldRead>>(() => new Map());
  const { current, folds } = operationFolds(first.months, day);

  // The first page changed (an operation entered, corrected, deleted): drop the folds read.
  if (firstPage !== first.operations) {
    setFirstPage(first.operations);
    setRead(new Map());
  }

  /** What a fold holds so far: what was read of it, else what the first page has of it. */
  const readOf = (fold: OperationFold, index: number): FoldRead | undefined => {
    const own = read.get(fold.id);

    if (own !== undefined || index > 0) {
      return own;
    }

    const operations = first.operations.filter((each) => inFold(each, fold));

    return {
      operations,
      next: operations.length < fold.operations ? (operations.at(-1)?.id ?? null) : null,
      loading: false,
    };
  };

  async function readFold(fold: OperationFold, index: number) {
    const before = readOf(fold, index);

    if (before?.loading === true) {
      return;
    }

    const after = before?.next ?? null;
    const kept = before?.operations ?? [];

    setRead((known) =>
      new Map(known).set(fold.id, { operations: kept, next: after, loading: true }),
    );

    const result = await getInvestmentOperations({
      data: { accountId: account.id, after, from: fold.from, to: fold.to },
    }).then(
      (answer) => answer,
      () => undefined,
    );

    setRead((known) =>
      new Map(known).set(
        fold.id,
        result === undefined
          ? { operations: kept, next: after, loading: false, error: m.investmentsOlderFailed() }
          : result.ok
            ? {
                operations: [...kept, ...result.page.operations],
                next: result.page.next,
                loading: false,
              }
            : { operations: kept, next: null, loading: false },
      ),
    );
  }

  const find = (id: string) =>
    [...first.operations, ...[...read.values()].flatMap((each) => each.operations)].find(
      (each) => each.id === id,
    );

  const byHand = account.mode === "lines";

  const shown = folds.map((fold, index): OperationFoldRows => {
    const own = readOf(fold, index);

    return {
      ...fold,
      rows: own?.operations.map((operation) => rowOf(operation, locale, day)),
      loading: own?.loading,
      error: own?.error,
      onShowMore:
        own === undefined || own.next === null ? undefined : () => void readFold(fold, index),
    };
  });

  return (
    <InvestmentOperations
      label={m.investmentsOperationsLabel({ name: account.name })}
      folds={shown}
      current={current}
      justChanged={justChanged}
      emptyText={byHand ? undefined : m.investmentsKeptByBalance()}
      onOpen={(id) => {
        const index = folds.findIndex((each) => each.id === id);
        const fold = folds[index];

        if (fold !== undefined && !read.has(id)) {
          void readFold(fold, index);
        }
      }}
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
    />
  );
}
