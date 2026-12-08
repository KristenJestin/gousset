import { Effect, Result } from "effect";

import { AccountStore } from "./account-store";
import type {
  AccountChange,
  AccountContents,
  AccountFacts,
  AccountRecord,
  BalanceCategory,
  ChoosableCategory,
  DeletionFacts,
  EditFacts,
  NewAccount,
} from "./account-store";
import {
  DEFAULT_CHART_DAYS,
  DEFAULT_LINES,
  DEFAULT_TOP_UP_DAYS,
  MAX_CHART_DAYS,
  MAX_LINES,
  choiceOf,
  compactIban,
  groupOf,
  storedAs,
  hasMovementCategory,
} from "./account-values";
import type {
  AccountChoice,
  AccountEnvelope,
  AccountGroup,
  AccountHolding,
  AccountInput,
  AccountKind,
  AccountMode,
  CreditOrder,
} from "./account-values";
import { cardDebitsOf, closingOf, monthsOf } from "./account-blocks";
import type { AccountClosing, AccountMonth, CardDebits } from "./account-blocks";
import { MovementHoldsReceipts } from "./attachments/errors";
import {
  addDays,
  balanceAt,
  balanceCheck,
  balancesAfter,
  dailyBalances,
  daysFrom,
  groupAccounts,
  groupByInstitution,
  looksEmpty,
} from "./balances";
import type { DayBalance, InstitutionGroup } from "./balances";
import { creditsLeft, expiringOf } from "./credits";
import { capMeasureOf, envelopeDefaults, envelopeFigures } from "./envelopes";
import type { EnvelopeFacts, EnvelopeFigures } from "./envelopes";
import {
  AccountAlreadyClosed,
  AccountKeptByLines,
  AccountNameAmbiguous,
  AccountNameUnknown,
  AccountNotClosed,
  AccountNotEmpty,
  AccountNotFound,
  BalanceCategoryRefused,
  CurrencyLocked,
  DayRangeRefused,
  EnvelopeRefused,
  ExpiryBeforeCredit,
  IbanTaken,
  NotACredit,
  SettlementRefused,
} from "./errors";
import { InstitutionNameRefused } from "./institutions/errors";
import { MAX_INSTITUTION_NAME, bankNamed } from "./institutions/names";
import type { Look } from "./look";
import type { Money } from "./month";
import type { LineCashMove, LineTrade } from "./investments/line-trades";
import type { LinePlanned } from "./planned/paying";
import type { SubjectName } from "./subjects/counting";
import { today } from "./today";

// The accounts, read for the web app's server functions and the MCP door alike: every figure is
// computed here, on read, from what the store gives (docs/data-model.md, "Open choices").

/** How far an account's statements go: an import's last day, or a statement balance's day. */
export type StatementsUntil = {
  readonly day: string;
  readonly from: "import" | "statement_balance";
};

/** An account as the accounts page lists it. */
export type AccountSummary = {
  readonly id: string;
  readonly name: string;
  /** The name of the institution it is at (#209); null for none. */
  readonly institution: string | null;
  /** That institution's id; null for none. */
  readonly institutionId: string | null;
  /** How that institution is shown: its logo, or its initials on a colour; null for none. */
  readonly institutionLook: Look | null;
  readonly choice: AccountChoice;
  readonly kind: AccountKind;
  readonly group: AccountGroup;
  readonly currency: string;
  readonly mode: AccountMode;
  /** The balance at the end of today. */
  readonly balance: Money;
  readonly statementsUntil: StatementsUntil | null;
  readonly closedOn: string | null;
  /** Under a tax envelope (#253): its cap, the room left, its key date; null under none. */
  readonly envelopeFigures: EnvelopeFigures | null;
};

export type AccountGroupList = {
  readonly group: AccountGroup;
  readonly accounts: ReadonlyArray<AccountSummary>;
  /** One total per currency, never converted. */
  readonly totals: ReadonlyArray<Money>;
};

/**
 * The open accounts at one institution (#209), as the accounts page groups them by bank: the
 * institution (null for the accounts at none, which come last), its accounts by name, and one total
 * per currency, never converted, of every one of them, loans included.
 */
export type AccountInstitutionGroup = InstitutionGroup<AccountSummary>;

/** The accounts page: the four groups in order, then the closed accounts, out of the totals. */
export type AccountList = {
  /** Today, the day the balances are given for. */
  readonly day: string;
  readonly groups: ReadonlyArray<AccountGroupList>;
  /**
   * The same open accounts grouped by bank instead (#209): each institution that has some, by
   * name, then those at none.
   */
  readonly byInstitution: ReadonlyArray<AccountInstitutionGroup>;
  readonly closed: ReadonlyArray<AccountSummary>;
};

/** A counted line of the account, with the balance after it (lines mode only). */
export type AccountLine = {
  readonly id: string;
  readonly bookedOn: string;
  readonly valueOn: string | null;
  readonly label: string;
  readonly memo: string | null;
  readonly counterpartyName: string | null;
  readonly amount: Money;
  /** Null for an account kept by its balance, whose noted balances are what it holds. */
  readonly balanceAfter: Money | null;
  /** A credit of a benefit account: the day it expires. */
  readonly expiresOn: string | null;
  /** The movement a noted balance makes (#31): it has no label, the interface names it. */
  readonly fromBalance: boolean;
  /** Its entries' subjects (#37), each once, by name: none for most lines. */
  readonly subjects: ReadonlyArray<SubjectName>;
  /** The planned payment's occurrence it paid (#279, #454): null for most lines. */
  readonly planned?: LinePlanned | null;
  /** The trade it is the cash of (#455): null for most lines. */
  readonly trade?: LineTrade | null;
  /** The deposit or withdrawal it is the cash of (#482): null for most lines. */
  readonly cashMove?: LineCashMove | null;
};

