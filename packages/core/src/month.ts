import { UserData } from "@gousset/db/user-data";
import type { QueryFailed } from "@gousset/db/user-data";
import { Context, Effect, Layer } from "effect";

import type { AccountKind, AccountMode, CreditOrder } from "./account-values";
import { statementsUntil } from "./accounts";
import { averageWindow, benchmarksOf, lastDayOf, monthsCounted } from "./benchmarks";
import type { CategoryInMonth } from "./benchmarks";
import type { CategoryRecord, EntryKind, LineCategory, MonthlySpending } from "./category-store";
import type { CountedLine } from "./credits";
import type { LineAccount } from "./lines";
import type { Look } from "./look";
import { merchantKey } from "./merchants/labels";
import type { NamedMerchant } from "./merchants/line-merchant";
import { monthRowsIn } from "./month-rows";
import { reviewQueue } from "./review-queue";
import { subtreeOf, treeOrder } from "./subjects/counting";
import type { SubjectName } from "./subjects/counting";
import { leftToUserOf } from "./subjects/payback-share";
import type { PaidBackSubject } from "./subjects/payback-share";
import { calendarDays, subscriptionId, subscriptionsOfMonth } from "./subscriptions/detection";
import type { CalendarItem, Subscription } from "./subscriptions/detection";
import { recurringOf } from "./subscriptions/instalments";
import type { InstalmentCharge } from "./subscriptions/instalments";
import {
  chargeRange,
  checkedToday,
  expiringCreditsOf,
  followsCredits,
} from "./subscriptions/subscriptions";
import { addMonths } from "./values";

// The month read (#32; docs/data-model.md, "v0.4: Monthly review", "The month read"): what came in,
// what was spent, set aside and left, where the money went, what moved, what waits for the user and
// what is flagged, for the review and the MCP door alike. One transaction of the user's reads the
// raw rows (`MonthFacts`); everything else is computed here, on read: nothing is stored.

/** An amount in minor units (cents) of its currency: never a float. */
export type Money = { minor: number; currency: string };

type Range = { readonly from: string; readonly to: string };

/** An account as the month reads it. */
export type MonthAccount = {
  readonly id: string;
  readonly name: string;
  readonly institution: string | null;
  readonly kind: AccountKind;
  readonly currency: string;
  readonly mode: AccountMode;
  readonly openingBalanceMinor: number;
  readonly openedOn: string | null;
  readonly closedOn: string | null;
  readonly creditOrder: CreditOrder;
};

/** One part of an entry (a payment or a refund), with its entry and its line. */
export type MonthPart = {
  readonly entryId: string;
  readonly kind: EntryKind;
  readonly happenedOn: string;
  readonly categoryId: string;
  /** The entry's own merchant (a rule's, or the user's behind an intermediary); null for none. */
  readonly entryMerchantId: string | null;
  readonly role: "payment" | "refund";
  /** Positive, the way its role says. */
  readonly amountMinor: number;
  readonly lineId: string;
  readonly label: string;
  readonly counterpartyName: string | null;
  readonly accountId: string;
};

/** A transfer, both sides: the side out is negative, the side in positive. */
export type MonthTransfer = {
  readonly outAccountId: string;
  readonly outBookedOn: string;
  readonly outMinor: number;
  readonly inAccountId: string;
  readonly inBookedOn: string;
  readonly inMinor: number;
};

export type MonthMerchant = {
  readonly id: string;
  readonly name: string;
  readonly intermediary: boolean;
  /** How it is shown (#204). */
  readonly look: Look;
};

/** A subject (#37), as the month's "by subject" reads it. */
export type MonthSubject = {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly archived: boolean;
};

/** A counted line of a benefit account. */
export type BenefitLine = CountedLine & { readonly accountId: string };

/**
 * The movement a noted balance made on an investment account kept by its balance (#270), a change
 * in value, or on a loan (#285), the debt changing: beyond the transfers in and out, never income
 * nor expense.
 */
export type MonthValueLine = {
  readonly lineId: string;
  readonly accountId: string;
  /** The noted balance's day, which its line is booked on. */
  readonly day: string;
  /** Signed: positive when the value rose, or the debt went down. */
  readonly amountMinor: number;
  /** The day of the balance noted before it; null for the first, made from the opening balance. */
  readonly since: string | null;
};

/** How far an account's statements go: its done imports' last day, its latest statement balance. */
export type StatementReach = {
  readonly accountId: string;
  readonly importedTo: string | null;
  readonly statementTo: string | null;
  /**
   * Kept by hand: no import ever done, no statement balance, and lines entered by hand (a benefit
   * account without a file, #235). It expects no statement.
   */
  readonly keptByHand: boolean;
  /**
   * A loan kept by its schedule, no import ever done and no statement balance (#508): its
   * instalments are read from it, it expects no statement.
   */
  readonly keptBySchedule: boolean;
};

/** What one read of the month asks for, every range decided by the logic. */
export type MonthScope = {
  /** The entries that happened in it: the six months an average reads, and the month. */
  readonly entries: Range;
  /** The transfers with a side booked in it: the month. */
  readonly transfers: Range;
  /** The incomes that happened in it that may be refunds (#208): the month. */
  readonly maybeRefunds: Range;
  /** The counted lines of benefit accounts booked up to this day, oldest first. */
  readonly benefitTo: string;
  /** The statement balances given for this day or before: today. */
  readonly statementsTo: string;
  /** The charges subscriptions are detected from (#34), or none. */
  readonly charges: Range | null;
};

/** The raw rows of a month, read in one transaction of the user's. */
export type MonthRows = {
  readonly accounts: ReadonlyArray<MonthAccount>;
  readonly categories: ReadonlyArray<CategoryRecord>;
  readonly parts: ReadonlyArray<MonthPart>;
  readonly transfers: ReadonlyArray<MonthTransfer>;
  readonly merchants: ReadonlyArray<MonthMerchant>;
  /** Each cleaned label that names a merchant. */
  readonly aliases: ReadonlyArray<{ readonly alias: string; readonly merchantId: string }>;
  /** The day the user's first entry happened, expense or income; null with none. */
  readonly firstDay: string | null;
  readonly benefitLines: ReadonlyArray<BenefitLine>;
  readonly reach: ReadonlyArray<StatementReach>;
  /** Every subject of the user's (#37). */
  readonly subjects: ReadonlyArray<MonthSubject>;
  /** The subjects of the entries read (`entries`), one row per entry and subject. */
  readonly entrySubjects: ReadonlyArray<{ readonly entryId: string; readonly subjectId: string }>;
  /** Empty when the scope asked for none. */
  readonly charges: ReadonlyArray<InstalmentCharge>;
  /**
   * The lines of the scope's incomes that may be refunds the user has not answered (#208,
   * `maybeRefundsAmong`): no income until answered.
   */
  readonly maybeRefunds: ReadonlyArray<string>;
  /**
   * The subjects with the option "paid back" (#217), what each cost and got back, all time: the
   * expenses count at the share left (`./subjects/payback-share`). None when left out.
   */
  readonly paidBack?: ReadonlyArray<PaidBackSubject>;
  /** The payback lines booked in the month (`transfers`'s range). None when left out. */
  readonly paybacks?: ReadonlyArray<MonthPayback>;
  /**
   * The movements noted balances made on investment accounts and loans, booked in `entries`'s range
   * (#270, #285): changes in value or in debt, which no figure counts as income or expense. None
   * when left out.
   */
  readonly valueLines?: ReadonlyArray<MonthValueLine>;
  /**
   * The capital the lines paying a loan's instalments repaid (#286), booked in `transfers`'s range:
   * set aside, never spent. None when left out.
   */
  readonly loanCapital?: ReadonlyArray<MonthLoanCapital>;
};

