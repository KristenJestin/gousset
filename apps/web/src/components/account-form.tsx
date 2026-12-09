import type { BalanceCategory, CategoryTree, EntryKind } from "@gousset/core";
import type {
  AccountChoice,
  AccountInput,
  AccountMode,
  CreditOrder,
} from "@gousset/core/account-values";
import {
  ACCOUNT_CHOICES,
  IssuerAliases,
  MAX_TOP_UP_DAYS,
  hasMovementCategory,
  storedAs,
} from "@gousset/core/account-values";
import { envelopeDefaults } from "@gousset/core/envelopes";
import { m } from "@gousset/i18n/messages";
import { BankField } from "@gousset/ui/components/bank-field";
import type { BankFieldBank } from "@gousset/ui/components/bank-field";
import { Button } from "@gousset/ui/components/button";
import { Combobox } from "@gousset/ui/components/combobox";
import { DatePicker } from "@gousset/ui/components/date-picker";
import { EnvelopeFields, RuleValue } from "@gousset/ui/components/envelope-fields";
import { FormMessage } from "@gousset/ui/components/form-message";
import { MoneyField } from "@gousset/ui/components/money-field";
import { Select } from "@gousset/ui/components/select";
import type { ChoiceItem } from "@gousset/ui/components/select";
import { Sheet } from "@gousset/ui/components/sheet";
import { TextField } from "@gousset/ui/components/text-field";
import { usePageLanguage } from "@gousset/ui/hooks/use-page-language";
import { useUiMessages } from "@gousset/ui/hooks/use-ui-messages";
import { CURRENCY_CODES, formatMoney } from "@gousset/ui/lib/money";
import { useQuery } from "@tanstack/react-query";
import { Schema } from "effect";
import { useState } from "react";

import { accountRefusalMessage } from "@/i18n/messages";
import { accountChoiceLabel } from "@/lib/account-labels";
import { creditOrderLabel } from "@/lib/benefit-credits";
import { categoryPath, choicesOf, shownPath } from "@/lib/categories";
import { institutionAvatar } from "@/lib/institution-logo";
import { whileBusy } from "@/lib/while-busy";
import { categoryQueries } from "@/queries/categories";
import { institutionQueries } from "@/queries/institutions";

/** What the create and edit forms send: `AccountInput`'s shape, with `institution` never `undefined`. */
export type AccountFormValues = {
  name: string;
  choice: AccountChoice;
  /**
   * Its bank's name (#209), empty for none: one of the user's banks, or a new name, which the server
   * makes into a bank of theirs with the account.
   */
  institution: string;
  currency: string;
  mode: AccountMode;
  openingBalanceMinor: number;
  openedOn: string | null;
  settlesIntoAccountId: string | null;
  /**
   * A benefit account's order of use; `null` when it is not known (a benefit account kept by its
   * balance), which leaves it as it is.
   */
  creditOrder: CreditOrder | null;
  /**
   * An account kept by its balance: the category its movements go to (#31); `null` for none, each
   * movement then going to its kind's fallback. Not sent for an account kept by its lines, which
   * keeps it.
   */
  balanceCategoryId: string | null;
  /** A benefit account: the days its issuer may take to book a top-up on the bank card (#28). */
  topUpDays: number;
  /** A benefit account: the most the card pays a day; `null` when unknown. */
  topUpCapMinor: number | null;
  /** A benefit account: other names its issuer goes by on bank lines (#215). */
  issuerAliases: ReadonlyArray<string>;
  /** A savings or securities account: the user's own envelope it is under; `null` for none. */
  ownEnvelope: string | null;
  /**
   * Under an envelope (#253): the cap the account keeps of its own; `null` where it follows the
   * envelope's rule (`envelopeDefaults`), as the account stores it.
   */
  contributionCapMinor: number | null;
  /** Under an envelope: the key date the account keeps of its own; `null` follows the rule. */
  envelopeKeyDate: string | null;
  /** A loan: what was borrowed, as the user enters it (#396); `null` when unknown. */
  borrowedMinor: number | null;
};