/** A credit of a benefit account with something left on it. */
export type AccountCredit = {
  /** Null for the opening balance, the oldest credit, which is no line. */
  readonly lineId: string | null;
  /** Null for the opening balance. */
  readonly creditedOn: string | null;
  /** Null for the opening balance. */
  readonly label: string | null;
  readonly amount: Money;
  readonly left: Money;
  readonly expiresOn: string | null;
};

/** What is left of a benefit account's credits, computed on read in its order of use. */
export type AccountCredits = {
  readonly order: CreditOrder;
  /** The credits with something left, in order of use: the first is the next one used. */
  readonly open: ReadonlyArray<AccountCredit>;
  /** What is left on the credits with an expiry, summed by expiry day, soonest first. */
  readonly expiring: ReadonlyArray<{ readonly day: string; readonly amount: Money }>;
  /** What the outgoing lines took beyond every credit before them, until a later credit covers it. */
  readonly uncovered: Money;
};

/** The account's balance against one statement balance, at the end of its day. */
export type StatementCheckEntry = {
  readonly day: string;
  readonly statement: Money;
  readonly app: Money;
  /** What the app counts beyond the statement: negative when it counts less. */
  readonly difference: Money;
};

/** The account's balance against its latest statement balance, at the end of that day. */
export type StatementCheck = StatementCheckEntry & {
  readonly agrees: boolean;
  /** Earlier statement balances that disagree with the app's balance at the end of their day. */
  readonly earlierMismatches: ReadonlyArray<StatementCheckEntry>;
};

/** An account's page. */
export type AccountDetail = {
  readonly account: AccountSummary & {
    readonly envelope: AccountEnvelope | null;
    readonly openingBalance: Money;
    readonly openedOn: string | null;
    /** In which order a benefit account's credits are used; read for a benefit account only. */
    readonly creditOrder: CreditOrder;
    /** A card's current account. */
    readonly settlesInto: { readonly id: string; readonly name: string } | null;
    /** Read for an account kept by its balance: the category its movement goes to (#31). */
    readonly balanceCategory: BalanceCategory | null;
    /** Read for a benefit account: the days its issuer may take to book a top-up (#28). */
    readonly topUpDays: number;
    /** Read for a benefit account: the most the card pays a day; null when unknown. */
    readonly topUpCap: Money | null;
    /** Read for a loan (#396): what was borrowed, as the user entered it; null when unknown. */
    readonly borrowed: Money | null;
    /**
     * Under an envelope (#253): the cap and the key date the account keeps of its own, as stored;
     * null where it follows its envelope's rule, which `envelopeFigures` reads instead. The form
     * reads them to tell a value of the account's from the rule's.
     */
    readonly envelopeOwn: {
      readonly capMinor: number | null;
      readonly keyDate: string | null;
    };
    /** Read for a benefit account: other names its issuer goes by on bank lines (#215). */
    readonly issuerAliases: ReadonlyArray<string>;
    /** What an imported file recognises the account by (#458); null for none. */
    readonly iban: string | null;
    readonly number: string | null;
  };
  readonly day: string;
  readonly balance: Money;
  /** The current month's counted money in, from the 1st to `day`. */
  readonly monthIn: Money;
  /** The current month's counted money out, from the 1st to `day`, as a positive amount. */
  readonly monthOut: Money;
  /** Counted lines, newest first. */
  readonly lines: ReadonlyArray<AccountLine>;
  /** Older lines remain: read them with `before` set to this line's id. */
  readonly olderBefore: string | null;
  /** The balance at the end of each day of the range, with no gap, in the account's currency. */
  readonly daily: {
    readonly from: string;
    readonly to: string;
    readonly balances: ReadonlyArray<DayBalance>;
  };
  /** Null when no statement gave a balance. */
  readonly check: StatementCheck | null;
  /** Null unless the account is a benefit account kept by its lines. */
  readonly credits: AccountCredits | null;
  /**
   * An account kept by its balance: every balance noted on it, a day after today included, oldest
   * first, which its page corrects or removes (#274); none for an account kept by its lines.
   */
  readonly noted: ReadonlyArray<DayBalance>;
  /** Every month with a counted line up to today, newest first: how many and their sum (#509). */
  readonly months: ReadonlyArray<AccountMonth>;
  /** A deferred card (#509): what its next debit pays, and its last debits; null for another. */
  readonly card: CardDebits | null;
  /** A closed account (#509): what was on it when it closed; null for an open one. */
  readonly closing: AccountClosing | null;
};

/** What an account's page reads beyond its settings. */
export type AccountView = {
  /** Read lines older than this line (the id a page gave in `olderBefore`). */
  readonly before?: string;
  /** How many lines, newest first: 50 by default, 200 at most. */
  readonly limit?: number;
  /** The chart's days, both included: the last 90 days to today by default, 366 at most. */
  readonly from?: string;
  readonly to?: string;
};

const money = (minor: number, currency: string): Money => ({ minor, currency });

/** How far an account's statements go: its done imports' last day, else its latest statement balance. */
export function statementsUntil(
  facts: Pick<AccountFacts, "importedTo"> & {
    readonly statements: ReadonlyArray<{ readonly day: string }>;
  },
): StatementsUntil | null {
  if (facts.importedTo !== null) {
    return { day: facts.importedTo, from: "import" };
  }

  const latest = facts.statements.at(-1);

  return latest === undefined ? null : { day: latest.day, from: "statement_balance" };
}