/** What a line paying a loan's instalment repaid of its capital (#286): no expense, set aside. */
export type MonthLoanCapital = {
  readonly lineId: string;
  /** The account that paid it. */
  readonly accountId: string;
  /** The loan. */
  readonly loanAccountId: string;
  readonly bookedOn: string;
  /** Positive, in the currency of the account that paid it. */
  readonly capitalMinor: number;
};

/** A line that pays back a subject (#217), as the month's movements list it. */
export type MonthPayback = {
  readonly lineId: string;
  readonly bookedOn: string;
  readonly amountMinor: number;
  readonly accountId: string;
  readonly subjectId: string;
  /** The subject's name. */
  readonly subject: string;
  /** Who pays it back. */
  readonly from: string;
};

/** Where a month's rows are read. The live layer (`monthFactsLayer`) goes through `UserData`. */
export class MonthFacts extends Context.Service<
  MonthFacts,
  {
    readonly read: (owner: string, scope: MonthScope) => Effect.Effect<MonthRows, QueryFailed>;
  }
>()("@gousset/core/MonthFacts") {}

/** `MonthFacts` on the database: one transaction of the user's per read. */
export const monthFactsLayer = Layer.effect(
  MonthFacts,
  Effect.gen(function* () {
    const userData = yield* UserData;

    return {
      read: (owner, scope) =>
        userData.transaction(owner, (transaction) => monthRowsIn(transaction, scope)),
    };
  }),
);

/** The months a figure is held against: the average's and the one before. */
type Against = {
  /** `YYYY-MM`. */
  readonly previousMonth: string;
  /** None before the user's first entry. */
  readonly previousCounted: boolean;
  readonly averageFrom: string;
  readonly averageTo: string;
  /** How many months the average counts (#33): 0, and no average, with none. */
  readonly monthsAveraged: number;
  /**
   * The current month's days gone by, today's included, out of its days (#492): the average and the
   * month before then count their first `day` days alone, never a whole month against a week. Null
   * for a month over, held against whole months.
   */
  readonly partial: { readonly day: number; readonly days: number } | null;
};

/**
 * What an investment account kept by its balance changed in value in the month (#270), or a loan
 * in debt (#285): its noted balances' movements, beyond the transfers in and out. Not income, not
 * spending.
 */
export type ValueChange = {
  readonly accountId: string;
  /** The name, the institution too when two share a name. */
  readonly account: string;
  /**
   * The day it counts from: the balance noted before the month's first, else the account's opening
   * day; null when the account has no opening day.
   */
  readonly since: string | null;
  /** The day of the month's last noted balance. */
  readonly notedOn: string;
  /** In the account's currency, signed: positive when the value rose, or the debt went down. */
  readonly amount: Money;
};

/** The summary of a month: what came in, what went, what was put aside, what is left. */
export type MonthSummary = Against & {
  readonly month: string;
  /** The user's currency: the one every figure is in; the others are given apart. */
  readonly currency: string;
  /**
   * The income entries that happened in the month, each at its net; a line that may be a refund,
   * not answered yet, is not among them (#208), nor a credit on a benefit account (#508).
   */
  readonly received: Money;
  /** The lines coming back that may be refunds, waiting for the user's answer: apart (#208). */
  readonly maybeRefunds: { readonly count: number; readonly amount: Money };
  /** Where it came from: the incomes' categories, the largest first. */
  readonly receivedFrom: ReadonlyArray<{
    readonly categoryId: string;
    /** "Parent > Child" for a child. */
    readonly name: string;
    readonly amount: Money;
  }>;
  /**
   * The expense entries, each at its net cost (a works council's funding does not lower it), but
   * those a benefit account paid (#508): they are said apart, in `paidWith`.
   */
  readonly spent: Money;
  /**
   * The monthly mean of the months averaged (their first `partial.day` days), as spent counts
   * them, without what benefit accounts paid; null when none counts.
   */
  readonly averageSpent: Money | null;
  /**
   * The month before's (its first `partial.day` days), as spent counts it; null before the user's
   * first entry.
   */
  readonly previousSpent: Money | null;
  /**
   * What moved, net, onto savings and investment accounts from accounts of any other kind, and the
   * capital repaid on loans (#286).
   */
  readonly setAside: Money;
  /** Of set aside, the capital the instalments of loans with a schedule repaid (#286). */
  readonly capitalRepaid: Money;
  /** Received less spent less set aside; negative when the month cost more than it brought. */
  readonly left: Money;
  /**
   * The month's credits on benefit accounts (an employer's to a meal card), by account (#508):
   * restricted money, in neither received nor left, each in its account's currency, never summed.
   * The accounts' balances say what is restricted.
   */
  readonly restrictedIn: ReadonlyArray<OnBenefitAccount>;
  /**
   * What benefit accounts paid in the month (a restaurant with a meal card), by account (#508): in
   * neither spent nor left, each in its account's currency, never summed. Its categories still
   * show it.
   */
  readonly paidWith: ReadonlyArray<OnBenefitAccount>;
  /**
   * The investment accounts kept by their balance whose value changed in the month, by name (#270):
   * apart, in no figure above.
   */
  readonly valueChanges: ReadonlyArray<ValueChange>;
  /**
   * The loans kept by their balance whose debt changed in the month, by name (#285): positive when
   * it went down; apart, in no figure above.
   */
  readonly debtChanges: ReadonlyArray<ValueChange>;
  /** The same figures in every other currency the month holds, never converted. */
  readonly elsewhere: ReadonlyArray<{
    readonly currency: string;
    readonly received: Money;
    readonly maybeRefunds: Money;
    readonly spent: Money;
    readonly setAside: Money;
    readonly left: Money;
  }>;
};

/** A sum on one benefit account (#508). */
export type OnBenefitAccount = {
  readonly accountId: string;
  /** The name, the institution too when two share a name. */
  readonly account: string;
  readonly amount: Money;
};

/** A row of "where the money goes", against the average and the month before. */
type SpendingFigures = {
  /** In the user's currency. */
  readonly spent: Money;
  /** In other currencies, never converted nor compared. */
  readonly elsewhere: ReadonlyArray<Money>;
  /** The month before's (its first `partial.day` days); null before the user's first entry. */
  readonly previous: Money | null;
  /** The monthly mean of the months averaged (their first `partial.day` days); null when none counts. */
  readonly average: Money | null;
};

/** An expense category in the month, a top-level one with its children's spending. */
export type CategorySpending = Omit<CategoryInMonth, "children" | "spent" | "elsewhere"> &
  SpendingFigures & {
    /** Its children, the largest first; empty for a child. */
    readonly children: ReadonlyArray<CategorySpending>;
  };

/** Who was paid in the month. */
export type MerchantSpending = SpendingFigures & {
  /** Null for the row of the expenses that name several merchants or none. */
  readonly id: string | null;
  readonly name: string | null;
  /** A payment intermediary (#30), kept as what is known of who was paid. */
  readonly intermediary: boolean;
  /** How the merchant is shown (#204); null for the row of none. */
  readonly look: Look | null;
};

/**
 * A subject in the month (#37): its expenses and its descendants', each once, against the average
 * and the month before. A subject has no benchmark.
 */
export type SubjectSpending = SpendingFigures & {
  readonly id: string;
  readonly name: string;
  /** Null for a top-level subject. */
  readonly parentId: string | null;
  /** 0 at the top. */
  readonly depth: number;
  readonly archived: boolean;
};

type SpendingHeader = Against & { readonly month: string; readonly currency: string };

/** Where the money went in a month, by category: the top-level ones, the largest first. */
export type CategorySpendingRead = SpendingHeader & {
  readonly by: "category";
  readonly rows: ReadonlyArray<CategorySpending>;
};