/** What a submit answers: the id of the account written (new, or the one edited), or a refusal. */
export type AccountFormResult =
  | { ok: true; id?: string }
  | {
      ok: false;
      code: string;
      /** The receipts on the movements an edit would delete, which refuse it (#347). */
      receipts?: ReadonlyArray<{ readonly fileName: string; readonly bookedOn: string }>;
    };

const CHOICE_SET: ReadonlySet<string> = new Set(ACCOUNT_CHOICES);

function isAccountChoice(value: string): value is AccountChoice {
  return CHOICE_SET.has(value);
}

const MODE_SET: ReadonlySet<string> = new Set([
  "lines",
  "balance",
] satisfies ReadonlyArray<AccountMode>);

function isAccountMode(value: string): value is AccountMode {
  return MODE_SET.has(value);
}

/** The refusals said under the Bank field rather than under the form. */
const BANK_CODES: ReadonlySet<string> = new Set(["BANK_NAME_BLANK", "BANK_NAME_TOO_LONG"]);

const CREDIT_ORDERS = [
  "oldest_first",
  "expiring_first",
] as const satisfies ReadonlyArray<CreditOrder>;

const CREDIT_ORDER_SET: ReadonlySet<string> = new Set(CREDIT_ORDERS);

function isCreditOrder(value: string): value is CreditOrder {
  return CREDIT_ORDER_SET.has(value);
}

/** Every currency an account can be opened in, by its ISO 4217 code alone. */
const CURRENCY_ITEMS: ReadonlyArray<ChoiceItem> = CURRENCY_CODES.map((code) => ({
  value: code,
  label: code,
}));

/** Which of an envelope's fields a choice's form shows; `null` for a kind under none. */
type ShownEnvelope = {
  /** An envelope of the user's own, which they name: its cap and key date once it is named. */
  readonly own: boolean;
  readonly cap: boolean;
  readonly keyDate: boolean;
};

/**
 * A PEA: its cap and key date; life insurance and a PER (its retirement day, #530): its key date,
 * the law setting no cap; a Livret A:
 * its cap, with no key date; a savings or securities account: an envelope of the user's own.
 */
const ENVELOPE_FIELDS = {
  current: null,
  savings: { own: true, cap: true, keyDate: true },
  livret_a: { own: false, cap: true, keyDate: false },
  card: null,
  securities: { own: true, cap: true, keyDate: true },
  pea: { own: false, cap: true, keyDate: true },
  life_insurance: { own: false, cap: false, keyDate: true },
  per: { own: false, cap: false, keyDate: true },
  loan: null,
  benefit: null,
} as const satisfies { readonly [Choice in AccountChoice]: ShownEnvelope | null };

/**
 * An envelope's values as the form sends them (#253): only those whose field the choice shows, an
 * envelope of the user's own once it is named; the others are left out, which keeps the account's
 * own. A value `null` follows the envelope's rule.
 */
function envelopeInput(
  values: AccountFormValues,
): Pick<AccountInput, "ownEnvelope" | "contributionCapMinor" | "envelopeKeyDate"> {
  const shown = ENVELOPE_FIELDS[values.choice];

  if (shown === null) {
    return {};
  }

  const named = !shown.own || values.ownEnvelope !== null;

  return {
    ownEnvelope: shown.own ? values.ownEnvelope : undefined,
    contributionCapMinor: named && shown.cap ? values.contributionCapMinor : undefined,
    envelopeKeyDate: named && shown.keyDate ? values.envelopeKeyDate : undefined,
  };
}

/** What the cap's field says under it: the law's cap, on what is paid in or on the balance. */
function capHint(choice: AccountChoice, rule: string | null): string {
  if (choice === "savings" || choice === "securities") {
    return m.fieldEnvelopeCapOwn();
  }

  if (rule === null) {
    return m.fieldEnvelopeCapInEuros();
  }

  return choice === "livret_a"
    ? m.fieldEnvelopeCapBalanceRule({ amount: rule })
    : m.fieldEnvelopeCapRule({ amount: rule });
}