/** What counts against an account's cap, and since when when its deposits may not all be known. */
type Counted = Pick<EnvelopeFacts, "countedMinor" | "knownSince">;

/**
 * What counts against an account's cap: its balance on a savings account; on an investment account
 * what was paid in, its opening balance counted as paid in (at most: it may hold gains), and the
 * money in among the lines its net contributions count (#397, #404), whatever its mode. Kept by its
 * balance, those are the transfers paired to it: unknown with none; known since the first of them
 * only when it was opened before it, or on a day unknown, whose deposits before it may not have
 * been imported. Kept by its lines, its opening balance holds what came before its first line.
 */
function countedAgainstCap(facts: AccountFacts, balanceMinor: number): Counted {
  const { account, contributions } = facts;
  const opening = Math.max(account.openingBalanceMinor, 0);

  if (capMeasureOf(account.kind) === "balance") {
    return { countedMinor: balanceMinor, knownSince: null };
  }

  if (account.mode === "lines") {
    return { countedMinor: opening + contributions.inMinor, knownSince: null };
  }

  if (contributions.since === null) {
    return { countedMinor: null, knownSince: null };
  }

  const complete = account.openedOn !== null && account.openedOn >= contributions.since;

  return {
    countedMinor: opening + contributions.inMinor,
    knownSince: complete ? null : contributions.since,
  };
}

/**
 * An account's envelope figures on `day`, its balance being `balanceMinor`; null under none. A cap
 * or a key date it keeps null is its envelope's rule (`envelopeDefaults`).
 */
function envelopeFiguresOf(
  facts: AccountFacts,
  balanceMinor: number,
  day: string,
): EnvelopeFigures | null {
  const { account } = facts;

  if (account.envelope === null) {
    return null;
  }

  const rule = envelopeDefaults(account.envelope, account.currency, account.openedOn);

  return envelopeFigures({
    envelope: account.envelope,
    name: account.envelopeName,
    kind: account.kind,
    capMinor: account.contributionCapMinor ?? rule.capMinor,
    keyDate: account.envelopeKeyDate ?? rule.keyDate,
    openedOn: account.openedOn,
    ...countedAgainstCap(facts, balanceMinor),
    day,
  });
}

function summaryOf(facts: AccountFacts, day: string): AccountSummary {
  const { account } = facts;
  const balanceMinor = balanceAt(account, facts.countedMinor, facts.noted, day, facts.schedule);

  return {
    id: account.id,
    name: account.name,
    institution: account.institution,
    institutionId: facts.institution?.id ?? null,
    institutionLook: facts.institution?.look ?? null,
    choice: choiceOf(account.kind, account.envelope),
    kind: account.kind,
    group: groupOf(account.kind),
    currency: account.currency,
    mode: account.mode,
    balance: money(balanceMinor, account.currency),
    statementsUntil: statementsUntil(facts),
    closedOn: account.closedOn,
    envelopeFigures: envelopeFiguresOf(facts, balanceMinor, day),
  };
}

/** A benefit account's credits as of `day`, replayed from its counted lines up to then. */
const creditsOf = (owner: string, account: AccountRecord, day: string) =>
  Effect.gen(function* () {
    const store = yield* AccountStore;
    const lines = yield* store.countedLines(owner, account.id, day);

    const { credits, uncoveredMinor } = creditsLeft(
      account.openingBalanceMinor,
      lines,
      account.creditOrder,
    );

    const open = credits
      .filter((credit) => credit.leftMinor > 0)
      .map((credit): AccountCredit => ({
        lineId: credit.lineId,
        creditedOn: credit.creditedOn,
        label: credit.label,
        amount: money(credit.amountMinor, account.currency),
        left: money(credit.leftMinor, account.currency),
        expiresOn: credit.expiresOn,
      }));

    const detail: AccountCredits = {
      order: account.creditOrder,
      open,
      expiring: expiringOf(credits).map(({ day: expiresOn, minor }) => ({
        day: expiresOn,
        amount: money(minor, account.currency),
      })),
      uncovered: money(uncoveredMinor, account.currency),
    };

    return detail;
  });

const readFacts = (owner: string) =>
  Effect.gen(function* () {
    const store = yield* AccountStore;
    const day = yield* today;

    return { day, facts: yield* store.facts(owner, day) };
  });

/**
 * The user's accounts in their groups, with their balances today and each group's totals; the open
 * ones grouped by bank too (#209).
 */
export const listAccounts = (owner: string) =>
  Effect.map(readFacts(owner), ({ day, facts }): AccountList => {
    const summaries = facts.map((each) => summaryOf(each, day));
    const { groups, closed } = groupAccounts(summaries);

    return { day, groups, byInstitution: groupByInstitution(summaries), closed };
  });

function entryOf(
  account: AccountRecord,
  noted: ReadonlyArray<DayBalance>,
  entry: { readonly day: string; readonly minor: number; readonly countedMinor: number },
): StatementCheckEntry & { readonly agrees: boolean } {
  const check = balanceCheck(entry, () => balanceAt(account, entry.countedMinor, noted, entry.day));

  return {
    day: check.day,
    statement: money(check.statementMinor, account.currency),
    app: money(check.appMinor, account.currency),
    difference: money(check.differenceMinor, account.currency),
    agrees: check.agrees,
  };
}