/** Where the money went in a month, by merchant: the largest first, the row of none last. */
export type MerchantSpendingRead = SpendingHeader & {
  readonly by: "merchant";
  readonly rows: ReadonlyArray<MerchantSpending>;
};

/**
 * Where the money went in a month, by subject (#37): each subject that has an expense in the month,
 * in tree order (each parent before its children, siblings by name). An expense counts whole in
 * each of its subjects and once in a parent, so the rows never add up.
 */
export type SubjectSpendingRead = SpendingHeader & {
  readonly by: "subject";
  readonly rows: ReadonlyArray<SubjectSpending>;
};

export type MonthSpending = CategorySpendingRead | MerchantSpendingRead;

/** What a row of "where the money goes" groups by, as `monthSpending` reads it. */
export type SpendingBy = MonthSpending["by"];

/** What a row read day by day groups by: a subject's too (#37). */
export type DaysBy = SpendingBy | SubjectSpendingRead["by"];

/** One day of a row's spending, a running total in minor units of the user's currency. */
export type SpendingDay = {
  readonly date: string;
  /** Null after today. */
  readonly current: number | null;
  /** The month before's on the same day; null before the user's first entry or past its end. */
  readonly previous: number | null;
};

/** A row's spending, day by day, against the month before's. */
export type SpendingDays = {
  readonly month: string;
  readonly currency: string;
  readonly by: DaysBy;
  readonly id: string | null;
  /** The row's name; null for the merchants' row of none, or an id that names nothing. */
  readonly name: string | null;
  readonly days: ReadonlyArray<SpendingDay>;
};

/**
 * Money that came in from outside, or moved from one account of the user's to another; or a line
 * coming back that may be a refund, not answered yet (`maybe-refund`, #208): shown apart, it is no
 * income until answered; or a credit on a benefit account (`restricted`, #508): restricted money, no
 * income; or a balance noted on an investment account (`value`, #270): a change in
 * value, no income; or on a loan (`debt`, #285): the debt changing, no income.
 */
export type Movement = {
  readonly kind:
    | "income"
    | "restricted"
    | "maybe-refund"
    | "transfer"
    | "payback"
    | "value"
    | "debt";
  /**
   * An income's day, the day the side in was booked, a payback line's (#217), or the day a balance
   * was noted (#270, #285).
   */
  readonly day: string;
  /**
   * Who paid (an income, a payback: who pays the subject back), the account the money left, or the
   * account whose value or debt changed.
   */
  readonly from: string;
  /** The account it arrived on: the name, the institution too when two share a name. */
  readonly to: string;
  /**
   * An income's category ("Parent > Child"), a payback's subject; null for a transfer and a maybe
   * refund.
   */
  readonly note: string | null;
  /**
   * The line it came on: an income's first payment, a maybe refund's or a payback's own; null for a
   * transfer.
   */
  readonly lineId: string | null;
  readonly amount: Money;
  /** A payback's: the subject it pays back, never income. */
  readonly subject?: SubjectName;
  /** A value's or a debt's: the day it counts from, as `ValueChange`'s `since`. */
  readonly since?: string | null;
};

export type MonthMovements = {
  readonly month: string;
  /** Oldest first. */
  readonly movements: ReadonlyArray<Movement>;
};

/** A line to review, as the review lists the first few. */
export type LineToReview = {
  readonly id: string;
  readonly day: string;
  readonly label: string;
  /** Who it paid, for the review to read the line by its name (#413); null for none known. */
  readonly merchant: NamedMerchant | null;
  readonly category: LineCategory | null;
  readonly account: LineAccount;
  readonly amount: Money;
  /** Maybe a refund (#208): no income until the user answers. */
  readonly maybeRefund: boolean;
  /** How many other refunds of one purchase are listed once with it (#207); none: left out. */
  readonly refundsWith?: number;
};

/** The lines to review (#35's queue), booked in the month. */
export type MonthLinesToReview = {
  readonly month: string;
  readonly from: string;
  readonly to: string;
  readonly count: number;
  /** The first few, newest first, as the search gives them. */
  readonly lines: ReadonlyArray<LineToReview>;
};

/** An account whose statements stop before the day they should reach. */
export type PartialImport = {
  readonly accountId: string;
  readonly account: string;
  /** How far its statements go; null when none was imported. */
  readonly reached: string | null;
};

/** How far the month's statements were imported. */
export type ImportState = {
  readonly month: string;
  /** The day they should reach: the month's last, or today in the month under way. */
  readonly expected: string;
  /**
   * The accounts kept by their lines that existed in the month and expect a statement: not those
   * kept by hand, nor a loan kept by its schedule (#508). One closed in the month is due up to its
   * closing day.
   */
  readonly accounts: number;
  /** Those whose statements reach `expected`. */
  readonly imported: number;
  readonly partial: ReadonlyArray<PartialImport>;
};

/** Something the review points out, in this order of kinds. */
export type MonthFlag =
  | {
      readonly kind: "drift";
      readonly categoryId: string;
      /** "Parent > Child" for a child. */
      readonly name: string;
      readonly spent: Money;
      readonly benchmark: Money;
    }
  | {
      readonly kind: "price-rise";
      /** Its subscription's (`subscriptionId`): one merchant may have several. */
      readonly subscriptionId: string;
      readonly merchant: string;
      readonly merchantId: string;
      /** How the merchant is shown (#204). */
      readonly look: Look;
      readonly from: Money;
      readonly to: Money;
    }
  | {
      readonly kind: "stopped";
      /** Its subscription's (`subscriptionId`): one merchant may have several. */
      readonly subscriptionId: string;
      readonly merchant: string;
      readonly merchantId: string;
      /** How the merchant is shown (#204). */
      readonly look: Look;
      /** The day it was due and did not come. */
      readonly expectedOn: string;
      readonly lastOn: string;
      readonly last: Money;
    }
  | {
      /**
       * A planned payment's occurrence, or a loan's instalment (#281), whose window passed with no
       * line: it may still come, but Gousset does not guess when.
       */
      readonly kind: "late";
      /** The occurrence's (`MonthOccurrence.id`). */
      readonly occurrenceId: string;
      /** The planned payment's name, or the loan's. */
      readonly name: string;
      /** The account it is paid from or into; null for a loan's instalment, paid from any. */
      readonly account: string | null;
      readonly dueOn: string;
      readonly amount: Money;
    }
  | {
      /** A planned payment's occurrence paid by a line of another amount (#281). */
      readonly kind: "changed";
      readonly occurrenceId: string;
      readonly name: string;
      readonly dueOn: string;
      /** The day the line that paid it was booked. */
      readonly paidOn: string;
      readonly planned: Money;
      readonly paid: Money;
      /** Paid less planned: +12.10 for 652.10 paid of 640.00. */
      readonly difference: Money;
    }
  | {
      readonly kind: "expiring";
      readonly accountId: string;
      readonly account: string;
      readonly day: string;
      /** What is left on the credits that expire that day. */
      readonly amount: Money;
    }
  | {
      readonly kind: "not-imported";
      readonly accountId: string;
      readonly account: string;
      readonly reached: string | null;
    };

export type MonthFlags = { readonly month: string; readonly flags: ReadonlyArray<MonthFlag> };

/** Every block of the month at once, for the review's page. */
export type MonthReview = {
  readonly month: string;
  readonly currency: string;
  /** The day it was read on. */
  readonly today: string;
  readonly summary: MonthSummary;
  readonly categories: CategorySpendingRead;
  readonly merchants: MerchantSpendingRead;
  readonly subjects: SubjectSpendingRead;
  readonly movements: MonthMovements;
  readonly linesToReview: MonthLinesToReview;
  readonly importState: ImportState;
  readonly flags: MonthFlags;
  /**
   * The month's detected payments, paid, due or stopped (#34), from the detection the flags come
   * from: the rows the subscriptions' flags are about (#515).
   */
  readonly recurring: ReadonlyArray<CalendarItem>;
};