/** What the key date's field says under it: the rule's years, or a day of the user's own. */
function keyDateHint(choice: AccountChoice): string {
  if (choice === "pea") {
    return m.fieldEnvelopeKeyDatePea();
  }

  return choice === "life_insurance"
    ? m.fieldEnvelopeKeyDateLifeInsurance()
    : m.fieldEnvelopeKeyDateOwn();
}

/** `AccountFormValues` as `createAccount` and `editAccount` take them (`AccountInput`'s shape). */
export function accountFormInput(values: AccountFormValues) {
  return {
    name: values.name,
    choice: values.choice,
    institution: values.institution.trim() === "" ? undefined : values.institution,
    currency: values.currency,
    mode: values.mode,
    openingBalanceMinor: values.openingBalanceMinor,
    openedOn: values.openedOn ?? undefined,
    settlesIntoAccountId: values.settlesIntoAccountId ?? undefined,
    creditOrder: values.choice === "benefit" ? (values.creditOrder ?? undefined) : undefined,
    // None is sent as `null`, which clears it; left out, an edit keeps the account's own.
    // An investment account or a loan has none (#411): null clears a stale one.
    balanceCategoryId: hasMovementCategory(values.choice)
      ? values.mode === "balance"
        ? values.balanceCategoryId
        : undefined
      : null,
    // Read for a benefit account only; left out for another kind, which keeps them.
    topUpDays: values.choice === "benefit" ? values.topUpDays : undefined,
    topUpCapMinor: values.choice === "benefit" ? values.topUpCapMinor : undefined,
    issuerAliases: values.choice === "benefit" ? values.issuerAliases : undefined,
    // Read for a loan only; another kind keeps none.
    borrowedMinor: values.choice === "loan" ? values.borrowedMinor : undefined,
    ...envelopeInput(values),
  };
}

const areIssuerAliases = Schema.is(IssuerAliases);

/** The issuer's other names as the field writes them: separated by commas, blanks dropped. */
function aliasesIn(text: string): ReadonlyArray<string> {
  return text
    .split(",")
    .map((alias) => alias.trim())
    .filter((alias) => alias !== "");
}

function topUpDaysLabel(count: number): string {
  if (count === 0) {
    return m.topUpDaysSame();
  }

  return count === 1 ? m.topUpDaysOne() : m.topUpDaysCount({ count: String(count) });
}

const TOP_UP_DAY_ITEMS: ReadonlyArray<ChoiceItem> = Array.from(
  { length: MAX_TOP_UP_DAYS + 1 },
  (_, count) => ({
    value: String(count),
    label: topUpDaysLabel(count),
  }),
);

/** The category field's value for none: a category's id is a UUID, never this word. */
const NO_CATEGORY = "none";

/** A category's path with its kind, so that two of the same name stay apart: "Other (income)". */
function withKind(kind: EntryKind, path: string): string {
  return kind === "expense"
    ? m.accountFormCategoryExpense({ name: path })
    : m.accountFormCategoryIncome({ name: path });
}

/**
 * The categories an account kept by its balance can send its movements to: none, then the user's
 * expense and income categories in use, each top-level one before its children; and the account's
 * own when it is archived, which it keeps.
 */
function balanceCategoryItems(
  tree: CategoryTree | undefined,
  current: BalanceCategory | null,
): ReadonlyArray<ChoiceItem> {
  const inUse = (["expense", "income"] as const).flatMap((kind) =>
    (tree === undefined ? [] : choicesOf(tree, kind)).flatMap((top) => [
      { value: top.id, label: withKind(kind, top.name) },
      ...top.children.map((child) => ({
        value: child.id,
        label: withKind(kind, categoryPath({ name: child.name, parentName: top.name })),
      })),
    ]),
  );

  const kept =
    current === null || inUse.some((item) => item.value === current.id)
      ? []
      : [
          {
            value: current.id,
            label: withKind(
              current.kind,
              current.archived
                ? m.accountBalanceCategoryArchived({ name: shownPath(current.name) })
                : shownPath(current.name),
            ),
          },
        ];

  return [{ value: NO_CATEGORY, label: m.accountBalanceCategoryNone() }, ...inUse, ...kept];
}