function checkOf(facts: AccountFacts): StatementCheck | null {
  const { account, noted } = facts;

  // A statement balance of zero the account contradicts on its day looks empty (#130): the check
  // reads past it, whether an import before that rule kept it or not.
  const statements = facts.statements.filter(
    (entry) => !looksEmpty(entry.minor, balanceAt(account, entry.countedMinor, noted, entry.day)),
  );

  const latest = statements.at(-1);

  if (latest === undefined) {
    return null;
  }

  const earlierMismatches = statements
    .slice(0, -1)
    .map((entry) => entryOf(account, noted, entry))
    .filter((entry) => !entry.agrees)
    .map(({ day, statement, app, difference }) => ({ day, statement, app, difference }));

  return { ...entryOf(account, noted, latest), earlierMismatches };
}

function chartRange(day: string, view: AccountView) {
  const to = view.to ?? day;
  const from = view.from ?? addDays(to, 1 - DEFAULT_CHART_DAYS);
  const days = daysFrom(from, to);

  if (days < 1 || days > MAX_CHART_DAYS) {
    return Result.fail(new DayRangeRefused({ from, to, maxDays: MAX_CHART_DAYS }));
  }

  return Result.succeed({ from, to });
}

/**
 * An account's page: its settings, its balance today, its counted lines newest first with the
 * balance after each, its balance at the end of each day of a range, and the check against its
 * latest statement balance. Fails with `AccountNotFound` or `DayRangeRefused`.
 */
export const showAccount = (owner: string, accountId: string, view: AccountView = {}) =>
  Effect.gen(function* () {
    const store = yield* AccountStore;
    const { day, facts } = yield* readFacts(owner);
    const found = facts.find((each) => each.account.id === accountId);

    if (found === undefined) {
      return yield* new AccountNotFound({ accountId });
    }

    const range = yield* Effect.fromResult(chartRange(day, view));
    const limit = Math.min(Math.max(Math.trunc(view.limit ?? DEFAULT_LINES), 1), MAX_LINES);
    const page = yield* store.lines(owner, accountId, { before: view.before, limit, day });
    const moves = yield* store.moves(owner, accountId, range);
    const monthFrom = `${day.slice(0, 7)}-01`;
    const monthInOut = yield* store.inOut(owner, accountId, { from: monthFrom, to: day });
    const { account } = found;
    const byLines = account.mode === "lines";
    const after = balancesAfter(page.lines, account.openingBalanceMinor + page.olderMinor);
    const settlesInto = facts.find((each) => each.account.id === account.settlesIntoAccountId);
    const last = page.lines.at(-1);

    const credits =
      account.kind === "benefit" && byLines ? yield* creditsOf(owner, account, day) : null;

    // A day after today too: a balance noted ahead must still be corrected or removed (#274).
    const noted = byLines ? [] : yield* store.notedBalances(owner, accountId);
    // Every counted line, oldest first: what the months, a card's debits and a closing count.
    const counted = yield* store.countedLines(owner, accountId, day);

    const balanceMinor = balanceAt(account, found.countedMinor, found.noted, day, found.schedule);

    const closedOn = account.closedOn;

    // What was on it when it closed: its lines up to that day, or the balance noted by then.
    const closingMinor =
      closedOn === null
        ? 0
        : byLines
          ? account.openingBalanceMinor +
            counted
              .filter((each) => each.bookedOn <= closedOn)
              .reduce((sum, each) => sum + each.amountMinor, 0)
          : balanceAt(account, 0, found.noted, closedOn, found.schedule);

    const detail: AccountDetail = {
      account: {
        ...summaryOf(found, day),
        envelope: account.envelope,
        openingBalance: money(account.openingBalanceMinor, account.currency),
        creditOrder: account.creditOrder,
        openedOn: account.openedOn,
        settlesInto:
          settlesInto === undefined
            ? null
            : { id: settlesInto.account.id, name: settlesInto.account.name },
        balanceCategory: found.balanceCategory,
        topUpDays: account.topUpDays,
        topUpCap:
          account.topUpCapMinor === null ? null : money(account.topUpCapMinor, account.currency),
        borrowed:
          account.borrowedMinor === null ? null : money(account.borrowedMinor, account.currency),
        envelopeOwn: { capMinor: account.contributionCapMinor, keyDate: account.envelopeKeyDate },
        issuerAliases: account.issuerAliases,
        iban: account.iban,
        number: account.number,
      },
      day,
      balance: money(balanceMinor, account.currency),
      monthIn: money(monthInOut.inMinor, account.currency),
      monthOut: money(monthInOut.outMinor, account.currency),
      lines: page.lines.map((line, index) => ({
        id: line.id,
        bookedOn: line.bookedOn,
        valueOn: line.valueOn,
        label: line.label,
        memo: line.memo,
        counterpartyName: line.counterpartyName,
        amount: money(line.amountMinor, account.currency),
        balanceAfter: byLines ? money(after[index] ?? 0, account.currency) : null,
        expiresOn: line.expiresOn,
        fromBalance: line.source === "balance",
        subjects: line.subjects,
        planned: line.planned ?? null,
        trade: line.trade ?? null,
        cashMove: line.cashMove ?? null,
      })),
      olderBefore: page.more && last !== undefined ? last.id : null,
      daily: {
        ...range,
        balances: dailyBalances(
          account,
          range,
          account.openingBalanceMinor + moves.beforeMinor,
          moves.moves,
          found.noted,
          found.schedule,
        ),
      },
      check: checkOf(found),
      credits,
      noted,
      months: monthsOf(counted, account.currency),
      card:
        account.kind === "card"
          ? cardDebitsOf(
              yield* store.sidedLines(owner, accountId, day),
              account,
              balanceMinor,
              monthFrom,
            )
          : null,
      closing: closedOn === null ? null : closingOf(counted, closingMinor, account.currency),
    };

    return detail;
  });