/** How many lines to review the month lists. */
export const LINES_TO_REVIEW_SHOWN = 3;

/** One entry's net in one currency (an entry's parts share one), with who it names. */
type EntryNet = {
  readonly id: string;
  readonly kind: EntryKind;
  readonly happenedOn: string;
  readonly month: string;
  readonly categoryId: string;
  /** Who was paid, or who paid: its own merchant, else its payment lines'; null for several or none. */
  readonly merchantId: string | null;
  readonly currency: string;
  /** Payments less refunds, positive the entry's way. */
  readonly minor: number;
  /** Its first payment's line, for an income's movement. */
  readonly lineId: string;
  readonly accountId: string;
  readonly label: string;
  readonly counterpartyName: string | null;
  /** An income whose one line may be a refund, not answered yet (#208): no income until then. */
  readonly maybeRefund: boolean;
};

/** The rows of a month, with what every block is computed from. */
type Reading = Against & {
  readonly month: string;
  readonly currency: string;
  readonly today: string;
  readonly currentMonth: string;
  readonly rows: MonthRows;
  readonly accounts: ReadonlyMap<string, MonthAccount>;
  readonly merchants: ReadonlyMap<string, MonthMerchant>;
  readonly entries: ReadonlyArray<EntryNet>;
};

const money = (minor: number, currency: string): Money => ({ minor, currency });

const earlier = (a: string, b: string) => (a < b ? a : b);

/** Savings and investments: what the month sets aside. */
const keepsMoney = (kind: AccountKind) => kind === "savings" || kind === "investment";

/**
 * Who an entry names: its own merchant when it is no intermediary, else the one its payment lines'
 * cleaned labels name, an intermediary then kept as what is known of who was paid; null for an
 * entry whose lines name several merchants, or none.
 */
function merchantOf(
  entryMerchantId: string | null,
  payments: ReadonlyArray<MonthPart>,
  merchants: ReadonlyMap<string, MonthMerchant>,
  lineMerchant: (part: MonthPart) => string | null,
): string | null {
  const own = entryMerchantId === null ? undefined : merchants.get(entryMerchantId);

  if (own !== undefined && !own.intermediary) {
    return own.id;
  }

  const named = new Set(payments.map(lineMerchant));
  const [only = null] = named;

  return named.size === 1 ? only : null;
}

/**
 * The merchant a line's cleaned label names, cleaned once per label: a month's lines repeat the
 * same few shops, and cleaning a label is most of what a read computes.
 */
function lineMerchants(rows: MonthRows): (part: MonthPart) => string | null {
  const aliases = new Map(rows.aliases.map((row) => [row.alias, row.merchantId]));
  const known = new Map<string, string | null>();

  return (part) => {
    const text = JSON.stringify([part.label, part.counterpartyName]);
    const cached = known.get(text);

    if (cached !== undefined) {
      return cached;
    }

    const key = merchantKey(part.label, part.counterpartyName);
    const found = key === null ? null : (aliases.get(key) ?? null);

    known.set(text, found);

    return found;
  };
}

/** Each entry's net per currency of its lines' accounts. */
function entriesOf(
  rows: MonthRows,
  accounts: ReadonlyMap<string, MonthAccount>,
  merchants: ReadonlyMap<string, MonthMerchant>,
): ReadonlyArray<EntryNet> {
  const lineMerchant = lineMerchants(rows);
  const maybeRefunds = new Set(rows.maybeRefunds);
  // A noted balance's movement on an investment account is a change in value (#270), on a loan the
  // debt changing (#285): no entry of the month's, neither income nor expense, in any month.
  const values = new Set((rows.valueLines ?? []).map((line) => line.lineId));
  const byEntry = new Map<string, Array<MonthPart>>();
  const subjectsOf = new Map<string, Array<string>>();

  for (const link of rows.entrySubjects) {
    subjectsOf.set(link.entryId, [...(subjectsOf.get(link.entryId) ?? []), link.subjectId]);
  }

  // A paid-back subject's expense counts at the share left to the user (#217), wherever the
  // month counts an expense's net cost: every figure below reads these nets.
  const leftOf = leftToUserOf(rows.subjects, rows.paidBack ?? [], subjectsOf);

  for (const part of rows.parts) {
    const known = byEntry.get(part.entryId);

    if (known === undefined) {
      byEntry.set(part.entryId, [part]);
    } else {
      known.push(part);
    }
  }

  return [...byEntry.values()].flatMap((parts): ReadonlyArray<EntryNet> => {
    const payments = parts
      .filter((part) => part.role === "payment")
      .toSorted((a, b) => a.lineId.localeCompare(b.lineId));

    const [first = parts[0]] = payments;

    if (first === undefined || parts.some((part) => values.has(part.lineId))) {
      return [];
    }

    const merchantId = merchantOf(first.entryMerchantId, payments, merchants, lineMerchant);
    const nets = new Map<string, number>();

    for (const part of parts) {
      const currency = accounts.get(part.accountId)?.currency;

      if (currency !== undefined) {
        const signed = part.role === "payment" ? part.amountMinor : -part.amountMinor;

        nets.set(currency, (nets.get(currency) ?? 0) + signed);
      }
    }

    return [...nets].map(([currency, minor]) => ({
      id: first.entryId,
      kind: first.kind,
      happenedOn: first.happenedOn,
      month: first.happenedOn.slice(0, 7),
      categoryId: first.categoryId,
      merchantId,
      currency,
      minor: first.kind === "expense" ? leftOf(first.entryId, currency, minor) : minor,
      lineId: first.lineId,
      accountId: first.accountId,
      label: first.label,
      counterpartyName: first.counterpartyName,
      maybeRefund: first.kind === "income" && parts.length === 1 && maybeRefunds.has(first.lineId),
    }));
  });
}

/** The rows, with what every block is computed from. */
function readingOf(rows: MonthRows, month: string, currency: string, today: string): Reading {
  const currentMonth = today.slice(0, 7);
  const previousMonth = addMonths(month, -1);
  const { averageFrom, averageTo } = averageWindow(month, currentMonth);
  const accounts = new Map(rows.accounts.map((account) => [account.id, account]));
  const merchants = new Map(rows.merchants.map((merchant) => [merchant.id, merchant]));

  return {
    month,
    currency,
    today,
    currentMonth,
    previousMonth,
    previousCounted: rows.firstDay !== null && previousMonth >= rows.firstDay.slice(0, 7),
    averageFrom,
    averageTo,
    monthsAveraged: monthsCounted(rows.firstDay, averageFrom, averageTo),
    partial:
      month === currentMonth
        ? { day: Number(today.slice(8, 10)), days: Number(lastDayOf(month).slice(8, 10)) }
        : null,
    rows,
    accounts,
    merchants,
    entries: entriesOf(rows, accounts, merchants),
  };
}

const againstOf = (reading: Reading): Against => ({
  previousMonth: reading.previousMonth,
  previousCounted: reading.previousCounted,
  averageFrom: reading.averageFrom,
  averageTo: reading.averageTo,
  monthsAveraged: reading.monthsAveraged,
  partial: reading.partial,
});

/** Adds `minor` to `currency`'s sum. */
function add(sums: Map<string, number>, currency: string, minor: number) {
  sums.set(currency, (sums.get(currency) ?? 0) + minor);
}

/** A category's name, "Parent > Child" for a child. */
function categoryPath(categories: ReadonlyArray<CategoryRecord>, id: string): string | null {
  const found = categories.find((each) => each.id === id);

  if (found === undefined) {
    return null;
  }

  const parent = categories.find((each) => each.id === found.parentId);

  return parent === undefined ? found.name : `${parent.name} > ${found.name}`;
}