export type AccountFormProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  submitLabel: string;
  initial: AccountFormValues;
  /** The user's open current accounts, for a card's "settles into"; by id and name. */
  settlesIntoChoices: ReadonlyArray<{ id: string; name: string }>;
  /**
   * The account's category as it is, for an account kept by its balance: still offered when it is
   * archived, which no other account may choose.
   */
  balanceCategory?: BalanceCategory | null;
  /**
   * Today, or the current month, on the server's clock: a receipt a refusal names carries its
   * day's year when it is another year's (#288).
   */
  today: string;
  onSubmit: (values: AccountFormValues) => Promise<AccountFormResult>;
  /** Called once a write succeeds, before the sheet closes, with the account's id when given. */
  onSaved?: (accountId: string | undefined) => void;
};

/**
 * The account create and edit form, a long form in a side `Sheet` (docs/design.md, "Actions and
 * forms"; a sheet along the bottom edge on a phone) composed of `packages/ui` fields: name, kind,
 * bank (#209: one of the user's banks, which it reads itself, or a new one by its name, made with
 * the account), currency, tracking, opening balance, opened on and, for a card, the current account
 * it settles into; for a benefit account, the order its credits are used in and, kept by its lines,
 * the days its issuer takes to book a top-up and its daily cap (#28), and in both modes the other
 * names its issuer goes by on bank lines (#215); for an account kept by
 * its balance, the category its movements go to, among the categories it reads itself (the page's
 * loader reads them first); for a kind that can be under a tax envelope (#253), its section: a
 * PEA's cap and key date, life insurance's key date, a Livret A's cap, filled in from the law
 * (`envelopeDefaults`, the key date following the opening day) with "Back to the rule" once
 * changed, or a savings or securities account's envelope of its own, its cap and key date once
 * named. `key`d by the account's id (or "new") at the call site so that editing another account
 * starts from its own values. Motion: the shared `Sheet`'s, sliding in from its edge over the
 * backdrop, cut under reduced motion; the category field and the envelope's section appear with no
 * motion of their own.
 */