const sameText = (a: string, b: string) =>
  a.trim().localeCompare(b.trim(), undefined, { sensitivity: "accent" }) === 0;

/**
 * The account a person names, open or closed: by its name, and its institution when two share
 * the name (docs/data-model.md, "Open choices": names are not unique), both ignoring case. Fails
 * with `AccountNameUnknown` (with every account's name) or `AccountNameAmbiguous` (with the
 * accounts of that name).
 */
export const accountNamed = (owner: string, name: string, institution?: string) =>
  Effect.gen(function* () {
    const { facts } = yield* readFacts(owner);
    const accounts = facts.map((each) => each.account);
    const named = accounts.filter((account) => sameText(account.name, name));

    const matches =
      institution === undefined
        ? named
        : named.filter(
            (account) => account.institution !== null && sameText(account.institution, institution),
          );

    const [only, ...others] = matches;

    if (only === undefined) {
      return yield* new AccountNameUnknown({
        name,
        accounts: accounts.map((account) => ({
          name: account.name,
          institution: account.institution,
        })),
      });
    }

    if (others.length > 0) {
      return yield* new AccountNameAmbiguous({
        name,
        matches: matches.map((account) => ({
          name: account.name,
          institution: account.institution,
        })),
      });
    }

    return only;
  });

/**
 * A card's current account, checked against the user's accounts: a card needs one of their open
 * current accounts, and nothing else has one. Not itself.
 */
function settlement(
  input: AccountInput,
  accounts: ReadonlyArray<AccountRecord>,
  self: string | undefined,
): Result.Result<string | null, SettlementRefused> {
  const wanted = input.settlesIntoAccountId;

  if (input.choice !== "card") {
    return wanted === undefined
      ? Result.succeed(null)
      : Result.fail(new SettlementRefused({ reason: "only_a_card" }));
  }

  if (wanted === undefined) {
    return Result.fail(new SettlementRefused({ reason: "required" }));
  }

  const target = accounts.find((account) => account.id === wanted);

  if (
    target === undefined ||
    target.id === self ||
    target.kind !== "current" ||
    target.closedOn !== null
  ) {
    return Result.fail(new SettlementRefused({ reason: "not_open_current" }));
  }

  return Result.succeed(target.id);
}

/**
 * The category an account kept by its balance sends its movement to: one of the user's, and not an
 * archived one unless the account already has it (an archived category keeps what it has). Left
 * out, the account's current one (none for a new account); `null`, none. Never one for an
 * investment account or a loan (#411): its movement is a change in value, with no category. One an
 * account already has stays, ignored on read, until an edit clears it.
 */
function balanceCategoryOf(
  input: AccountInput,
  categories: ReadonlyArray<ChoosableCategory>,
  current: string | null,
): Result.Result<string | null, BalanceCategoryRefused> {
  const wanted = input.balanceCategoryId;

  if (wanted === undefined) {
    return Result.succeed(current);
  }

  if (wanted === null) {
    return Result.succeed(null);
  }

  if (!hasMovementCategory(input.choice)) {
    return Result.fail(new BalanceCategoryRefused({ categoryId: wanted, reason: "value_account" }));
  }

  const found = categories.find((each) => each.id === wanted);

  if (found === undefined) {
    return Result.fail(new BalanceCategoryRefused({ categoryId: wanted, reason: "unknown" }));
  }

  if (found.archived && wanted !== current) {
    return Result.fail(new BalanceCategoryRefused({ categoryId: wanted, reason: "archived" }));
  }

  return Result.succeed(wanted);
}

/** An account's envelope and its values, as a write sets them (#253). */
type EnvelopeSettings = {
  readonly envelope: AccountEnvelope | null;
  readonly envelopeName: string | null;
  readonly contributionCapMinor: number | null;
  readonly envelopeKeyDate: string | null;
};

const NO_ENVELOPE: EnvelopeSettings = {
  envelope: null,
  envelopeName: null,
  contributionCapMinor: null,
  envelopeKeyDate: null,
};

/** The kinds an envelope of the user's goes on: a savings or an investment account. */
const OWN_ENVELOPE_KINDS: ReadonlySet<AccountKind> = new Set(["savings", "investment"]);

/**
 * A value an account keeps of its own, or null for its envelope's rule: one left out keeps the
 * account's (`kept`, null when the envelope or, for a cap, the currency changes), one given that is
 * the rule's is stored as null, so that it follows the rule (a new opening day).
 */
function ownValue<T>(given: T | null | undefined, kept: T | null, rule: T | null): T | null {
  if (given === undefined) {
    return kept;
  }

  return given === rule ? null : given;
}

/**
 * The envelope an input puts the account under, and its values (docs/data-model.md, v0.6,
 * "Envelopes"): the choice's own (PEA, life insurance, Livret A), or one of the user's on a savings
 * or securities account (`other`, named). A cap or a key date stored null is the rule's, read as
 * `envelopeDefaults` gives it (`envelopeFiguresOf`): an account made before v0.6 has its rule's
 * values with nothing to fill. A value left out stays as the account has it, but the rule's when the
 * envelope changes, and a cap from another currency is dropped. `current` is the account edited;
 * null for a new one.
 */