/** An account's name, with its institution when another account shares the name. */
function accountName(reading: Reading, id: string): string {
  const found = reading.accounts.get(id);

  if (found === undefined) {
    return "";
  }

  const shared = reading.rows.accounts.some(
    (other) => other.id !== found.id && other.name === found.name,
  );

  return shared && found.institution !== null ? `${found.name} (${found.institution})` : found.name;
}

const onBenefit = (reading: Reading, entry: Pick<EntryNet, "accountId">) =>
  reading.accounts.get(entry.accountId)?.kind === "benefit";

/** An income on a benefit account: restricted money, never received (#508). */
const restricted = (reading: Reading, entry: Pick<EntryNet, "kind" | "accountId">) =>
  entry.kind === "income" && onBenefit(reading, entry);

/**
 * An expense paid with a benefit account: out of spent as its credit is out of received (#508, the
 * maintainer's decision of 2026-12-08), so that left counts free money only; its category still
 * shows it.
 */
const paidWithBenefit = (reading: Reading, entry: Pick<EntryNet, "kind" | "accountId">) =>
  entry.kind === "expense" && onBenefit(reading, entry);

/**
 * What the month's figures need from what was read: spent and received by currency, a line that
 * may be a refund (#208) or a credit on a benefit account (#508) left out of received, what a
 * benefit account paid left out of spent (#508); or the lines that may be refunds alone
 * (`maybe-refund`).
 */
function sumsOf(
  reading: Reading,
  kind: EntryKind | "maybe-refund",
  month: string,
): Map<string, number> {
  const sums = new Map<string, number>();

  for (const entry of reading.entries) {
    const counted =
      kind === "maybe-refund"
        ? entry.maybeRefund
        : entry.kind === kind &&
          !(kind === "income" && (entry.maybeRefund || restricted(reading, entry))) &&
          !paidWithBenefit(reading, entry);

    if (counted && entry.month === month) {
      add(sums, entry.currency, entry.minor);
    }
  }

  return sums;
}

/** The capital the instalments of loans repaid in the month (#286), by the paying line's day. */
function capitalRepaidOf(reading: Reading): Map<string, number> {
  const sums = new Map<string, number>();

  for (const line of reading.rows.loanCapital ?? []) {
    const payer = reading.accounts.get(line.accountId);

    if (payer !== undefined && line.bookedOn.slice(0, 7) === reading.month) {
      add(sums, payer.currency, line.capitalMinor);
    }
  }

  return sums;
}

/**
 * What moved, net, between a savings or investment account and an account of any other kind, by
 * the booking day of the side on the savings or investment account: in counts, out counts against;
 * and the capital the instalments of loans repaid (#286, `capitalRepaidOf`), which the owner gets
 * back as what they own, never spent.
 */
function setAsideOf(reading: Reading): Map<string, number> {
  const sums = new Map(capitalRepaidOf(reading));

  for (const transfer of reading.rows.transfers) {
    const out = reading.accounts.get(transfer.outAccountId);
    const into = reading.accounts.get(transfer.inAccountId);

    if (out !== undefined && into !== undefined && keepsMoney(out.kind) !== keepsMoney(into.kind)) {
      const side = keepsMoney(into.kind)
        ? { account: into, day: transfer.inBookedOn, minor: transfer.inMinor }
        : { account: out, day: transfer.outBookedOn, minor: transfer.outMinor };

      if (side.day.slice(0, 7) === reading.month) {
        add(sums, side.account.currency, side.minor);
      }
    }
  }

  return sums;
}

/** A value line of the month, with its account and the day it counts from. */
type MonthValue = MonthValueLine & { readonly account: MonthAccount };

/** The month's value lines (#270, #285), but those of no amount. */
function valueLinesOf(reading: Reading): ReadonlyArray<MonthValue> {
  return (reading.rows.valueLines ?? []).flatMap((line): ReadonlyArray<MonthValue> => {
    const owner = reading.accounts.get(line.accountId);

    return owner === undefined || line.amountMinor === 0 || line.day.slice(0, 7) !== reading.month
      ? []
      : [{ ...line, account: owner, since: line.since ?? owner.openedOn }];
  });
}

/**
 * What each account of `kind` kept by its balance changed in the month: an investment account in
 * value (#270), a loan in debt (#285).
 */
function valueChangesOf(reading: Reading, kind: AccountKind): ReadonlyArray<ValueChange> {
  const byAccount = new Map<string, Array<MonthValue>>();

  for (const line of valueLinesOf(reading).filter((each) => each.account.kind === kind)) {
    const known = byAccount.get(line.accountId);

    if (known === undefined) {
      byAccount.set(line.accountId, [line]);
    } else {
      known.push(line);
    }
  }

  return [...byAccount.values()]
    .flatMap((lines): ReadonlyArray<ValueChange> => {
      const ordered = lines.toSorted((a, b) => a.day.localeCompare(b.day));
      const [first] = ordered;
      const last = ordered.at(-1);

      if (first === undefined || last === undefined) {
        return [];
      }

      const minor = ordered.reduce((sum, line) => sum + line.amountMinor, 0);

      if (minor === 0) {
        return [];
      }

      return [
        {
          accountId: first.accountId,
          account: accountName(reading, first.accountId),
          since: first.since,
          notedOn: last.day,
          amount: money(minor, first.account.currency),
        },
      ];
    })
    .toSorted((a, b) => a.account.localeCompare(b.account));
}

/** Sums by benefit account, each in its currency: the user's first, then each the largest first. */
function byBenefitAccount(
  reading: Reading,
  sums: ReadonlyMap<string, number>,
): ReadonlyArray<OnBenefitAccount> {
  const { currency } = reading;

  return [...sums]
    .flatMap(([accountId, minor]) =>
      minor === 0
        ? []
        : [
            {
              accountId,
              account: accountName(reading, accountId),
              amount: money(minor, reading.accounts.get(accountId)?.currency ?? currency),
            },
          ],
    )
    .toSorted(
      (a, b) =>
        Number(b.amount.currency === currency) - Number(a.amount.currency === currency) ||
        a.amount.currency.localeCompare(b.amount.currency) ||
        b.amount.minor - a.amount.minor ||
        a.account.localeCompare(b.account),
    );
}