export function AccountForm({
  open,
  onOpenChange,
  title,
  submitLabel,
  initial,
  settlesIntoChoices,
  balanceCategory = null,
  today,
  onSubmit,
  onSaved,
}: AccountFormProps) {
  const messages = useUiMessages();
  const { data: categories } = useQuery(categoryQueries.list());
  const { data: institutions } = useQuery(institutionQueries.list());
  const [name, setName] = useState(initial.name);
  const [choice, setChoice] = useState<AccountChoice>(initial.choice);
  const [institution, setInstitution] = useState(initial.institution);
  const [currency, setCurrency] = useState(initial.currency);
  const [openingBalanceInvalid, setOpeningBalanceInvalid] = useState(false);
  const [mode, setMode] = useState<AccountMode>(initial.mode);
  const [openingBalanceMinor, setOpeningBalanceMinor] = useState(initial.openingBalanceMinor);
  const [openedOn, setOpenedOn] = useState<string | null>(initial.openedOn);

  const [settlesIntoAccountId, setSettlesIntoAccountId] = useState<string | null>(
    initial.settlesIntoAccountId,
  );

  const [creditOrder, setCreditOrder] = useState<CreditOrder | null>(initial.creditOrder);

  const [balanceCategoryId, setBalanceCategoryId] = useState<string | null>(
    initial.balanceCategoryId,
  );

  const [topUpDays, setTopUpDays] = useState(initial.topUpDays);
  const [topUpCapMinor, setTopUpCapMinor] = useState<number | null>(initial.topUpCapMinor);
  const [borrowedMinor, setBorrowedMinor] = useState<number | null>(initial.borrowedMinor);
  const [aliasesText, setAliasesText] = useState(() => initial.issuerAliases.join(", "));
  const aliases = aliasesIn(aliasesText);
  const aliasesInvalid = !areIssuerAliases(aliases);
  const [ownEnvelope, setOwnEnvelope] = useState(initial.ownEnvelope ?? "");
  // An envelope's value follows its rule (the key date a new opening day) until it is changed.
  const [capFollowsRule, setCapFollowsRule] = useState(initial.contributionCapMinor === null);
  const [envelopeCapMinor, setEnvelopeCapMinor] = useState(initial.contributionCapMinor);
  // The cap's field reads its value once: a new key draws it again with the rule's.
  const [capField, setCapField] = useState(0);
  const [keyDateFollowsRule, setKeyDateFollowsRule] = useState(initial.envelopeKeyDate === null);
  const [keyDate, setKeyDate] = useState(initial.envelopeKeyDate);
  const [error, setError] = useState<string>();
  const [bankError, setBankError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const locale = usePageLanguage();
  const shownEnvelope = ENVELOPE_FIELDS[choice];
  const ownName = ownEnvelope.trim();
  const named = shownEnvelope !== null && (!shownEnvelope.own || ownName !== "");
  // A savings or securities account's own envelope has no rule: its values are none until given.
  const rule = envelopeDefaults(storedAs(choice).envelope ?? "other", currency, openedOn);
  const shownCap = capFollowsRule ? rule.capMinor : envelopeCapMinor;
  const shownKeyDate = keyDateFollowsRule ? rule.keyDate : keyDate;
  const capChanged = shownCap !== rule.capMinor;
  const keyDateChanged = shownKeyDate !== rule.keyDate;
  const envelopeCapInvalid = named && shownCap !== null && shownCap <= 0;

  const ruleCap =
    rule.capMinor === null
      ? null
      : formatMoney({ minor: rule.capMinor, currency }, { locale, whole: true });

  const choiceItems: ReadonlyArray<ChoiceItem> = ACCOUNT_CHOICES.map((value) => ({
    value,
    label: accountChoiceLabel(value),
  }));

  const modeItems: ReadonlyArray<ChoiceItem> = [
    { value: "lines", label: messages.accounts.trackingLines },
    { value: "balance", label: messages.accounts.trackingBalance },
  ];

  const creditOrderItems: ReadonlyArray<ChoiceItem> = CREDIT_ORDERS.map((value) => ({
    value,
    label: creditOrderLabel(value),
  }));

  const banks: ReadonlyArray<BankFieldBank> = (institutions ?? []).map((bank) => ({
    ...institutionAvatar(bank),
    accounts: bank.accounts.open + bank.accounts.closed,
  }));

  const settlesItems: ReadonlyArray<ChoiceItem> = settlesIntoChoices.map((account) => ({
    value: account.id,
    label: account.name,
  }));

  function capBackToRule() {
    setCapFollowsRule(true);
    setCapField(capField + 1);
  }

  function onChoiceChange(value: string | null) {
    if (value !== null && isAccountChoice(value)) {
      setChoice(value);
      // Another envelope, or none: its values start from its own rule.
      capBackToRule();
      setKeyDateFollowsRule(true);
    }
  }

  function onCapChange(minor: number | null) {
    setCapFollowsRule(false);
    setEnvelopeCapMinor(minor);
  }

  function onKeyDateChange(day: string | null) {
    setKeyDateFollowsRule(false);
    setKeyDate(day);
  }

  function onModeChange(value: string | null) {
    if (value !== null && isAccountMode(value)) {
      setMode(value);
    }
  }

  function onCreditOrderChange(value: string | null) {
    if (value !== null && isCreditOrder(value)) {
      setCreditOrder(value);
    }
  }

  async function submit() {
    // Only while the field is shown: a cap typed then hidden by another kind or mode blocks nothing.
    const capInvalid =
      choice === "benefit" && mode === "lines" && topUpCapMinor !== null && topUpCapMinor <= 0;

    const aliasesRefused = choice === "benefit" && aliasesInvalid;
    const borrowedRefused = choice === "loan" && borrowedMinor !== null && borrowedMinor <= 0;

    if (
      openingBalanceInvalid ||
      capInvalid ||
      aliasesRefused ||
      envelopeCapInvalid ||
      borrowedRefused
    ) {
      return;
    }

    const result = await whileBusy(setBusy, () =>
      onSubmit({
        name,
        choice,
        institution,
        currency,
        mode,
        openingBalanceMinor,
        openedOn,
        settlesIntoAccountId: choice === "card" ? settlesIntoAccountId : null,
        creditOrder: choice === "benefit" ? creditOrder : null,
        // An investment account or a loan has none (#411): sent as null, which clears a stale one.
        balanceCategoryId:
          mode === "balance" && hasMovementCategory(choice) ? balanceCategoryId : null,
        topUpDays,
        // A cap hidden by the mode, or left invalid there, is not sent: the account keeps its own.
        topUpCapMinor:
          mode === "lines" && (topUpCapMinor === null || topUpCapMinor > 0)
            ? topUpCapMinor
            : initial.topUpCapMinor,
        issuerAliases: aliases,
        ownEnvelope: ownName === "" ? null : ownName,
        // The rule's value is sent as `null`, which follows the rule; another as itself.
        contributionCapMinor: capChanged ? shownCap : null,
        envelopeKeyDate: keyDateChanged ? shownKeyDate : null,
        borrowedMinor,
      }),
    );

    if (!result.ok) {
      const message = accountRefusalMessage(result.code, {
        receipts: result.receipts ?? [],
        today,
      });

      const aboutBank = BANK_CODES.has(result.code);

      setBankError(aboutBank ? message : undefined);
      setError(aboutBank ? undefined : message);

      return;
    }

    setError(undefined);
    setBankError(undefined);
    onSaved?.(result.id);
    onOpenChange(false);
  }

  return (
    <Sheet
      title={title}
      open={open}
      onOpenChange={onOpenChange}
      // While the form is sent it stays open: its answer lands on the form that sent it.
      sending={busy}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      actions={
        <Button type="submit" loading={busy}>
          {submitLabel}
        </Button>
      }
    >
      <TextField
        label={m.fieldName()}
        value={name}
        onChange={(event) => setName(event.target.value)}
        autoComplete="off"
        required
      />
      <Select
        label={m.fieldKind()}
        items={choiceItems}
        value={choice}
        onValueChange={onChoiceChange}
        required
      />
      <BankField
        value={institution}
        onValueChange={(next) => {
          setInstitution(next);
          setBankError(undefined);
        }}
        banks={banks}
        error={bankError}
      />
      <Combobox
        label={m.fieldCurrency()}
        placeholder={m.fieldCurrencyPlaceholder()}
        items={CURRENCY_ITEMS}
        value={currency}
        onValueChange={(value) => setCurrency(value ?? currency)}
        required
      />
      <Select
        label={m.fieldMode()}
        items={modeItems}
        value={mode}
        onValueChange={onModeChange}
        required
      />
      {mode === "balance" && hasMovementCategory(choice) ? (
        <Combobox
          label={m.fieldBalanceCategory()}
          description={m.fieldBalanceCategoryDescription()}
          placeholder={m.categoriesSearch()}
          items={balanceCategoryItems(categories, balanceCategory)}
          value={balanceCategoryId ?? NO_CATEGORY}
          onValueChange={(value) =>
            setBalanceCategoryId(value === null || value === NO_CATEGORY ? null : value)
          }
        />
      ) : null}
      <MoneyField
        label={m.fieldOpeningBalance()}
        currency={currency}
        value={openingBalanceMinor}
        error={openingBalanceInvalid ? m.fieldOpeningBalanceInvalid() : undefined}
        onValueChange={(minor) => {
          setOpeningBalanceInvalid(minor === null);

          if (minor !== null) {
            setOpeningBalanceMinor(minor);
          }
        }}
      />
      <DatePicker label={m.fieldOpenedOn()} value={openedOn} onValueChange={setOpenedOn} />
      {choice === "card" ? (
        <Select
          label={m.fieldSettlesInto()}
          items={settlesItems}
          value={settlesIntoAccountId}
          onValueChange={setSettlesIntoAccountId}
          required
        />
      ) : null}
      {choice === "loan" ? (
        <MoneyField
          label={m.fieldBorrowed()}
          description={m.fieldBorrowedDescription()}
          currency={currency}
          value={borrowedMinor}
          error={
            borrowedMinor !== null && borrowedMinor <= 0 ? m.fieldBorrowedInvalid() : undefined
          }
          onValueChange={setBorrowedMinor}
        />
      ) : null}
      {choice === "benefit" ? (
        <Select
          label={m.fieldCreditOrder()}
          items={creditOrderItems}
          value={creditOrder}
          onValueChange={onCreditOrderChange}
        />
      ) : null}
      {choice === "benefit" && mode === "lines" ? (
        <>
          <Select
            label={m.fieldTopUpDays()}
            description={m.fieldTopUpDaysDescription()}
            items={TOP_UP_DAY_ITEMS}
            value={String(topUpDays)}
            onValueChange={(value) => setTopUpDays(value === null ? topUpDays : Number(value))}
          />
          <MoneyField
            label={m.fieldTopUpCap()}
            description={m.fieldTopUpCapDescription()}
            currency={currency}
            value={topUpCapMinor}
            error={
              topUpCapMinor !== null && topUpCapMinor <= 0 ? m.fieldTopUpCapInvalid() : undefined
            }
            onValueChange={setTopUpCapMinor}
          />
        </>
      ) : null}
      {choice === "benefit" ? (
        <TextField
          label={m.fieldIssuerAliases()}
          description={m.fieldIssuerAliasesDescription()}
          value={aliasesText}
          error={aliasesInvalid ? m.fieldIssuerAliasesInvalid() : undefined}
          onChange={(event) => setAliasesText(event.target.value)}
          autoComplete="off"
        />
      ) : null}
      {shownEnvelope === null ? null : (
        <EnvelopeFields source={shownEnvelope.own ? "own" : "law"}>
          {shownEnvelope.own ? (
            <TextField
              label={m.fieldOwnEnvelope()}
              description={m.fieldOwnEnvelopeDescription()}
              value={ownEnvelope}
              onChange={(event) => setOwnEnvelope(event.target.value)}
              autoComplete="off"
            />
          ) : null}
          {named && shownEnvelope.cap ? (
            <RuleValue
              field={m.fieldEnvelopeCap()}
              // An envelope of the user's own has no rule to go back to.
              changed={!shownEnvelope.own && capChanged}
              onBackToRule={capBackToRule}
            >
              <MoneyField
                key={capField}
                label={m.fieldEnvelopeCap()}
                description={capHint(choice, ruleCap)}
                currency={currency}
                value={shownCap}
                error={envelopeCapInvalid ? m.fieldEnvelopeCapInvalid() : undefined}
                onValueChange={onCapChange}
              />
            </RuleValue>
          ) : null}
          {named && shownEnvelope.keyDate ? (
            <RuleValue
              field={m.fieldEnvelopeKeyDate()}
              changed={!shownEnvelope.own && keyDateChanged}
              onBackToRule={() => setKeyDateFollowsRule(true)}
            >
              <DatePicker
                label={m.fieldEnvelopeKeyDate()}
                description={keyDateHint(choice)}
                value={shownKeyDate}
                onValueChange={onKeyDateChange}
              />
            </RuleValue>
          ) : null}
        </EnvelopeFields>
      )}
      <FormMessage message={error} />
    </Sheet>
  );
}