function envelopeSettings(
  input: AccountInput,
  current: AccountRecord | null,
): Result.Result<EnvelopeSettings, EnvelopeRefused> {
  const stored = storedAs(input.choice);
  const ownAllowed = stored.envelope === null && OWN_ENVELOPE_KINDS.has(stored.kind);

  if (input.ownEnvelope !== undefined && input.ownEnvelope !== null && !ownAllowed) {
    return Result.fail(new EnvelopeRefused({ reason: "own_needs_savings_or_securities" }));
  }

  const keptName = current?.envelope === "other" && ownAllowed ? current.envelopeName : null;
  const ownName = input.ownEnvelope === undefined ? keptName : input.ownEnvelope;
  const envelope = stored.envelope ?? (ownName === null ? null : "other");

  if (envelope === null) {
    const givesValues =
      (input.contributionCapMinor ?? null) !== null || (input.envelopeKeyDate ?? null) !== null;

    return givesValues
      ? Result.fail(new EnvelopeRefused({ reason: "no_envelope" }))
      : Result.succeed(NO_ENVELOPE);
  }

  const rule = envelopeDefaults(envelope, input.currency, input.openedOn ?? null);
  const kept = current !== null && current.envelope === envelope ? current : null;

  const keptCap =
    kept !== null && kept.currency === input.currency ? kept.contributionCapMinor : null;

  return Result.succeed({
    envelope,
    envelopeName: envelope === "other" ? ownName : null,
    contributionCapMinor: ownValue(input.contributionCapMinor, keptCap, rule.capMinor),
    envelopeKeyDate: ownValue(input.envelopeKeyDate, kept?.envelopeKeyDate ?? null, rule.keyDate),
  });
}

/**
 * The bank an input names (#209), by name: one of the user's `banks` whatever its length, since the
 * migration copied each name as it was typed before banks had a limit; else one to make, refused
 * over `MAX_INSTITUTION_NAME` characters. None for a blank one, or none.
 */
function bankOf(
  input: AccountInput,
  banks: ReadonlyArray<string>,
): Result.Result<string | null, InstitutionNameRefused> {
  const name = bankNamed(input.institution);

  return name === null || name.length <= MAX_INSTITUTION_NAME || banks.includes(name)
    ? Result.succeed(name)
    : Result.fail(new InstitutionNameRefused({ reason: "too_long" }));
}

/** The settings an input sets, the choice stored as its kind and envelope. */
function settingsOf(
  input: AccountInput,
  institution: string | null,
  settlesIntoAccountId: string | null,
  creditOrder: CreditOrder,
  balanceCategoryId: string | null,
  topUp: {
    readonly days: number;
    readonly capMinor: number | null;
    readonly aliases: ReadonlyArray<string>;
  },
  envelope: EnvelopeSettings,
  borrowedMinor: number | null,
) {
  const { kind } = storedAs(input.choice);

  return {
    name: input.name,
    kind,
    ...envelope,
    // By name (#209): the store links it to the institution of that very name, made when the user
    // has none. A blank one, or none, takes the account's bank away.
    institution,
    currency: input.currency,
    mode: input.mode,
    openingBalanceMinor: input.openingBalanceMinor,
    openedOn: input.openedOn ?? null,
    settlesIntoAccountId,
    creditOrder: input.creditOrder ?? creditOrder,
    balanceCategoryId,
    topUpDays: input.topUpDays ?? topUp.days,
    topUpCapMinor: input.topUpCapMinor === undefined ? topUp.capMinor : input.topUpCapMinor,
    issuerAliases: [...(input.issuerAliases ?? topUp.aliases)],
    // A loan's alone (#396): another kind keeps none.
    borrowedMinor:
      input.choice === "loan"
        ? input.borrowedMinor === undefined
          ? borrowedMinor
          : input.borrowedMinor
        : null,
  };
}

/**
 * Creates an account; a benefit account's credits are used oldest first unless the input says
 * otherwise. Fails with `SettlementRefused` when a card does not name one of the user's
 * open current accounts, or another kind names one, with `BalanceCategoryRefused` for a
 * category that is none of the user's, or archived, with `EnvelopeRefused` for an envelope's
 * values the choice cannot take (#253), and with `InstitutionNameRefused` for a bank to make over
 * 100 characters. An envelope's values left out take its rule's.
 */
export const createAccount = (owner: string, input: AccountInput) =>
  Effect.gen(function* () {
    const store = yield* AccountStore;

    return yield* store.create(owner, (accounts, categories, banks) =>
      decideNew(input, accounts, categories, banks),
    );
  });

function decideNew(
  input: AccountInput,
  accounts: ReadonlyArray<AccountRecord>,
  categories: ReadonlyArray<ChoosableCategory>,
  banks: ReadonlyArray<string>,
): Result.Result<
  NewAccount,
  SettlementRefused | BalanceCategoryRefused | EnvelopeRefused | InstitutionNameRefused
> {
  const bank = bankOf(input, banks);

  if (Result.isFailure(bank)) {
    return Result.fail(bank.failure);
  }

  const settlesInto = settlement(input, accounts, undefined);

  if (Result.isFailure(settlesInto)) {
    return Result.fail(settlesInto.failure);
  }

  const envelope = envelopeSettings(input, null);

  if (Result.isFailure(envelope)) {
    return Result.fail(envelope.failure);
  }

  return Result.map(balanceCategoryOf(input, categories, null), (category) => ({
    ...settingsOf(
      input,
      bank.success,
      settlesInto.success,
      "oldest_first",
      category,
      { days: DEFAULT_TOP_UP_DAYS, capMinor: null, aliases: [] },
      envelope.success,
      null,
    ),
    closedOn: null,
    // Learned from its first file, or set by an edit (#458).
    iban: null,
    number: null,
  }));
}