function summaryOf(reading: Reading): MonthSummary {
  const { month, currency } = reading;
  const received = sumsOf(reading, "income", month);
  const maybeRefunds = sumsOf(reading, "maybe-refund", month);
  const spent = sumsOf(reading, "expense", month);
  const setAside = setAsideOf(reading);
  const own = (sums: ReadonlyMap<string, number>) => sums.get(currency) ?? 0;
  const left = own(received) - own(spent) - own(setAside);
  const sources = new Map<string, number>();
  const creditedTo = new Map<string, number>();
  const paidFrom = new Map<string, number>();

  for (const entry of reading.entries) {
    if (entry.month !== month) {
      continue;
    }

    // What a benefit account received or paid is said in its currency, whichever: never summed.
    if (entry.kind === "income" && !entry.maybeRefund) {
      if (restricted(reading, entry)) {
        add(creditedTo, entry.accountId, entry.minor);
      } else if (entry.currency === currency) {
        add(sources, entry.categoryId, entry.minor);
      }
    } else if (paidWithBenefit(reading, entry)) {
      add(paidFrom, entry.accountId, entry.minor);
    }
  }

  const receivedFrom = [...sources]
    .flatMap(([categoryId, minor]) => {
      const name = categoryPath(reading.rows.categories, categoryId);

      return name === null || minor === 0
        ? []
        : [{ categoryId, name, amount: money(minor, currency) }];
    })
    .toSorted((a, b) => b.amount.minor - a.amount.minor || a.name.localeCompare(b.name));

  // Spent is held against what the other months spent from free money: like with like.
  const against = againstFigures(reading, (entry) => !paidWithBenefit(reading, entry));

  const others = [
    ...new Set([...received.keys(), ...maybeRefunds.keys(), ...spent.keys(), ...setAside.keys()]),
  ]
    .filter((other) => other !== currency)
    .toSorted();

  const waiting = reading.entries.filter(
    (entry) => entry.maybeRefund && entry.month === month && entry.currency === currency,
  );

  return {
    month,
    currency,
    ...againstOf(reading),
    received: money(own(received), currency),
    maybeRefunds: { count: waiting.length, amount: money(own(maybeRefunds), currency) },
    receivedFrom,
    spent: money(own(spent), currency),
    averageSpent: against.average,
    previousSpent: against.previous,
    setAside: money(own(setAside), currency),
    capitalRepaid: money(own(capitalRepaidOf(reading)), currency),
    left: money(left, currency),
    restrictedIn: byBenefitAccount(reading, creditedTo),
    paidWith: byBenefitAccount(reading, paidFrom),
    valueChanges: valueChangesOf(reading, "investment"),
    debtChanges: valueChangesOf(reading, "loan"),
    elsewhere: others.flatMap((other) => {
      const figures = [received, spent, setAside, maybeRefunds].map((sums) => sums.get(other) ?? 0);
      const [inMinor = 0, outMinor = 0, asideMinor = 0, waitingMinor = 0] = figures;

      return figures.every((minor) => minor === 0)
        ? []
        : [
            {
              currency: other,
              received: money(inMinor, other),
              maybeRefunds: money(waitingMinor, other),
              spent: money(outMinor, other),
              setAside: money(asideMinor, other),
              left: money(inMinor - outMinor - asideMinor, other),
            },
          ];
    }),
  };
}

/** The month's expenses as the benchmarks sum them: by category, month and currency. */
function historyOf(reading: Reading): ReadonlyArray<MonthlySpending> {
  const sums = new Map<string, MonthlySpending>();

  for (const entry of reading.entries) {
    if (entry.kind === "expense") {
      const key = JSON.stringify([entry.categoryId, entry.month, entry.currency]);
      const known = sums.get(key);

      sums.set(key, {
        categoryId: entry.categoryId,
        month: entry.month,
        currency: entry.currency,
        minor: (known?.minor ?? 0) + entry.minor,
      });
    }
  }

  return [...sums.values()];
}

/** A row's average and month before, from the expenses `counts` keeps, in the user's currency. */
function againstFigures(reading: Reading, counts: (entry: EntryNet) => boolean) {
  let window = 0;
  let before = 0;
  // In a month under way, the months it is held against count as many days as it has had (#492).
  const thatFar = reading.partial?.day ?? 31;

  for (const entry of reading.entries) {
    if (
      entry.kind === "expense" &&
      entry.currency === reading.currency &&
      Number(entry.happenedOn.slice(8, 10)) <= thatFar &&
      counts(entry)
    ) {
      if (entry.month >= reading.averageFrom && entry.month <= reading.averageTo) {
        window += entry.minor;
      }

      if (entry.month === reading.previousMonth) {
        before += entry.minor;
      }
    }
  }

  return {
    previous: reading.previousCounted ? money(before, reading.currency) : null,
    average:
      reading.monthsAveraged === 0
        ? null
        : money(Math.round(window / reading.monthsAveraged), reading.currency),
  };
}

/** The ids a category's row counts: its own, and its children's for a top-level one. */
function idsOf(categories: ReadonlyArray<CategoryRecord>, id: string): ReadonlySet<string> {
  return new Set([id, ...categories.flatMap((each) => (each.parentId === id ? [each.id] : []))]);
}

const largestFirst = <Row extends { readonly spent: Money }>(rows: ReadonlyArray<Row>) =>
  rows.toSorted((a, b) => b.spent.minor - a.spent.minor);

function categorySpendingOf(reading: Reading) {
  const benchmarks = benchmarksOf({
    month: reading.month,
    currency: reading.currency,
    currentMonth: reading.currentMonth,
    categories: reading.rows.categories,
    history: historyOf(reading),
    firstDay: reading.rows.firstDay,
  });

  const rowOf = (row: CategoryInMonth): CategorySpending => {
    const ids = idsOf(reading.rows.categories, row.id);

    return {
      ...row,
      ...againstFigures(reading, (entry) => ids.has(entry.categoryId)),
      children: largestFirst(row.children.map(rowOf)),
    };
  };

  const read: CategorySpendingRead = {
    month: reading.month,
    currency: reading.currency,
    ...againstOf(reading),
    by: "category",
    rows: largestFirst(benchmarks.categories.map(rowOf)),
  };

  return { read, drifting: benchmarks.drifting };
}

function merchantSpendingOf(reading: Reading): MerchantSpendingRead {
  const named = new Map<string | null, Map<string, number>>();

  for (const entry of reading.entries) {
    if (entry.kind === "expense" && entry.month === reading.month) {
      const sums = named.get(entry.merchantId) ?? new Map<string, number>();

      add(sums, entry.currency, entry.minor);
      named.set(entry.merchantId, sums);
    }
  }

  const rows = [...named].map(([id, sums]): MerchantSpending => {
    const merchant = id === null ? undefined : reading.merchants.get(id);

    return {
      id,
      name: merchant?.name ?? null,
      intermediary: merchant?.intermediary ?? false,
      look: merchant?.look ?? null,
      spent: money(sums.get(reading.currency) ?? 0, reading.currency),
      elsewhere: [...sums]
        .filter(([other, minor]) => other !== reading.currency && minor !== 0)
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([other, minor]) => money(minor, other)),
      ...againstFigures(reading, (entry) => entry.merchantId === id),
    };
  });

  return {
    month: reading.month,
    currency: reading.currency,
    ...againstOf(reading),
    by: "merchant",
    rows: rows.toSorted(
      (a, b) =>
        Number(a.id === null) - Number(b.id === null) ||
        b.spent.minor - a.spent.minor ||
        (a.name ?? "").localeCompare(b.name ?? ""),
    ),
  };
}

/** Each entry's subjects. */
function subjectsOfEntries(rows: MonthRows): ReadonlyMap<string, ReadonlyArray<string>> {
  const subjects = new Map<string, Array<string>>();

  for (const row of rows.entrySubjects) {
    const known = subjects.get(row.entryId);

    if (known === undefined) {
      subjects.set(row.entryId, [row.subjectId]);
    } else {
      known.push(row.subjectId);
    }
  }

  return subjects;
}

/** Whether an entry counts in the subject `id`: attached to it or to a descendant, once. */
function countsInSubject(reading: Reading, id: string): (entry: Pick<EntryNet, "id">) => boolean {
  const subtree = subtreeOf(reading.rows.subjects, id);
  const subjects = subjectsOfEntries(reading.rows);

  return (entry) => (subjects.get(entry.id) ?? []).some((each) => subtree.has(each));
}

function subjectSpendingOf(reading: Reading): SubjectSpendingRead {
  const rows = treeOrder(reading.rows.subjects).flatMap(
    (subject): ReadonlyArray<SubjectSpending> => {
      const counts = countsInSubject(reading, subject.id);
      const sums = new Map<string, number>();
      let spent = false;

      for (const entry of reading.entries) {
        if (entry.kind === "expense" && entry.month === reading.month && counts(entry)) {
          spent = true;
          add(sums, entry.currency, entry.minor);
        }
      }

      return spent
        ? [
            {
              id: subject.id,
              name: subject.name,
              parentId: subject.parentId,
              depth: subject.depth,
              archived: subject.archived,
              spent: money(sums.get(reading.currency) ?? 0, reading.currency),
              elsewhere: [...sums]
                .filter(([other, minor]) => other !== reading.currency && minor !== 0)
                .toSorted(([a], [b]) => a.localeCompare(b))
                .map(([other, minor]) => money(minor, other)),
              ...againstFigures(reading, counts),
            },
          ]
        : [];
    },
  );

  return {
    month: reading.month,
    currency: reading.currency,
    ...againstOf(reading),
    by: "subject",
    rows,
  };
}