/**
 * Changes an account's settings, all at once, as the edit form sends them; a credit order left
 * out stays as it is. Fails with
 * `AccountNotFound`, `CurrencyLocked` (a new currency once the account has a line or a balance),
 * `SettlementRefused`, `BalanceCategoryRefused`, `EnvelopeRefused`, `InstitutionNameRefused` (a bank to make over 100
 * characters; one the user has is kept, however long), or `MovementHoldsReceipts` (kept by its
 * lines, its movements would go with their receipts, #347), or `IbanTaken` (another account has
 * the IBAN given, #458). An account kept by its balance has its
 * movement lines made again in the same transaction: its opening balance, mode and category shape
 * them.
 */
export const editAccount = (owner: string, accountId: string, input: AccountInput) =>
  Effect.gen(function* () {
    const store = yield* AccountStore;

    return yield* store.update(owner, accountId, (facts) => decideEdit(input, facts));
  });

function decideEdit(
  input: AccountInput,
  facts: EditFacts,
): Result.Result<
  AccountChange,
  | CurrencyLocked
  | SettlementRefused
  | BalanceCategoryRefused
  | EnvelopeRefused
  | InstitutionNameRefused
  | MovementHoldsReceipts
  | IbanTaken
> {
  const { account, accounts, hasEntries, categories, banks, movementReceipts } = facts;

  const iban =
    input.iban === undefined || input.iban === null ? input.iban : compactIban(input.iban);

  // An account's IBAN is unique among the user's: refused here, never by the database.
  const holder = accounts.find(
    (each) => each.id !== account.id && each.iban !== null && each.iban === iban,
  );

  if (holder !== undefined) {
    return Result.fail(new IbanTaken({ name: holder.name, institution: holder.institution }));
  }

  if (hasEntries && input.currency !== account.currency) {
    return Result.fail(new CurrencyLocked({ accountId: account.id }));
  }

  // Kept by its lines, the account loses its movements, and their receipts with them.
  if (input.mode === "lines" && movementReceipts.length > 0) {
    return Result.fail(
      new MovementHoldsReceipts({ accountId: account.id, receipts: movementReceipts }),
    );
  }

  const settlesInto = settlement(input, accounts, account.id);

  if (Result.isFailure(settlesInto)) {
    return Result.fail(settlesInto.failure);
  }

  const envelope = envelopeSettings(input, account);

  if (Result.isFailure(envelope)) {
    return Result.fail(envelope.failure);
  }

  const bank = bankOf(input, banks);

  if (Result.isFailure(bank)) {
    return Result.fail(bank.failure);
  }

  const category = balanceCategoryOf(input, categories, account.balanceCategoryId);

  return Result.map(category, (chosen) => ({
    ...settingsOf(
      input,
      bank.success,
      settlesInto.success,
      account.creditOrder,
      chosen,
      {
        days: account.topUpDays,
        capMinor: account.topUpCapMinor,
        aliases: account.issuerAliases,
      },
      envelope.success,
      account.borrowedMinor,
    ),
    iban: iban === undefined ? account.iban : iban,
    number: input.number === undefined ? account.number : input.number,
  }));
}

/**
 * Forgets the IBAN or the number an account is recognised by (#458), as one learned by mistake:
 * the next file naming it waits for its account again. Fails with `AccountNotFound`.
 */
export const forgetIdentifier = (owner: string, accountId: string, which: "iban" | "number") =>
  Effect.gen(function* () {
    const store = yield* AccountStore;

    return yield* store.update(owner, accountId, () =>
      Result.succeed(which === "iban" ? { iban: null } : { number: null }),
    );
  });

/**
 * Closes an account on a day: it keeps its lines and leaves the totals. Fails with
 * `AccountNotFound` or `AccountAlreadyClosed`.
 */
export const closeAccount = (owner: string, accountId: string, closedOn: string) =>
  Effect.gen(function* () {
    const store = yield* AccountStore;

    return yield* store.update(owner, accountId, ({ account }) =>
      account.closedOn === null
        ? Result.succeed({ closedOn })
        : Result.fail(new AccountAlreadyClosed({ accountId, closedOn: account.closedOn })),
    );
  });

/**
 * What keeps an account from being deleted (#287), in the order the refusal says them: its lines of
 * any source and state, its balances, its imports done or under way, an opening balance other than
 * zero (money the totals count, and a benefit account's first credit), the cards debited from it
 * (left with none, which a card may not be), the subjects that name it. Credits, transfers and
 * expenses are lines. None: it holds nothing. The rules that name it keep nothing: its deletion
 * changes them (`afterAccountGone`).
 */
export function holdingsOf(
  account: AccountRecord,
  contents: AccountContents,
): ReadonlyArray<AccountHolding> {
  const holdings: Array<AccountHolding> = [];
  const { lines } = contents;
  const count = lines.import + lines.manual + lines.balance + lines.counterpart;

  if (count > 0) {
    holdings.push({
      kind: "lines",
      count,
      imported: lines.import,
      transferSides: lines.counterpart,
      balanceMovements: lines.balance,
      entered: lines.manual,
    });
  }

  if (contents.balances > 0) {
    holdings.push({ kind: "balances", count: contents.balances });
  }

  if (contents.imports > 0) {
    holdings.push({ kind: "imports", count: contents.imports });
  }

  if (account.openingBalanceMinor !== 0) {
    holdings.push({
      kind: "opening_balance",
      minor: account.openingBalanceMinor,
      currency: account.currency,
    });
  }

  if (contents.cards.length > 0) {
    holdings.push({ kind: "cards", names: contents.cards });
  }

  if (contents.subjects.length > 0) {
    holdings.push({ kind: "subjects", names: contents.subjects });
  }

  return holdings;
}

/** An account as its deletion is asked for: what it holds, and what it does to the rules. */
export type AccountDeletion = {
  readonly account: AccountRecord;
  /** None: it may be deleted. */
  readonly holdings: ReadonlyArray<AccountHolding>;
  /** The rules turned on that name it, each with what the deletion does to it. */
  readonly rules: DeletionFacts["rules"];
};

const deletionOf = (facts: DeletionFacts): AccountDeletion => ({
  account: facts.account,
  holdings: holdingsOf(facts.account, facts.contents),
  rules: facts.rules,
});

/**
 * What an account holds and the rules that name it, as its page asks before deleting it (#287).
 * Fails with `AccountNotFound`.
 */
export const accountDeletion = (owner: string, accountId: string) =>
  Effect.gen(function* () {
    const store = yield* AccountStore;

    return deletionOf(yield* store.deletion(owner, accountId));
  });

/**
 * Deletes an account that holds nothing (`holdingsOf`), in one transaction, and changes the rules
 * that name it, which the result gives with what was done. Closing keeps an account's history;
 * deleting is for one made by mistake (docs/data-model.md, "Nothing is soft-deleted"). Fails with
 * `AccountNotFound` or `AccountNotEmpty`, which says what it holds.
 */
export const deleteAccount = (owner: string, accountId: string) =>
  Effect.gen(function* () {
    const store = yield* AccountStore;

    const facts = yield* store.remove(owner, accountId, (read) => {
      const [first, ...others] = holdingsOf(read.account, read.contents);

      return first === undefined
        ? Result.succeed(undefined)
        : Result.fail(new AccountNotEmpty({ accountId, holdings: [first, ...others] }));
    });

    return deletionOf(facts);
  });

/** Reopens a closed account. Fails with `AccountNotFound` or `AccountNotClosed`. */
export const reopenAccount = (owner: string, accountId: string) =>
  Effect.gen(function* () {
    const store = yield* AccountStore;

    return yield* store.update(owner, accountId, ({ account }) =>
      account.closedOn === null
        ? Result.fail(new AccountNotClosed({ accountId }))
        : Result.succeed({ closedOn: null }),
    );
  });

/**
 * Notes the balance at the end of a day on an account kept by its balance: it makes the month's
 * movement, one line, an expense or an income in the account's category (#31), and the movement of
 * the next noted balance changes with it. On an investment account kept by its lines, what is noted
 * is the value of its cash alone (#253: a life insurance's euro fund), whose line is the gap since
 * the value before, its interest. One a day: a balance, or a value of the cash, already noted that
 * day is corrected (#274), and the result gives the one it replaced. Fails with `AccountNotFound`
 * or `AccountKeptByLines` (any other account kept by its lines).
 */
export const noteBalance = (owner: string, accountId: string, day: string, balanceMinor: number) =>
  Effect.gen(function* () {
    const store = yield* AccountStore;

    return yield* store.noteBalance(owner, accountId, (account) =>
      account.mode === "balance" || account.kind === "investment"
        ? Result.succeed({ day, minor: balanceMinor })
        : Result.fail(new AccountKeptByLines({ accountId })),
    );
  });

/**
 * Removes the balance noted on a day on an account kept by its balance (#274), or the value of the
 * cash noted on an investment account kept by its lines (#253), with its movement; the movement of
 * the next one then counts from the one before, or from the opening balance. Gives the balance
 * removed. Fails with `AccountNotFound`, `AccountKeptByLines` (any other account kept by its lines),
 * `BalanceNotNoted`, or `MovementHoldsReceipts` while its movement holds a receipt, which would go
 * with it (#347).
 */
export const removeBalance = (owner: string, accountId: string, day: string) =>
  Effect.gen(function* () {
    const store = yield* AccountStore;

    return yield* store.removeBalance(owner, accountId, (account) =>
      account.mode === "balance" || account.kind === "investment"
        ? Result.succeed(day)
        : Result.fail(new AccountKeptByLines({ accountId })),
    );
  });

/**
 * The day of the balance noted on an account before `day`, null for none: where the movement of
 * the balance noted on `day` counts from (#270), its opening balance otherwise.
 */
export const notedBefore = (owner: string, accountId: string, day: string) =>
  Effect.gen(function* () {
    const store = yield* AccountStore;
    const facts = yield* store.facts(owner, day);
    const noted = facts.find((each) => each.account.id === accountId)?.noted ?? [];

    return noted.findLast((each) => each.day < day)?.day ?? null;
  });

/**
 * Sets the day a credit of a benefit account expires, or takes it away with `null`. Fails with
 * `LineNotFound` (no line of the user's), `NotACredit` (not a counted positive line of a benefit
 * account) or `ExpiryBeforeCredit` (a day before the one credited). It moves no money: what
 * expires leaves the balance when a line says so (docs/data-model.md, "Accounts").
 */
export const setCreditExpiry = (owner: string, lineId: string, expiresOn: string | null) =>
  Effect.gen(function* () {
    const store = yield* AccountStore;

    return yield* store.setLineExpiry(
      owner,
      lineId,
      (line): Result.Result<string | null, NotACredit | ExpiryBeforeCredit> => {
        if (line.account.kind !== "benefit" || line.state !== "counted" || line.amountMinor <= 0) {
          return Result.fail(new NotACredit({ lineId }));
        }

        if (expiresOn !== null && expiresOn < line.bookedOn) {
          return Result.fail(
            new ExpiryBeforeCredit({ lineId, creditedOn: line.bookedOn, expiresOn }),
          );
        }

        return Result.succeed(expiresOn);
      },
    );
  });