/** How many days a month `YYYY-MM` has. */
const daysIn = (month: string) => Number(lastDayOf(month).slice(8, 10));

/** A row's expenses in `month`, a running total by day (index 0 is the 1st). */
function runningTotal(
  reading: Reading,
  month: string,
  counts: (entry: EntryNet) => boolean,
): ReadonlyArray<number> {
  const byDay = Array.from({ length: daysIn(month) }, () => 0);

  for (const entry of reading.entries) {
    if (
      entry.kind === "expense" &&
      entry.month === month &&
      entry.currency === reading.currency &&
      counts(entry)
    ) {
      const index = Number(entry.happenedOn.slice(8, 10)) - 1;

      byDay[index] = (byDay[index] ?? 0) + entry.minor;
    }
  }

  let total = 0;

  return byDay.map((minor) => (total += minor));
}

/** What a row read day by day counts, and its name; null for an id that names nothing. */
type DaysRow = { readonly counts: (entry: EntryNet) => boolean; readonly name: string | null };

function rowOfDays(reading: Reading, by: DaysBy, id: string | null): DaysRow {
  const categories = reading.rows.categories;

  switch (by) {
    case "category": {
      const ids = id === null ? new Set<string>() : idsOf(categories, id);

      return {
        counts: (entry) => ids.has(entry.categoryId),
        name: id === null ? null : categoryPath(categories, id),
      };
    }

    case "merchant": {
      return {
        counts: (entry) => entry.merchantId === id,
        name: id === null ? null : (reading.merchants.get(id)?.name ?? null),
      };
    }

    case "subject": {
      return {
        counts: id === null ? () => false : countsInSubject(reading, id),
        name: reading.rows.subjects.find((each) => each.id === id)?.name ?? null,
      };
    }
  }
}

function daysOf(reading: Reading, by: DaysBy, id: string | null): SpendingDays {
  const { counts, name } = rowOfDays(reading, by, id);

  const current = runningTotal(reading, reading.month, counts);

  const previous = reading.previousCounted
    ? runningTotal(reading, reading.previousMonth, counts)
    : [];

  return {
    month: reading.month,
    currency: reading.currency,
    by,
    id,
    name,
    days: current.map((total, index) => {
      const date = `${reading.month}-${String(index + 1).padStart(2, "0")}`;

      return {
        date,
        current: date > reading.today ? null : total,
        previous: previous[index] ?? null,
      };
    }),
  };
}

function movementsOf(reading: Reading): MonthMovements {
  const incomes = reading.entries.flatMap((entry): ReadonlyArray<Movement> => {
    if (entry.kind !== "income" || entry.month !== reading.month) {
      return [];
    }

    const merchant =
      entry.merchantId === null ? undefined : reading.merchants.get(entry.merchantId);

    return [
      {
        kind: entry.maybeRefund
          ? "maybe-refund"
          : restricted(reading, entry)
            ? "restricted"
            : "income",
        day: entry.happenedOn,
        from: merchant?.name ?? entry.counterpartyName ?? entry.label,
        to: accountName(reading, entry.accountId),
        note: entry.maybeRefund ? null : categoryPath(reading.rows.categories, entry.categoryId),
        lineId: entry.lineId,
        amount: money(entry.minor, entry.currency),
      },
    ];
  });

  const transfers = reading.rows.transfers.flatMap((transfer): ReadonlyArray<Movement> => {
    const into = reading.accounts.get(transfer.inAccountId);

    return into === undefined || transfer.inBookedOn.slice(0, 7) !== reading.month
      ? []
      : [
          {
            kind: "transfer",
            day: transfer.inBookedOn,
            from: accountName(reading, transfer.outAccountId),
            to: accountName(reading, into.id),
            note: null,
            lineId: null,
            amount: money(transfer.inMinor, into.currency),
          },
        ];
  });

  // What pays back a subject comes in apart (#217): no income, with its subject.
  const paybacks = (reading.rows.paybacks ?? []).flatMap((line): ReadonlyArray<Movement> => {
    const into = reading.accounts.get(line.accountId);

    return into === undefined || line.bookedOn.slice(0, 7) !== reading.month
      ? []
      : [
          {
            kind: "payback",
            day: line.bookedOn,
            from: line.from,
            to: accountName(reading, into.id),
            note: line.subject,
            lineId: line.lineId,
            amount: money(Math.abs(line.amountMinor), into.currency),
            subject: { id: line.subjectId, name: line.subject },
          },
        ];
  });

  // A balance noted on an investment account is a change in value (#270), on a loan the debt
  // changing (#285): never income.
  const values = valueLinesOf(reading).map((line): Movement => ({
    kind: line.account.kind === "loan" ? "debt" : "value",
    day: line.day,
    from: accountName(reading, line.accountId),
    to: accountName(reading, line.accountId),
    note: null,
    lineId: line.lineId,
    amount: money(line.amountMinor, line.account.currency),
    since: line.since,
  }));

  return {
    month: reading.month,
    movements: [...incomes, ...transfers, ...paybacks, ...values].toSorted(
      (a, b) =>
        a.day.localeCompare(b.day) || a.kind.localeCompare(b.kind) || a.from.localeCompare(b.from),
    ),
  };
}

function importStateOf(reading: Reading): ImportState {
  const first = `${reading.month}-01`;
  const last = lastDayOf(reading.month);
  const expected = earlier(last, reading.today);
  const reach = new Map(reading.rows.reach.map((row) => [row.accountId, row]));

  // The accounts kept by their lines, opened by the month's end and not closed before it; one kept
  // by hand, never imported, expects no file (#235), nor a loan kept by its schedule (#508).
  const counted = reading.rows.accounts.filter(
    (account) =>
      account.mode === "lines" &&
      reach.get(account.id)?.keptByHand !== true &&
      reach.get(account.id)?.keptBySchedule !== true &&
      (account.openedOn === null || account.openedOn <= last) &&
      (account.closedOn === null || account.closedOn >= first),
  );

  const partial = counted
    .flatMap((account): ReadonlyArray<PartialImport> => {
      const known = reach.get(account.id);

      const statementTo = known?.statementTo ?? null;

      const until = statementsUntil({
        importedTo: known?.importedTo ?? null,
        statements: statementTo === null ? [] : [{ day: statementTo }],
      });

      const reached = until?.day ?? null;
      // An account closed during the month has no statement after its closing day.
      const due = account.closedOn === null ? expected : earlier(account.closedOn, expected);

      return reached !== null && reached >= due
        ? []
        : [{ accountId: account.id, account: accountName(reading, account.id), reached }];
    })
    .toSorted((a, b) => a.account.localeCompare(b.account));

  return {
    month: reading.month,
    expected,
    accounts: counted.length,
    imported: counted.length - partial.length,
    partial,
  };
}

/** The day the month's subscriptions are detected from: its last, or today in the one under way. */
const detectedOn = (reading: Reading) => earlier(lastDayOf(reading.month), reading.today);

const subscriptionsIn = (reading: Reading) =>
  recurringOf(reading.rows.charges, detectedOn(reading)).subscriptions;

function flagsOf(
  reading: Reading,
  drifting: ReadonlyArray<CategoryInMonth>,
  importState: ImportState,
  subscriptions: ReadonlyArray<Subscription>,
): MonthFlags {
  const drifts = drifting.flatMap((row): ReadonlyArray<MonthFlag> => {
    const mark = row.benchmark.mode === "none" ? null : row.benchmark.amount;

    return mark === null
      ? []
      : [
          {
            kind: "drift",
            categoryId: row.id,
            name: categoryPath(reading.rows.categories, row.id) ?? row.name,
            spent: row.spent,
            benchmark: mark,
          },
        ];
  });

  const detected = subscriptionsOfMonth(subscriptions, reading.month, detectedOn(reading));

  const rises = detected.rises.flatMap((each): ReadonlyArray<MonthFlag> =>
    each.priceRise === null
      ? []
      : [
          {
            kind: "price-rise",
            subscriptionId: subscriptionId(each),
            merchant: each.merchant,
            merchantId: each.merchantId,
            look: each.look,
            from: money(each.priceRise.fromMinor, each.currency),
            to: money(each.priceRise.toMinor, each.currency),
          },
        ],
  );

  const stopped = detected.stopped.map((each): MonthFlag => ({
    kind: "stopped",
    subscriptionId: subscriptionId(each),
    merchant: each.merchant,
    merchantId: each.merchantId,
    look: each.look,
    expectedOn: each.stoppedOn ?? each.nextOn,
    lastOn: each.lastOn,
    last: money(each.lastMinor, each.currency),
  }));

  const next = addMonths(reading.month, 1);
  const range = { from: `${reading.month}-01`, to: lastDayOf(next) };
  const expiringAsOf = earlier(range.to, reading.today);

  const expiring = reading.rows.accounts
    .filter(followsCredits)
    .flatMap((account) =>
      expiringCreditsOf(
        account,
        reading.rows.benefitLines.filter(
          (line) => line.accountId === account.id && line.bookedOn <= expiringAsOf,
        ),
        range,
      ),
    )
    .toSorted((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name))
    .map((credit): MonthFlag => ({
      kind: "expiring",
      accountId: credit.accountId,
      account: accountName(reading, credit.accountId),
      day: credit.day,
      amount: credit.amount,
    }));

  const notImported = importState.partial.map((partial): MonthFlag => ({
    kind: "not-imported",
    ...partial,
  }));

  return {
    month: reading.month,
    flags: [...drifts, ...rises, ...stopped, ...expiring, ...notImported],
  };
}

/** Reads `month`'s rows in one transaction, after refusing a month to come. */
const readMonth = (owner: string, month: string, currency: string, withCharges: boolean) =>
  Effect.gen(function* () {
    const day = yield* checkedToday(month);
    const facts = yield* MonthFacts;
    const { averageFrom } = averageWindow(month, day.slice(0, 7));
    const last = lastDayOf(month);

    const rows = yield* facts.read(owner, {
      entries: { from: `${averageFrom}-01`, to: last },
      transfers: { from: `${month}-01`, to: last },
      maybeRefunds: { from: `${month}-01`, to: last },
      benefitTo: earlier(lastDayOf(addMonths(month, 1)), day),
      statementsTo: day,
      charges: withCharges ? chargeRange(earlier(last, day)) : null,
    });

    return readingOf(rows, month, currency, day);
  });

/**
 * The month in one bar (`month`, `YYYY-MM`, in the user's `currency`): received and from what,
 * spent against the average and the month before, set aside, left and its restricted part, the
 * other currencies apart. A month to come is refused (`FutureMonthRefused`).
 */
export const monthSummary = (owner: string, month: string, currency: string) =>
  Effect.map(readMonth(owner, month, currency, false), summaryOf);

/**
 * Where the money went in the month, by category (with benchmarks and drifts, #33) or by merchant,
 * each row against the average and the month before. A month to come is refused.
 */
export const monthSpending = (owner: string, month: string, currency: string, by: SpendingBy) =>
  Effect.map(readMonth(owner, month, currency, false), (reading): MonthSpending =>
    by === "category" ? categorySpendingOf(reading).read : merchantSpendingOf(reading),
  );

/**
 * Where the money went in the month by subject (#37): each subject that has an expense in it, in
 * tree order, counting its descendants' expenses with its own, each once, against the average and
 * the month before. A month to come is refused.
 */
export const monthSubjectSpending = (owner: string, month: string, currency: string) =>
  Effect.map(readMonth(owner, month, currency, false), subjectSpendingOf);

/**
 * A row's spending, day by day, against the month before's: a category's id (a top-level one with
 * its children), a merchant's, or null for the merchants' row of none, or a subject's (with its
 * descendants, #37). A month to come is refused.
 */
export const spendingDays = (
  owner: string,
  month: string,
  currency: string,
  by: DaysBy,
  id: string | null,
) => Effect.map(readMonth(owner, month, currency, false), (reading) => daysOf(reading, by, id));

/** The month's incomes and the transfers whose side in it booked, oldest first. */
export const monthMovements = (owner: string, month: string, currency: string) =>
  Effect.map(readMonth(owner, month, currency, false), movementsOf);

/**
 * The lines to review booked in the month: #35's review queue (`reviewQueue`), how many and the
 * first few. A month to come is refused.
 */
export const monthLinesToReview = (owner: string, month: string) =>
  Effect.gen(function* () {
    yield* checkedToday(month);

    const from = `${month}-01`;
    const to = lastDayOf(month);

    // A month's first and last days always read: the search refuses no such period.
    const page = yield* reviewQueue(owner, { from, to, limit: LINES_TO_REVIEW_SHOWN }).pipe(
      Effect.catchTag("LineSearchRefused", Effect.die),
    );

    const read: MonthLinesToReview = {
      month,
      from,
      to,
      count: page.total,
      lines: page.lines.map(({ line }) => ({
        id: line.id,
        day: line.bookedOn,
        label: line.label,
        merchant: line.merchant,
        category: line.category,
        account: line.account,
        amount: line.amount,
        maybeRefund: line.maybeRefund,
        refundsWith: line.refundsWith,
      })),
    };

    return read;
  });

/** How far the month's statements were imported, account by account. */
export const monthImportState = (owner: string, month: string, currency: string) =>
  Effect.map(readMonth(owner, month, currency, false), importStateOf);

/**
 * What the review points out, in this order: the categories that drift, the subscriptions whose
 * price rose and those that stopped (#34), the benefit credits that expire in the month or the next
 * with something left, the accounts not imported. A month to come is refused.
 */
export const monthFlags = (owner: string, month: string, currency: string) =>
  Effect.map(readMonth(owner, month, currency, true), (reading) =>
    flagsOf(
      reading,
      categorySpendingOf(reading).drifting,
      importStateOf(reading),
      subscriptionsIn(reading),
    ),
  );

/**
 * Every block of the month at once, for the review's page: one transaction for the month's rows,
 * and the search of the lines to review. A month to come is refused.
 */
export const monthReview = (owner: string, month: string, currency: string) =>
  Effect.gen(function* () {
    const reading = yield* readMonth(owner, month, currency, true);
    const linesToReview = yield* monthLinesToReview(owner, month);
    const categories = categorySpendingOf(reading);
    const importState = importStateOf(reading);
    const subscriptions = subscriptionsIn(reading);

    const review: MonthReview = {
      month,
      currency,
      today: reading.today,
      summary: summaryOf(reading),
      categories: categories.read,
      merchants: merchantSpendingOf(reading),
      subjects: subjectSpendingOf(reading),
      movements: movementsOf(reading),
      linesToReview,
      importState,
      flags: flagsOf(reading, categories.drifting, importState, subscriptions),
      recurring: calendarDays(subscriptions, `${month}-01`, lastDayOf(month), detectedOn(reading)),
    };

    return review;
  });
