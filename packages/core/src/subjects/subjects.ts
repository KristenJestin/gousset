import {
  account,
  accountBalance,
  category,
  entry,
  entryPart,
  entrySubject,
  merchant,
  merchantAlias,
  rule,
  statementLine,
  subject,
  subjectAccount,
  subjectEntryRefused,
  subjectLoan,
  subjectPayback,
} from "@gousset/db/schema/ledger";
import { UserData } from "@gousset/db/user-data";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, asc, count, eq, gte, inArray, lte, notExists, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect, Result } from "effect";

import type { AccountKind, AccountMode } from "../account-values";
import { balanceAt } from "../balances";
import { takeCategoryTurn } from "../category-turn";
import { lineCategoryOf } from "../category-store";
import type { LineCategory } from "../category-store";
import { isId } from "../imports/rows";
import { institutionNameOf } from "../institutions/columns";
import type { LineAccount } from "../lines";
import { schedulesOf } from "../loans/loans";
import type { MerchantNotFound } from "../merchants/errors";
import { merchantKey } from "../merchants/labels";
import type { Money } from "../month";
import type { TooManyRules } from "../rules/errors";
import type { RuleMerchant, RuleNames, RuleSummary } from "../rules/rules";
import {
  listIn as rulesIn,
  merchantPastIn,
  setSubjectMerchantsIn,
  subjectMerchantsProblemIn,
  subjectRulesIn,
  unknownMerchantIn,
} from "../rules/rules";
import { today } from "../today";
import { costsIn } from "./costs";
import {
  MAX_PAYBACK_FROM,
  candidatesFromIn,
  hasPaybackLinesIn,
  paybackCandidatesIn,
  paybackLinesIn,
  paybackSettingsOf,
  paybackThroughIn,
  subjectPaybacksIn,
} from "./payback";
import type { PaybackLine, PaybackSettings, PaybackThrough, SubjectPayback } from "./payback";
import { takeSubjectTurn } from "./turn";
import { countedIn, makesCycle, monthsOf, pathOf, subtreeOf, sumsOf, treeOrder } from "./counting";
import type { SubjectCost } from "./counting";
import {
  EntryNotFound,
  SubjectNameAmbiguous,
  SubjectNameTaken,
  SubjectNameUnknown,
  SubjectNotDeletable,
  SubjectNotFound,
  SubjectRefused,
} from "./errors";

// The subjects (v0.5, #37; docs/vision.md, "Subjects"; docs/data-model.md, "v0.5: Subjects"): what
// the money is spent for, beside the category. Created by the user, nested at any depth, archived
// to keep them, or deleted when nothing is within them (#301). An expense has zero, one or several;
// its cost counts by the rule of `./counting`, the same in every read here and in the month's "by
// subject" (`../month`).
//
// A subject "with dates" proposes the expenses of its period that are not attached to it yet; the
// maintainer's decision (#37): none is attached without the user's yes (`attachSubject`), and one
// the user declines is never proposed for it again (`refuseProposals`).
//
// A subject made from merchants (the fuel station → Van) is a rule per merchant, "merchant is",
// attaching it (`../rules/rules`): its expenses to come are attached as they are imported, and its
// past ones when the user asks (`attachPast`).

/** The most subjects a user may have, archived ones included. */
export const MAX_SUBJECTS = 200;

/** The longest a subject's name may be, once trimmed. */
export const MAX_SUBJECT_NAME = 100;

/** How many of a subject's latest expenses its page gives. */
export const SUBJECT_EXPENSES_SHOWN = 10;

/** How many proposals a subject with dates gives at most, the oldest first. */
export const SUBJECT_PROPOSALS_SHOWN = 100;

/** How many expenses one attachment or refusal names at most. */
export const MAX_ATTACHED = 500;

/** A subject as the user set it up. */
export type SubjectRecord = {
  readonly id: string;
  readonly name: string;
  /** Null for a top-level subject. */
  readonly parentId: string | null;
  /** Its parent's name; null at the top. */
  readonly parentName: string | null;
  readonly archived: boolean;
  /** "Has a value": what it is worth, in its own currency; null without. */
  readonly value: Money | null;
  /** The loan accounts it is bought with (#295), by name; none without. */
  readonly loans: ReadonlyArray<LineAccount>;
  /** "Has dates": its period, the end null while it goes on; both null without. */
  readonly startsOn: string | null;
  readonly endsOn: string | null;
  /** The other accounts linked to it, by name: none of its loans, each account once (#295). */
  readonly accounts: ReadonlyArray<LineAccount>;
  /** "Paid back" (#217): who pays it back, and the days asked and settled; null without. */
  readonly payback: PaybackSettings | null;
};

/**
 * A subject's figure in the list. Without dates: what it cost this year (`total`, in the user's
 * currency) and per month over the months counted (from January, or its first expense, to today's
 * month; null with none). With dates: its dates and what it cost in all.
 */
export type SubjectHeadline =
  | {
      readonly kind: "monthly";
      readonly year: number;
      readonly months: number;
      readonly total: Money;
      readonly perMonth: Money | null;
      /** What it cost this year in other currencies, never converted. */
      readonly elsewhere: ReadonlyArray<Money>;
    }
  | {
      readonly kind: "dated";
      readonly startsOn: string;
      readonly endsOn: string | null;
      readonly total: Money;
      readonly elsewhere: ReadonlyArray<Money>;
    };

/** A subject in the list: its place in the tree and its figure. */
export type SubjectListed = Omit<SubjectRecord, "payback"> & {
  /** 0 at the top. */
  readonly depth: number;
  /** How many subjects are directly within it, archived ones included: one or more makes a group. */
  readonly within: number;
  readonly headline: SubjectHeadline;
  /**
   * The month (`YYYY-MM`) of the last expense it counts, its descendants' included, up to today;
   * null with none. A subject with nothing this year says when its last expense was (#300).
   */
  readonly lastExpense: string | null;
  /** "Paid back" (#217), with what it cost and got back all time, and where it stands. */
  readonly payback: SubjectPayback | null;
};

/** The user's subjects in tree order: each parent before its children, siblings by name. */
export type SubjectList = {
  /** The user's currency, the one figures are summed in. */
  readonly currency: string;
  readonly today: string;
  readonly subjects: ReadonlyArray<SubjectListed>;
};

/** What a subject's page reads: a year (the current one by default), or all time. */
export type SubjectPeriod = "all" | { readonly year: number };

/** An expense as a subject's page lists it. */
export type SubjectExpense = {
  readonly entryId: string;
  readonly happenedOn: string;
  /** Who was paid: its own merchant, else its first payment's; null when none is known. */
  readonly merchant: string | null;
  /** Its first payment's label, as the bank wrote it. */
  readonly label: string;
  readonly category: LineCategory;
  /** Its net cost, in its own currency. */
  readonly net: Money;
};

/** An account of the subject's, with its balance today. */
export type SubjectAccountBalance = LineAccount & {
  readonly kind: AccountKind;
  readonly closedOn: string | null;
  readonly balance: Money;
};

/** A subject's page (`showSubject`). */
export type SubjectDetail = Omit<SubjectRecord, "accounts" | "loans" | "payback"> & {
  /**
   * "Paid back" (#217): its figures all time (its spent at full net cost), the lines that pay it
   * back, oldest first, what came back through the subjects within it (#357), and the candidates
   * (`PAYBACK_CANDIDATES_SHOWN` at most, the payer's words first, then the newest), attached only on
   * the user's yes; null without the option.
   */
  readonly payback:
    | (SubjectPayback & {
        readonly lines: ReadonlyArray<PaybackLine>;
        readonly through: ReadonlyArray<PaybackThrough>;
        readonly candidates: ReadonlyArray<PaybackLine>;
      })
    | null;
  readonly currency: string;
  readonly today: string;
  /** The days counted: `from` null for all time, `to` never after today. */
  readonly period:
    | { readonly kind: "year"; readonly year: number; readonly from: string; readonly to: string }
    | { readonly kind: "all"; readonly from: null; readonly to: string };
  /** What it and its descendants cost in the period, each expense once, in the user's currency. */
  readonly total: Money;
  /** The same in other currencies, never converted. */
  readonly elsewhere: ReadonlyArray<Money>;
  /**
   * Its cost month by month, in the user's currency: every month of the period up to today's,
   * starting no earlier than its first expense; none without an expense.
   */
  readonly months: ReadonlyArray<{ readonly month: string; readonly spent: Money }>;
  /** Its cost by category, in the user's currency, the largest first. */
  readonly categories: ReadonlyArray<{ readonly category: LineCategory; readonly spent: Money }>;
  /** Its other linked accounts, by name, with their balances today: none of its loans. */
  readonly accounts: ReadonlyArray<SubjectAccountBalance>;
  /** Its loans, by name, with their balances today (a loan's from its schedule, #286). */
  readonly loans: ReadonlyArray<SubjectAccountBalance>;
  /**
   * What is owed on it across its loans (#295, `debtOf`), per currency, never converted: the value's
   * currency first; none without a loan.
   */
  readonly owed: ReadonlyArray<Money>;
  /**
   * What its owner owns in it (#295, `debtOf`): its value less what is owed, per currency, never
   * converted, the value's currency first; none without a value.
   */
  readonly owned: ReadonlyArray<Money>;
  /**
   * Its direct children, by name, each with what it cost in the period and the month (`YYYY-MM`) of
   * its last expense up to today, its own descendants' included (null with none).
   */
  readonly children: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly archived: boolean;
    readonly total: Money;
    readonly elsewhere: ReadonlyArray<Money>;
    readonly lastExpense: string | null;
  }>;
  /**
   * What the expenses of the period attached to it and to none of its descendants cost: a group's
   * own part, beside its subjects within (#300).
   */
  readonly itself: { readonly total: Money; readonly elsewhere: ReadonlyArray<Money> };
  /** The month (`YYYY-MM`) of its last expense up to today, whatever the period; null with none. */
  readonly lastExpense: string | null;
  /** Its latest expenses of the period, the newest first, and how many it has in the period. */
  readonly expenses: { readonly latest: ReadonlyArray<SubjectExpense>; readonly count: number };
  /**
   * With dates: the expenses of its period attached neither to it nor to a descendant, and not
   * refused for it, the oldest first, `SUBJECT_PROPOSALS_SHOWN` at most, with how many more there
   * are. Never attached unasked. Null for a subject without dates.
   */
  readonly proposals: {
    readonly expenses: ReadonlyArray<SubjectExpense>;
    readonly more: number;
  } | null;
  /** The merchants whose rule ("merchant is", and nothing else) attaches it, by name. */
  readonly merchants: ReadonlyArray<RuleMerchant>;
  /** How many other rules attach it. */
  readonly otherRules: number;
};

/** What is owed on a subject's loans and what its owner owns in it, per currency (#295). */
export type SubjectDebt = {
  readonly owed: ReadonlyArray<Money>;
  readonly owned: ReadonlyArray<Money>;
};

/** A new subject. Every field but the name may be left out. */
export type SubjectInput = {
  readonly name: string;
  readonly parentId?: string | null;
  /** In minor units of `valueCurrency`; both or neither. */
  readonly valueMinor?: number | null;
  readonly valueCurrency?: string | null;
  /** Its loans (#295), all of them, each one of the user's `loan` accounts. */
  readonly loanAccountIds?: ReadonlyArray<string>;
  /** `YYYY-MM-DD`; an end needs a start. */
  readonly startsOn?: string | null;
  readonly endsOn?: string | null;
  /** The accounts linked to it, all of them. */
  readonly accountIds?: ReadonlyArray<string>;
  /**
   * "Paid back" (#217): who pays it back, 1 to 100 characters once trimmed; null turns the option
   * off, refused while lines pay it back, and clears both days.
   */
  readonly paybackFrom?: string | null;
  /** `YYYY-MM-DD`: the day the user asked; needs `paybackFrom`. */
  readonly paybackAskedOn?: string | null;
  /** `YYYY-MM-DD`: the day the user marked it paid back by hand; needs `paybackFrom`. */
  readonly paybackSettledOn?: string | null;
  /** Its merchants: a rule "merchant is" each attaches it (`setSubjectMerchantsIn`). */
  readonly merchantIds?: ReadonlyArray<string>;
  /**
   * With `merchantIds`: the past expenses of each of them, those it had too, are attached to it at
   * once, a declined pair aside.
   */
  readonly attachPast?: boolean;
};

/**
 * A subject's change: each field left out stays as it is. `accountIds` replaces the links,
 * `loanAccountIds` its loans, and `merchantIds` its merchants.
 */
export type SubjectEdit = Partial<SubjectInput> & { readonly archived?: boolean };

/** A subject just written, with how many past expenses its new merchants' rules attached. */
export type SubjectSaved = SubjectRecord & { readonly attached: number };

/** What the past expenses of some merchants come to, before they are a subject's. */
export type SubjectMerchantsPreview = {
  /**
   * How many expenses of one whole line each name one of the merchants, and are not the subject's
   * yet nor declined for it: those `attachPast` would attach.
   */
  readonly expenses: number;
  /** What they cost, in the user's currency. */
  readonly total: Money;
  /** What they cost in other currencies, never converted. */
  readonly elsewhere: ReadonlyArray<Money>;
};

/** What an attachment, a removal or a refusal did. */
export type SubjectAttachment = {
  readonly subjectId: string;
  /** The expenses named. */
  readonly entries: number;
  /** Those it changed: the others were already as asked. */
  readonly changed: number;
};

/**
 * What a subject's deletion does to a rule that attaches it (#301): `deleted`, a rule that sets
 * nothing else (its merchant's "merchant is" rule among them), which would set nothing once it is
 * gone; `subject_dropped`, a rule that sets a merchant or a category too, which keeps them.
 */
export type SubjectRuleFate = "deleted" | "subject_dropped";

/** A rule that attaches a subject, as it was, and what the subject's deletion does to it. */
export type SubjectDeletionRule = { readonly rule: RuleSummary; readonly fate: SubjectRuleFate };

/**
 * What deleting a subject would do (#301), read before it: what keeps it (`children`, by path,
 * archived ones included, and `paybackLines`: none of either, and it may be deleted), and what goes
 * with it: the expenses it detaches (attached to it, not to its descendants: they keep their
 * category), its declined proposals, and the rules that attach it, in the order they are tried.
 */
export type SubjectDeletion = {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly children: ReadonlyArray<string>;
  readonly paybackLines: number;
  readonly expenses: number;
  readonly declined: number;
  readonly rules: ReadonlyArray<SubjectDeletionRule>;
  /** The accounts and merchants the rules' conditions name, to word them. */
  readonly names: Pick<RuleNames, "accounts" | "merchants">;
};

/** A subject just deleted: what went with it. */
export type SubjectDeleted = Omit<SubjectDeletion, "children" | "paybackLines">;

type SubjectRow = typeof subject.$inferSelect;

type AccountRow = {
  readonly id: string;
  readonly name: string;
  readonly institution: string | null;
  readonly kind: AccountKind;
  readonly currency: string;
  readonly mode: AccountMode;
  readonly openingBalanceMinor: number;
  readonly closedOn: string | null;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY = /^[A-Z]{3}$/;

function isDay(text: string): boolean {
  if (!DAY.test(text)) {
    return false;
  }

  const date = new Date(`${text}T00:00:00Z`);

  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

const money = (minor: number, currency: string): Money => ({ minor, currency });

const moneyElsewhere = (elsewhere: ReadonlyArray<readonly [string, number]>) =>
  elsewhere.map(([currency, minor]) => money(minor, currency));

type RefusedAbout = {
  readonly subjectId?: string;
  readonly accountId?: string;
  readonly entryId?: string;
};

const refusal = (reason: SubjectRefused["reason"], about: RefusedAbout = {}) =>
  new SubjectRefused({ reason, ...about });

const refused = (reason: SubjectRefused["reason"], about: RefusedAbout = {}) =>
  Result.fail(refusal(reason, about));

const comparable = (name: string) => name.trim().toLowerCase();

const parent = alias(category, "parent");

/** Every account of the user's, by name: a user has tens of them. */
const accountsOf = (transaction: UserTransaction): Promise<ReadonlyArray<AccountRow>> =>
  transaction
    .select({
      id: account.id,
      name: account.name,
      institution: institutionNameOf(account.institutionId),
      kind: account.kind,
      currency: account.currency,
      mode: account.mode,
      openingBalanceMinor: account.openingBalanceMinor,
      closedOn: account.closedOn,
    })
    .from(account)
    .orderBy(asc(account.name), asc(account.id));

const lineAccount = (row: AccountRow): LineAccount => ({
  id: row.id,
  name: row.name,
  institution: row.institution,
});

/** Each subject's accounts' ids: its linked accounts, and its loans (#295). */
type Links = {
  readonly accounts: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly loans: ReadonlyMap<string, ReadonlyArray<string>>;
};

function bySubject(
  rows: ReadonlyArray<{ readonly subjectId: string; readonly accountId: string }>,
): ReadonlyMap<string, ReadonlyArray<string>> {
  const links = new Map<string, Array<string>>();

  for (const row of rows) {
    const known = links.get(row.subjectId);

    if (known === undefined) {
      links.set(row.subjectId, [row.accountId]);
    } else {
      known.push(row.accountId);
    }
  }

  return links;
}

async function linksOf(transaction: UserTransaction): Promise<Links> {
  const accounts = await transaction
    .select({ subjectId: subjectAccount.subjectId, accountId: subjectAccount.accountId })
    .from(subjectAccount);

  const loans = await transaction
    .select({ subjectId: subjectLoan.subjectId, accountId: subjectLoan.accountId })
    .from(subjectLoan);

  return { accounts: bySubject(accounts), loans: bySubject(loans) };
}

const subjectRows = (transaction: UserTransaction): Promise<ReadonlyArray<SubjectRow>> =>
  transaction.select().from(subject);

/** A subject's row as the user set it up, with its accounts named. */
function recordOf(
  row: SubjectRow,
  rows: ReadonlyArray<SubjectRow>,
  accounts: ReadonlyMap<string, AccountRow>,
  links: Links,
): SubjectRecord {
  const loanIds = new Set(links.loans.get(row.id) ?? []);

  const named = (ids: Iterable<string>) =>
    [...ids]
      .flatMap((id) => {
        const found = accounts.get(id);

        return found === undefined ? [] : [found];
      })
      .toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .map(lineAccount);

  return {
    id: row.id,
    name: row.name,
    parentId: row.parentId,
    parentName: rows.find((each) => each.id === row.parentId)?.name ?? null,
    archived: row.archivedAt !== null,
    value:
      row.estimatedValueMinor === null || row.valueCurrency === null
        ? null
        : money(row.estimatedValueMinor, row.valueCurrency),
    loans: named(loanIds),
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    payback: paybackSettingsOf(row),
    // A loan also ticked among the linked accounts, as before #295, is listed once, as a loan.
    accounts: named((links.accounts.get(row.id) ?? []).filter((id) => !loanIds.has(id))),
  };
}

/** The subjects named, as their tree reads them. */
const nodesOf = (rows: ReadonlyArray<SubjectRow>) =>
  rows.map((row) => ({ id: row.id, parentId: row.parentId, name: row.name }));

/** The first day of the earliest of `costs`, its month `YYYY-MM`; null with none. */
const firstMonthOf = (costs: ReadonlyArray<SubjectCost>) =>
  costs
    .reduce<string | null>(
      (first, cost) => (first === null || cost.happenedOn < first ? cost.happenedOn : first),
      null,
    )
    ?.slice(0, 7) ?? null;

/** The month `YYYY-MM` of the latest of `costs`; null with none. */
const lastMonthOf = (costs: ReadonlyArray<Pick<SubjectCost, "happenedOn">>) =>
  costs
    .reduce<string | null>(
      (last, cost) => (last === null || cost.happenedOn > last ? cost.happenedOn : last),
      null,
    )
    ?.slice(0, 7) ?? null;

const earlier = (a: string, b: string) => (a < b ? a : b);

/** A subject's figure in the list, as of `day`. */
function headlineOf(
  row: SubjectRow,
  counted: ReadonlyArray<SubjectCost>,
  currency: string,
  day: string,
): SubjectHeadline {
  if (row.startsOn !== null) {
    const sums = sumsOf(counted, currency);

    return {
      kind: "dated",
      startsOn: row.startsOn,
      endsOn: row.endsOn,
      total: money(sums.own, currency),
      elsewhere: moneyElsewhere(sums.elsewhere),
    };
  }

  const year = day.slice(0, 4);

  const sums = sumsOf(
    counted.filter((cost) => cost.happenedOn >= `${year}-01-01`),
    currency,
  );

  const months = monthsOf(`${year}-01`, day.slice(0, 7), firstMonthOf(counted)).length;

  return {
    kind: "monthly",
    year: Number(year),
    months,
    total: money(sums.own, currency),
    perMonth: months === 0 ? null : money(Math.round(sums.own / months), currency),
    elsewhere: moneyElsewhere(sums.elsewhere),
  };
}

async function listIn(
  transaction: UserTransaction,
  currency: string,
  day: string,
): Promise<SubjectList> {
  const rows = await subjectRows(transaction);
  const accounts = new Map((await accountsOf(transaction)).map((each) => [each.id, each]));
  const links = await linksOf(transaction);
  const costs = await costsIn(transaction, null, day);
  const paybacks = await subjectPaybacksIn(transaction, currency, day);
  const nodes = nodesOf(rows);
  const byId = new Map(rows.map((row) => [row.id, row]));

  return {
    currency,
    today: day,
    subjects: treeOrder(nodes).flatMap((node): ReadonlyArray<SubjectListed> => {
      const row = byId.get(node.id);

      if (row === undefined) {
        return [];
      }

      const counted = countedIn(costs, subtreeOf(nodes, row.id));

      return [
        {
          ...recordOf(row, rows, accounts, links),
          depth: node.depth,
          within: rows.filter((each) => each.parentId === row.id).length,
          headline: headlineOf(row, counted, currency, day),
          lastExpense: lastMonthOf(counted),
          payback: paybacks.get(row.id) ?? null,
        },
      ];
    }),
  };
}

/**
 * Each account's balance today: kept by its lines, or by the balances noted; a loan with a schedule
 * (#286), by what its schedule says is owed.
 */
async function balancesOf(
  transaction: UserTransaction,
  accounts: ReadonlyArray<AccountRow>,
  day: string,
): Promise<ReadonlyArray<SubjectAccountBalance>> {
  const ids = accounts.map((each) => each.id);

  if (ids.length === 0) {
    return [];
  }

  const counted = await transaction
    .select({
      accountId: statementLine.accountId,
      minor: sql<number>`coalesce(sum(${statementLine.amountMinor}), 0)::bigint`.mapWith(Number),
    })
    .from(statementLine)
    .where(
      and(
        inArray(statementLine.accountId, ids),
        eq(statementLine.state, "counted"),
        lte(statementLine.bookedOn, day),
      ),
    )
    .groupBy(statementLine.accountId);

  const noted = await transaction
    .select({
      accountId: accountBalance.accountId,
      day: accountBalance.day,
      minor: accountBalance.balanceMinor,
    })
    .from(accountBalance)
    .where(
      and(
        inArray(accountBalance.accountId, ids),
        eq(accountBalance.source, "noted"),
        lte(accountBalance.day, day),
      ),
    )
    .orderBy(asc(accountBalance.day));

  const schedules = await schedulesOf(transaction, ids);

  return accounts.map((each) => ({
    ...lineAccount(each),
    kind: each.kind,
    closedOn: each.closedOn,
    balance: money(
      balanceAt(
        each,
        counted.find((row) => row.accountId === each.id)?.minor ?? 0,
        noted.filter((row) => row.accountId === each.id),
        day,
        each.kind === "loan" ? (schedules.get(each.id) ?? []) : [],
      ),
      each.currency,
    ),
  }));
}

/** The expenses `entryIds` as a subject's page lists them, each at its `net`, in that order. */
async function expensesOf(
  transaction: UserTransaction,
  entryIds: ReadonlyArray<string>,
  netOf: (entryId: string) => Money,
): Promise<ReadonlyArray<SubjectExpense>> {
  if (entryIds.length === 0) {
    return [];
  }

  const rows = await transaction
    .select({
      id: entry.id,
      happenedOn: entry.happenedOn,
      merchantId: entry.merchantId,
      categoryId: category.id,
      categoryName: category.name,
      categoryKind: category.kind,
      categoryIcon: category.icon,
      categoryColor: category.color,
      parentName: parent.name,
      parentColor: parent.color,
    })
    .from(entry)
    .innerJoin(category, eq(category.id, entry.categoryId))
    .leftJoin(parent, eq(parent.id, category.parentId))
    .where(inArray(entry.id, [...entryIds]));

  const payments = await transaction
    .select({
      entryId: entryPart.entryId,
      label: statementLine.label,
      counterpartyName: statementLine.counterpartyName,
    })
    .from(entryPart)
    .innerJoin(statementLine, eq(statementLine.id, entryPart.lineId))
    .where(and(inArray(entryPart.entryId, [...entryIds]), eq(entryPart.role, "payment")))
    .orderBy(asc(statementLine.bookedOn), asc(statementLine.id));

  const firstPayment = new Map<string, (typeof payments)[number]>();

  for (const payment of payments) {
    if (!firstPayment.has(payment.entryId)) {
      firstPayment.set(payment.entryId, payment);
    }
  }

  const keyOf = new Map(
    [...firstPayment].map(([entryId, payment]) => [
      entryId,
      merchantKey(payment.label, payment.counterpartyName),
    ]),
  );

  const keys = [...new Set([...keyOf.values()].flatMap((key) => (key === null ? [] : [key])))];

  const aliases =
    keys.length === 0
      ? []
      : await transaction
          .select({ alias: merchantAlias.alias, merchantId: merchantAlias.merchantId })
          .from(merchantAlias)
          .where(inArray(merchantAlias.alias, keys));

  const merchantIds = [
    ...new Set([
      ...rows.flatMap((row) => (row.merchantId === null ? [] : [row.merchantId])),
      ...aliases.map((each) => each.merchantId),
    ]),
  ];

  const merchants = new Map(
    (merchantIds.length === 0
      ? []
      : await transaction
          .select({ id: merchant.id, name: merchant.name, intermediary: merchant.isIntermediary })
          .from(merchant)
          .where(inArray(merchant.id, merchantIds))
    ).map((each) => [each.id, each]),
  );

  const byAlias = new Map(aliases.map((each) => [each.alias, each.merchantId]));

  return entryIds.flatMap((entryId): ReadonlyArray<SubjectExpense> => {
    const row = rows.find((each) => each.id === entryId);

    if (row === undefined) {
      return [];
    }

    // Its own merchant when it is no intermediary, else its line's, as the month names it.
    const own = row.merchantId === null ? undefined : merchants.get(row.merchantId);
    const key = keyOf.get(entryId) ?? null;
    const named = key === null ? undefined : merchants.get(byAlias.get(key) ?? "");
    const chosen = own !== undefined && !own.intermediary ? own : (named ?? own);

    return [
      {
        entryId,
        happenedOn: row.happenedOn,
        merchant: chosen?.name ?? null,
        label: firstPayment.get(entryId)?.label ?? "",
        category: lineCategoryOf({
          id: row.categoryId,
          name: row.categoryName,
          kind: row.categoryKind,
          icon: row.categoryIcon,
          color: row.categoryColor,
          parentName: row.parentName,
          parentColor: row.parentColor,
        }),
        net: netOf(entryId),
      },
    ];
  });
}

/** The proposals of a subject with dates (`SubjectDetail.proposals`). */
async function proposalsOf(
  transaction: UserTransaction,
  row: SubjectRow & { readonly startsOn: string },
  subtree: ReadonlySet<string>,
  day: string,
): Promise<NonNullable<SubjectDetail["proposals"]>> {
  const until = row.endsOn === null ? day : earlier(row.endsOn, day);

  // An expense of nothing, a loan's instalment of capital alone (#286), is proposed for no subject.
  const where = and(
    eq(entry.kind, "expense"),
    gte(entry.happenedOn, row.startsOn),
    lte(entry.happenedOn, until),
    sql`exists (select 1 from entry_part p where p.entry_id = ${entry.id} and p.amount_minor > 0)`,
    notExists(
      transaction
        .select({ one: sql`1` })
        .from(entrySubject)
        .where(
          and(eq(entrySubject.entryId, entry.id), inArray(entrySubject.subjectId, [...subtree])),
        ),
    ),
    notExists(
      transaction
        .select({ one: sql`1` })
        .from(subjectEntryRefused)
        .where(
          and(eq(subjectEntryRefused.entryId, entry.id), eq(subjectEntryRefused.subjectId, row.id)),
        ),
    ),
  );

  const nets = await transaction
    .select({
      entryId: entry.id,
      happenedOn: entry.happenedOn,
      currency: account.currency,
      minor:
        sql<number>`sum(case when ${entryPart.role} = 'payment' then ${entryPart.amountMinor} else -${entryPart.amountMinor} end)::bigint`.mapWith(
          Number,
        ),
    })
    .from(entry)
    .innerJoin(entryPart, eq(entryPart.entryId, entry.id))
    .innerJoin(statementLine, eq(statementLine.id, entryPart.lineId))
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .where(where)
    .groupBy(entry.id, entry.happenedOn, account.currency)
    .orderBy(asc(entry.happenedOn), asc(entry.id))
    .limit(SUBJECT_PROPOSALS_SHOWN);

  const [counted] = await transaction.select({ entries: count() }).from(entry).where(where);
  const shown = [...new Set(nets.map((each) => each.entryId))];

  const netOf = (entryId: string) => {
    const found = nets.find((each) => each.entryId === entryId);

    return money(found?.minor ?? 0, found?.currency ?? "");
  };

  return {
    expenses: await expensesOf(transaction, shown, netOf),
    more: Math.max(0, (counted?.entries ?? 0) - shown.length),
  };
}

/** The days a period counts, as of `day`. */
function periodOf(
  period: SubjectPeriod,
  day: string,
): Result.Result<SubjectDetail["period"], SubjectRefused> {
  if (period === "all") {
    return Result.succeed({ kind: "all", from: null, to: day });
  }

  const { year } = period;

  if (!Number.isInteger(year) || year < 1900 || year > 9999) {
    return refused("period");
  }

  return Result.succeed({
    kind: "year",
    year,
    from: `${year}-01-01`,
    to: earlier(`${year}-12-31`, day),
  });
}

async function showIn(
  transaction: UserTransaction,
  subjectId: string,
  currency: string,
  period: SubjectDetail["period"],
  day: string,
): Promise<Result.Result<SubjectDetail, SubjectNotFound>> {
  const rows = await subjectRows(transaction);
  const row = isId(subjectId) ? rows.find((each) => each.id === subjectId) : undefined;

  if (row === undefined) {
    return Result.fail(new SubjectNotFound({ subjectId }));
  }

  const nodes = nodesOf(rows);
  const subtree = subtreeOf(nodes, row.id);
  const accountRows = await accountsOf(transaction);
  const accounts = new Map(accountRows.map((each) => [each.id, each]));
  const record = recordOf(row, rows, accounts, await linksOf(transaction));
  const counted = countedIn(await costsIn(transaction, [...subtree], day), subtree);

  const inPeriod = counted.filter(
    (cost) =>
      (period.from === null || cost.happenedOn >= period.from) && cost.happenedOn <= period.to,
  );

  const sums = sumsOf(inPeriod, currency);
  const own = inPeriod.filter((cost) => cost.currency === currency);

  const months = monthsOf(
    period.from?.slice(0, 7) ?? null,
    earlier(period.to.slice(0, 7), day.slice(0, 7)),
    firstMonthOf(counted),
  ).map((month) => ({
    month,
    spent: money(
      own.reduce((sum, cost) => (cost.happenedOn.startsWith(month) ? sum + cost.minor : sum), 0),
      currency,
    ),
  }));

  const byCategory = new Map<string, number>();

  for (const cost of own) {
    byCategory.set(cost.categoryId, (byCategory.get(cost.categoryId) ?? 0) + cost.minor);
  }

  const categoryIds = [...byCategory.keys()];

  const categoryRows =
    categoryIds.length === 0
      ? []
      : await transaction
          .select({
            id: category.id,
            name: category.name,
            kind: category.kind,
            icon: category.icon,
            color: category.color,
            parentName: parent.name,
            parentColor: parent.color,
          })
          .from(category)
          .leftJoin(parent, eq(parent.id, category.parentId))
          .where(inArray(category.id, categoryIds));

  const categories = categoryRows
    .map((each) => ({
      category: lineCategoryOf(each),
      spent: money(byCategory.get(each.id) ?? 0, currency),
    }))
    .filter((each) => each.spent.minor !== 0)
    .toSorted(
      (a, b) => b.spent.minor - a.spent.minor || a.category.name.localeCompare(b.category.name),
    );

  const children = treeOrder(nodes).flatMap((node) => {
    const child = rows.find((each) => each.id === node.id);

    if (child === undefined || child.parentId !== row.id) {
      return [];
    }

    const childSubtree = subtreeOf(nodes, child.id);
    const childSums = sumsOf(countedIn(inPeriod, childSubtree), currency);

    return [
      {
        id: child.id,
        name: child.name,
        archived: child.archivedAt !== null,
        total: money(childSums.own, currency),
        elsewhere: moneyElsewhere(childSums.elsewhere),
        lastExpense: lastMonthOf(countedIn(counted, childSubtree)),
      },
    ];
  });

  // Attached to the subject itself and to none of its descendants: an expense on the group and on
  // one of its subjects is that subject's, which the group counts once.
  const itselfOnly = sumsOf(
    inPeriod.filter((cost) => cost.subjectIds.every((id) => id === row.id || !subtree.has(id))),
    currency,
  );

  // Its loans, then its other linked accounts: each account once (#295).
  const balances = await balancesOf(
    transaction,
    [...record.loans, ...record.accounts].flatMap((each) => {
      const found = accounts.get(each.id);

      return found === undefined ? [] : [found];
    }),
    day,
  );

  const loans = balances.filter((each) => record.loans.some((loan) => loan.id === each.id));

  const newestFirst = [...new Set(inPeriod.toReversed().map((cost) => cost.entryId))];

  const netOf = (entryId: string) => {
    const found = inPeriod.find((cost) => cost.entryId === entryId);

    return money(found?.minor ?? 0, found?.currency ?? currency);
  };

  const latest = await expensesOf(transaction, newestFirst.slice(0, SUBJECT_EXPENSES_SHOWN), netOf);
  const rules = await subjectRulesIn(transaction, row.id);
  const figures = (await subjectPaybacksIn(transaction, currency, day)).get(row.id);

  const payback =
    figures === undefined
      ? null
      : {
          ...figures,
          lines: await paybackLinesIn(transaction, row.id),
          through: await paybackThroughIn(transaction, nodes, row.id, currency),
          candidates: await paybackCandidatesIn(
            transaction,
            figures.from,
            await candidatesFromIn(transaction, row, nodes, day),
            currency,
            day,
          ),
        };

  return Result.succeed({
    ...record,
    currency,
    today: day,
    period,
    total: money(sums.own, currency),
    elsewhere: moneyElsewhere(sums.elsewhere),
    months,
    categories,
    accounts: balances.filter((each) => record.accounts.some((link) => link.id === each.id)),
    loans,
    ...debtOf(record.value, loans),
    children,
    itself: {
      total: money(itselfOnly.own, currency),
      elsewhere: moneyElsewhere(itselfOnly.elsewhere),
    },
    lastExpense: lastMonthOf(counted),
    expenses: { latest, count: newestFirst.length },
    proposals:
      row.startsOn === null
        ? null
        : await proposalsOf(transaction, { ...row, startsOn: row.startsOn }, subtree, day),
    merchants: rules.merchants.map((each) => ({ id: each.id, name: each.name })),
    otherRules: rules.others,
    payback,
  });
}

/**
 * What is owed on a subject across its loans (#295), and what its owner owns in it, per currency,
 * never converted: the value's currency first, then the others by code. What is owed is the loans'
 * balances today (read from a loan's schedule when it has one, #286), negative, turned around. What
 * is owned is the value less what is owed in its currency, and in another currency what is owed
 * there, negative; none without a value. A value without a loan is owned whole.
 */
export function debtOf(
  value: Money | null,
  loans: ReadonlyArray<{ readonly balance: Money }>,
): SubjectDebt {
  const owed = new Map<string, number>();

  for (const loan of loans) {
    owed.set(loan.balance.currency, (owed.get(loan.balance.currency) ?? 0) - loan.balance.minor);
  }

  const currencies = [
    ...new Set([...(value === null ? [] : [value.currency]), ...[...owed.keys()].toSorted()]),
  ];

  return {
    owed: currencies.flatMap((currency) => {
      const minor = owed.get(currency);

      return minor === undefined ? [] : [money(minor, currency)];
    }),
    owned:
      value === null
        ? []
        : currencies.map((currency) =>
            money(
              (currency === value.currency ? value.minor : 0) - (owed.get(currency) ?? 0),
              currency,
            ),
          ),
  };
}

/** What a subject's settings are once `edit` changed `row`'s (or a new one's, with no row). */
type Settings = {
  readonly name: string;
  readonly parentId: string | null;
  readonly valueMinor: number | null;
  readonly valueCurrency: string | null;
  readonly startsOn: string | null;
  readonly endsOn: string | null;
  readonly paybackFrom: string | null;
  readonly paybackAskedOn: string | null;
  readonly paybackSettledOn: string | null;
};

type SettingsProblem = SubjectRefused | SubjectNameTaken;

/** The fields of a subject's input or edit, as `givenOf` names those given. */
type Given = keyof Settings | "accountIds" | "loanAccountIds";

/**
 * What is wrong with `settings` for the subject `id` (null for a new one), against the user's
 * subjects and accounts; null when nothing. `changed` says which fields were given: those left out
 * stay as they were, and were checked when set. `newLoans` are the loans it did not have: a loan
 * it keeps stays, whatever its account became since.
 */
function problemOf(
  settings: Settings,
  id: string | null,
  changed: ReadonlySet<Given>,
  rows: ReadonlyArray<SubjectRow>,
  accounts: ReadonlyMap<string, AccountRow>,
  accountIds: ReadonlyArray<string>,
  newLoans: ReadonlyArray<string>,
): SettingsProblem | null {
  const name = settings.name.trim();

  if (
    changed.has("name") &&
    (name === "" || name.length > MAX_SUBJECT_NAME || name.includes(">"))
  ) {
    return refusal("name");
  }

  if (changed.has("parentId") && settings.parentId !== null) {
    const parentRow = isId(settings.parentId)
      ? rows.find((each) => each.id === settings.parentId)
      : undefined;

    if (parentRow === undefined) {
      return refusal("parent_missing", { subjectId: settings.parentId });
    }

    if (id !== null && makesCycle(nodesOf(rows), id, parentRow.id)) {
      return refusal("cycle", { subjectId: parentRow.id });
    }

    if (parentRow.archivedAt !== null) {
      return refusal("parent_archived", { subjectId: parentRow.id });
    }
  }

  if (changed.has("name") || changed.has("parentId")) {
    const taken = rows.some(
      (each) =>
        each.id !== id &&
        each.parentId === settings.parentId &&
        comparable(each.name) === comparable(name),
    );

    if (taken) {
      return new SubjectNameTaken({ name });
    }
  }

  if (changed.has("valueMinor") || changed.has("valueCurrency")) {
    const { valueMinor, valueCurrency } = settings;

    if (
      (valueMinor === null) !== (valueCurrency === null) ||
      (valueMinor !== null && (!Number.isSafeInteger(valueMinor) || valueMinor < 0)) ||
      (valueCurrency !== null && !CURRENCY.test(valueCurrency))
    ) {
      return refusal("value");
    }
  }

  const notALoan = newLoans.find((each) => accounts.get(each)?.kind !== "loan");

  if (changed.has("loanAccountIds") && notALoan !== undefined) {
    return refusal("loan", { accountId: notALoan });
  }

  if (changed.has("startsOn") || changed.has("endsOn")) {
    const { startsOn, endsOn } = settings;

    if (
      (startsOn !== null && !isDay(startsOn)) ||
      (endsOn !== null && !isDay(endsOn)) ||
      (endsOn !== null && (startsOn === null || endsOn < startsOn))
    ) {
      return refusal("dates");
    }
  }

  if (
    changed.has("paybackFrom") ||
    changed.has("paybackAskedOn") ||
    changed.has("paybackSettledOn")
  ) {
    const from = settings.paybackFrom?.trim() ?? null;
    const days = [settings.paybackAskedOn, settings.paybackSettledOn];

    if (
      (from !== null && (from === "" || from.length > MAX_PAYBACK_FROM)) ||
      days.some((each) => each !== null && (!isDay(each) || from === null))
    ) {
      return refusal("payback");
    }
  }

  const foreign = accountIds.find((each) => !accounts.has(each));

  if (changed.has("accountIds") && foreign !== undefined) {
    return refusal("account", { accountId: foreign });
  }

  return null;
}

/** The fields of an edit or an input that were given. */
function givenOf(edit: SubjectEdit): ReadonlySet<Given> {
  const given = new Set<Given>();

  for (const field of [
    "name",
    "parentId",
    "valueMinor",
    "valueCurrency",
    "loanAccountIds",
    "startsOn",
    "endsOn",
    "paybackFrom",
    "paybackAskedOn",
    "paybackSettledOn",
    "accountIds",
  ] as const) {
    if (edit[field] !== undefined) {
      given.add(field);
    }
  }

  return given;
}

/**
 * Writes the subject's linked accounts and its loans, each list given replacing the one before. An
 * account is a loan of the subject or linked to it, never both (#295): a loan leaves its links,
 * which a link made before #295 beside its loan does too at the subject's next write of either.
 */
async function writeLinks(
  transaction: UserTransaction,
  owner: string,
  subjectId: string,
  accountIds: ReadonlyArray<string> | undefined,
  loanAccountIds: ReadonlyArray<string> | undefined,
): Promise<void> {
  if (loanAccountIds !== undefined) {
    await transaction.delete(subjectLoan).where(eq(subjectLoan.subjectId, subjectId));

    const distinct = [...new Set(loanAccountIds)];

    if (distinct.length > 0) {
      await transaction
        .insert(subjectLoan)
        .values(distinct.map((accountId) => ({ userId: owner, subjectId, accountId })));
    }
  }

  if (accountIds !== undefined) {
    await transaction.delete(subjectAccount).where(eq(subjectAccount.subjectId, subjectId));

    const distinct = [...new Set(accountIds)];

    if (distinct.length > 0) {
      await transaction
        .insert(subjectAccount)
        .values(distinct.map((accountId) => ({ userId: owner, subjectId, accountId })));
    }
  }

  if (accountIds !== undefined || loanAccountIds !== undefined) {
    await transaction
      .delete(subjectAccount)
      .where(
        and(
          eq(subjectAccount.subjectId, subjectId),
          inArray(
            subjectAccount.accountId,
            transaction
              .select({ accountId: subjectLoan.accountId })
              .from(subjectLoan)
              .where(eq(subjectLoan.subjectId, subjectId)),
          ),
        ),
      );
  }
}

/** The subject just written, as the user set it up. */
async function recordIn(transaction: UserTransaction, subjectId: string): Promise<SubjectRecord> {
  const rows = await subjectRows(transaction);
  const row = rows.find((each) => each.id === subjectId);

  if (row === undefined) {
    throw new Error("The subject just written could not be read back.");
  }

  const accounts = new Map((await accountsOf(transaction)).map((each) => [each.id, each]));

  return recordOf(row, rows, accounts, await linksOf(transaction));
}

type MerchantsProblem = MerchantNotFound | TooManyRules;

type CreateProblem = SettingsProblem | MerchantsProblem;

async function createIn(
  transaction: UserTransaction,
  owner: string,
  input: SubjectInput,
): Promise<Result.Result<SubjectSaved, CreateProblem>> {
  const merchantIds = input.merchantIds ?? [];

  // Its merchants' past expenses are attached in the categories' turn, which a split takes: taken
  // before the subjects' turn, by every change that takes both.
  if (merchantIds.length > 0) {
    await takeCategoryTurn(transaction, owner);
  }

  await takeSubjectTurn(transaction, owner);

  const rows = await subjectRows(transaction);
  const accounts = new Map((await accountsOf(transaction)).map((each) => [each.id, each]));

  const settings: Settings = {
    name: input.name,
    parentId: input.parentId ?? null,
    valueMinor: input.valueMinor ?? null,
    valueCurrency: input.valueCurrency ?? null,
    startsOn: input.startsOn ?? null,
    endsOn: input.endsOn ?? null,
    paybackFrom: input.paybackFrom ?? null,
    paybackAskedOn: input.paybackAskedOn ?? null,
    paybackSettledOn: input.paybackSettledOn ?? null,
  };

  // Everything is checked for a new subject, the name above all.
  const problem = problemOf(
    settings,
    null,
    new Set([...givenOf(input), "name", "parentId"]),
    rows,
    accounts,
    input.accountIds ?? [],
    input.loanAccountIds ?? [],
  );

  if (problem !== null) {
    return Result.fail(problem);
  }

  if (rows.length >= MAX_SUBJECTS) {
    return refused("too_many");
  }

  const merchantsChecked = await subjectMerchantsProblemIn(transaction, null, merchantIds);

  if (Result.isFailure(merchantsChecked)) {
    return Result.fail(merchantsChecked.failure);
  }

  const [made] = await transaction
    .insert(subject)
    .values({
      userId: owner,
      name: settings.name.trim(),
      parentId: settings.parentId,
      estimatedValueMinor: settings.valueMinor,
      valueCurrency: settings.valueCurrency,
      startsOn: settings.startsOn,
      endsOn: settings.endsOn,
      paybackFrom: settings.paybackFrom?.trim() ?? null,
      paybackAskedOn: settings.paybackAskedOn,
      paybackSettledOn: settings.paybackSettledOn,
    })
    .returning({ id: subject.id });

  if (made === undefined) {
    throw new Error("The insert returned no row.");
  }

  await writeLinks(transaction, owner, made.id, input.accountIds, input.loanAccountIds);

  const attached =
    merchantIds.length === 0
      ? 0
      : await setSubjectMerchantsIn(
          transaction,
          owner,
          made.id,
          merchantIds,
          input.attachPast === true,
        );

  return Result.succeed({ ...(await recordIn(transaction, made.id)), attached });
}

async function editIn(
  transaction: UserTransaction,
  owner: string,
  subjectId: string,
  edit: SubjectEdit,
): Promise<Result.Result<SubjectSaved, SubjectNotFound | SettingsProblem | MerchantsProblem>> {
  if (edit.merchantIds !== undefined) {
    await takeCategoryTurn(transaction, owner);
  }

  await takeSubjectTurn(transaction, owner);

  const rows = await subjectRows(transaction);
  const row = isId(subjectId) ? rows.find((each) => each.id === subjectId) : undefined;

  if (row === undefined) {
    return Result.fail(new SubjectNotFound({ subjectId }));
  }

  const accounts = new Map((await accountsOf(transaction)).map((each) => [each.id, each]));

  const settings: Settings = {
    name: edit.name ?? row.name,
    parentId: edit.parentId === undefined ? row.parentId : edit.parentId,
    valueMinor: edit.valueMinor === undefined ? row.estimatedValueMinor : edit.valueMinor,
    valueCurrency: edit.valueCurrency === undefined ? row.valueCurrency : edit.valueCurrency,
    startsOn: edit.startsOn === undefined ? row.startsOn : edit.startsOn,
    endsOn: edit.endsOn === undefined ? row.endsOn : edit.endsOn,
    paybackFrom: edit.paybackFrom === undefined ? row.paybackFrom : edit.paybackFrom,
    // Turning the option off clears both days, unless the edit gives one (refused then).
    paybackAskedOn:
      edit.paybackAskedOn === undefined
        ? edit.paybackFrom === null
          ? null
          : row.paybackAskedOn
        : edit.paybackAskedOn,
    paybackSettledOn:
      edit.paybackSettledOn === undefined
        ? edit.paybackFrom === null
          ? null
          : row.paybackSettledOn
        : edit.paybackSettledOn,
  };

  const given = new Set(givenOf(edit));

  // A parent or a loan kept as it is stays, archived or changed since or not: only new loans are
  // checked.
  if (settings.parentId === row.parentId) {
    given.delete("parentId");
  }

  const loansBefore = new Set((await linksOf(transaction)).loans.get(row.id) ?? []);

  const problem = problemOf(
    settings,
    row.id,
    given,
    rows,
    accounts,
    edit.accountIds ?? [],
    (edit.loanAccountIds ?? []).filter((each) => !loansBefore.has(each)),
  );

  if (problem !== null) {
    return Result.fail(problem);
  }

  // The lines that pay it back are detached first: they would be no income nor anything else.
  if (
    row.paybackFrom !== null &&
    settings.paybackFrom === null &&
    (await hasPaybackLinesIn(transaction, row.id))
  ) {
    return refused("payback_lines", { subjectId: row.id });
  }

  // An archived subject gets no expense: no merchant is added to it, though one may go.
  const archived = edit.archived ?? row.archivedAt !== null;

  if (edit.merchantIds !== undefined) {
    const checked = await subjectMerchantsProblemIn(transaction, row.id, edit.merchantIds);

    if (Result.isFailure(checked)) {
      return Result.fail(checked.failure);
    }

    if (archived && checked.success.length > 0) {
      return refused("archived", { subjectId: row.id });
    }
  }

  await transaction
    .update(subject)
    .set({
      name: settings.name.trim(),
      parentId: settings.parentId,
      estimatedValueMinor: settings.valueMinor,
      valueCurrency: settings.valueCurrency,
      startsOn: settings.startsOn,
      endsOn: settings.endsOn,
      paybackFrom: settings.paybackFrom?.trim() ?? null,
      paybackAskedOn: settings.paybackAskedOn,
      paybackSettledOn: settings.paybackSettledOn,
      archivedAt:
        edit.archived === undefined
          ? row.archivedAt
          : edit.archived
            ? (row.archivedAt ?? new Date())
            : null,
    })
    .where(eq(subject.id, row.id));

  await writeLinks(transaction, owner, row.id, edit.accountIds, edit.loanAccountIds);

  const attached =
    edit.merchantIds === undefined
      ? 0
      : await setSubjectMerchantsIn(
          transaction,
          owner,
          row.id,
          edit.merchantIds,
          // Nor the past of the merchants it keeps.
          edit.attachPast === true && !archived,
        );

  return Result.succeed({ ...(await recordIn(transaction, row.id)), attached });
}

type AttachProblem = SubjectNotFound | SubjectRefused | EntryNotFound;

/**
 * The subject and the expenses an attachment names, or why they cannot be: `archived` refuses an
 * archived subject (`openOnly`), each entry must be an expense of the user's.
 */
async function attachable(
  transaction: UserTransaction,
  subjectId: string,
  entryIds: ReadonlyArray<string>,
  openOnly: boolean,
): Promise<Result.Result<ReadonlyArray<string>, AttachProblem>> {
  if (entryIds.length > MAX_ATTACHED) {
    return refused("entries");
  }

  const [found] = isId(subjectId)
    ? await transaction
        .select({ id: subject.id, archivedAt: subject.archivedAt })
        .from(subject)
        .where(eq(subject.id, subjectId))
    : [];

  if (found === undefined) {
    return Result.fail(new SubjectNotFound({ subjectId }));
  }

  if (openOnly && found.archivedAt !== null) {
    return refused("archived", { subjectId });
  }

  const distinct = [...new Set(entryIds)];
  const invalid = distinct.find((each) => !isId(each));

  if (invalid !== undefined) {
    return Result.fail(new EntryNotFound({ entryId: invalid }));
  }

  const entries =
    distinct.length === 0
      ? []
      : await transaction
          .select({ id: entry.id, kind: entry.kind })
          .from(entry)
          .where(inArray(entry.id, distinct));

  for (const entryId of distinct) {
    const kind = entries.find((each) => each.id === entryId)?.kind;

    if (kind === undefined) {
      return Result.fail(new EntryNotFound({ entryId }));
    }

    if (kind !== "expense") {
      return refused("not_an_expense", { entryId });
    }
  }

  return Result.succeed(distinct);
}

async function attachIn(
  transaction: UserTransaction,
  owner: string,
  subjectId: string,
  entryIds: ReadonlyArray<string>,
  remove: boolean,
): Promise<Result.Result<SubjectAttachment, AttachProblem>> {
  // A split remakes a line's expenses with their subjects in its own turn: the two take turns.
  await takeCategoryTurn(transaction, owner);

  // Taking an expense off an archived subject adds nothing to it: only an attachment is refused.
  const checked = await attachable(transaction, subjectId, entryIds, !remove);

  if (Result.isFailure(checked)) {
    return Result.fail(checked.failure);
  }

  const ids = checked.success;

  if (ids.length === 0) {
    return Result.succeed({ subjectId, entries: 0, changed: 0 });
  }

  const ofThese = and(eq(entrySubject.subjectId, subjectId), inArray(entrySubject.entryId, ids));

  if (remove) {
    const removed = await transaction
      .delete(entrySubject)
      .where(ofThese)
      .returning({ entryId: entrySubject.entryId });

    return Result.succeed({ subjectId, entries: ids.length, changed: removed.length });
  }

  const attached = await transaction
    .insert(entrySubject)
    .values(ids.map((entryId) => ({ userId: owner, entryId, subjectId })))
    .onConflictDoNothing()
    .returning({ entryId: entrySubject.entryId });

  // Attached by hand, an expense refused before is the subject's after all.
  await transaction
    .delete(subjectEntryRefused)
    .where(
      and(eq(subjectEntryRefused.subjectId, subjectId), inArray(subjectEntryRefused.entryId, ids)),
    );

  return Result.succeed({ subjectId, entries: ids.length, changed: attached.length });
}

async function refuseIn(
  transaction: UserTransaction,
  owner: string,
  subjectId: string,
  entryIds: ReadonlyArray<string>,
): Promise<Result.Result<SubjectAttachment, AttachProblem>> {
  const checked = await attachable(transaction, subjectId, entryIds, false);

  if (Result.isFailure(checked)) {
    return Result.fail(checked.failure);
  }

  const ids = checked.success;

  if (ids.length === 0) {
    return Result.succeed({ subjectId, entries: 0, changed: 0 });
  }

  const written = await transaction
    .insert(subjectEntryRefused)
    .values(ids.map((entryId) => ({ userId: owner, subjectId, entryId })))
    .onConflictDoNothing()
    .returning({ entryId: subjectEntryRefused.entryId });

  return Result.succeed({ subjectId, entries: ids.length, changed: written.length });
}

/** What a subject's deletion counts: its expenses, declined proposals and payback lines. */
type Named = {
  readonly expenses: number;
  readonly declined: number;
  readonly paybackLines: number;
};

/** How many expenses, declined proposals and payback lines name the subject `subjectId`. */
async function namingIn(transaction: UserTransaction, subjectId: string): Promise<Named> {
  const [expenses] = await transaction
    .select({ rows: count() })
    .from(entrySubject)
    .where(eq(entrySubject.subjectId, subjectId));

  const [declined] = await transaction
    .select({ rows: count() })
    .from(subjectEntryRefused)
    .where(eq(subjectEntryRefused.subjectId, subjectId));

  const [payback] = await transaction
    .select({ rows: count() })
    .from(subjectPayback)
    .where(eq(subjectPayback.subjectId, subjectId));

  return {
    expenses: expenses?.rows ?? 0,
    declined: declined?.rows ?? 0,
    paybackLines: payback?.rows ?? 0,
  };
}

/** What deleting the subject `subjectId` would do, read in the transaction that may delete it. */
async function deletionIn(
  transaction: UserTransaction,
  subjectId: string,
): Promise<Result.Result<SubjectDeletion, SubjectNotFound>> {
  const rows = await subjectRows(transaction);
  const row = isId(subjectId) ? rows.find((each) => each.id === subjectId) : undefined;

  if (row === undefined) {
    return Result.fail(new SubjectNotFound({ subjectId }));
  }

  const nodes = nodesOf(rows);
  const listed = await rulesIn(transaction);

  const rules = listed.rules.flatMap((each): ReadonlyArray<SubjectDeletionRule> => {
    if (each.subject?.id !== row.id) {
      return [];
    }

    // Alone, it would set nothing, which a rule's creation refuses (`nothing_set`).
    const alone = each.merchant === null && each.category === null;

    return [{ rule: each, fate: alone ? "deleted" : "subject_dropped" }];
  });

  const children = treeOrder(nodes).flatMap((node) =>
    node.parentId === row.id ? [pathOf(nodes, node.id)] : [],
  );

  return Result.succeed({
    id: row.id,
    name: row.name,
    path: pathOf(nodes, row.id),
    children,
    ...(await namingIn(transaction, row.id)),
    rules,
    names: { accounts: listed.accounts, merchants: listed.merchants },
  });
}

/**
 * Deletes a subject with nothing within it (#301), once both turns are taken, the categories' (an
 * attachment takes it) and the subjects' (a child's creation, a move and a payback take it), and
 * its row locked (a rule or an attachment naming it waits on its key), so that what was counted is
 * what goes. Its expenses, declined proposals and links go by their keys (`on delete cascade`), the
 * rules that set nothing else are deleted, the others lose it (`on delete set null`).
 */
async function deleteIn(
  transaction: UserTransaction,
  owner: string,
  subjectId: string,
): Promise<Result.Result<SubjectDeleted, SubjectNotFound | SubjectNotDeletable>> {
  await takeCategoryTurn(transaction, owner);
  await takeSubjectTurn(transaction, owner);

  if (isId(subjectId)) {
    await transaction
      .select({ id: subject.id })
      .from(subject)
      .where(eq(subject.id, subjectId))
      .for("update");
  }

  const read = await deletionIn(transaction, subjectId);

  if (Result.isFailure(read)) {
    return Result.fail(read.failure);
  }

  const { children, paybackLines, ...deleted } = read.success;

  if (children.length > 0 || paybackLines > 0) {
    return Result.fail(
      new SubjectNotDeletable({
        subjectId: deleted.id,
        name: deleted.name,
        path: deleted.path,
        children,
        paybackLines,
      }),
    );
  }

  const alone = deleted.rules.flatMap((each) => (each.fate === "deleted" ? [each.rule.id] : []));

  if (alone.length > 0) {
    await transaction.delete(rule).where(inArray(rule.id, alone));
  }

  await transaction.delete(subject).where(eq(subject.id, deleted.id));

  return Result.succeed(deleted);
}

/**
 * The user's subjects in tree order (each parent before its children, siblings by name, archived
 * ones marked), each with its options and its figure, in the user's `currency`: without dates, what
 * it cost this year and per month; with dates, its dates and what it cost in all.
 */
export const listSubjects = (owner: string, currency: string) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const day = yield* today;

    return yield* userData.transaction(owner, (transaction) => listIn(transaction, currency, day));
  });

/**
 * One subject's page, in the user's `currency`, for a year (the current one by default) or all
 * time: what it and its descendants cost (each expense once, by the day it happened, other
 * currencies apart), month by month, by category; its accounts and its loan with their balances
 * today, its value, its children, its latest expenses, and with dates the expenses of its period
 * proposed, never attached unasked. Fails with `SubjectNotFound`, or `SubjectRefused` (`period`) for
 * a year that is none.
 */
export const showSubject = (
  owner: string,
  subjectId: string,
  currency: string,
  period?: SubjectPeriod,
) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const day = yield* today;

    const days = yield* Effect.fromResult(
      periodOf(period ?? { year: Number(day.slice(0, 4)) }, day),
    );

    const shown = yield* userData.transaction(owner, (transaction) =>
      showIn(transaction, subjectId, currency, days, day),
    );

    return yield* Effect.fromResult(shown);
  });

/**
 * Makes a subject; with `merchantIds`, a rule "merchant is" per merchant attaches it, and with
 * `attachPast` their past expenses are attached in the same transaction (`attached` says how
 * many). Refused: a name empty, over 100 characters or holding `>` (`SubjectRefused` `name`), or a
 * sibling's already (`SubjectNameTaken`, any case); a parent missing or archived; a value without
 * its currency, or the other way; a loan that is none of the user's `loan` accounts; a linked
 * account that is none of the user's; an end before the start, or without one; `MAX_SUBJECTS`
 * reached; a merchant the user does not have (`MerchantNotFound`), `MAX_RULES` passed
 * (`TooManyRules`).
 */
export const createSubject = (owner: string, input: SubjectInput) =>
  Effect.gen(function* () {
    const userData = yield* UserData;

    const made = yield* userData.transaction(owner, (transaction) =>
      createIn(transaction, owner, input),
    );

    return yield* Effect.fromResult(made);
  });

/**
 * Changes a subject: each field left out stays as it is, `accountIds` replaces its links,
 * `merchantIds` its merchants (the rules of a merchant left out are deleted, what they attached
 * stays; `attachPast` attaches the past expenses of every merchant given, those it had too, a
 * declined pair aside), and `archived` archives or restores it
 * (it keeps its expenses; an archived subject can no longer be chosen as a parent nor get expenses,
 * nor a merchant: `SubjectRefused` `archived`). A move refuses a cycle (`SubjectRefused` `cycle`):
 * the new parent's ancestors are walked in the transaction that moves it. Refused otherwise as
 * `createSubject` refuses it, and `SubjectNotFound`.
 */
export const editSubject = (owner: string, subjectId: string, edit: SubjectEdit) =>
  Effect.gen(function* () {
    const userData = yield* UserData;

    const edited = yield* userData.transaction(owner, (transaction) =>
      editIn(transaction, owner, subjectId, edit),
    );

    return yield* Effect.fromResult(edited);
  });

/**
 * Attaches the expenses `entryIds` to a subject, or with `remove` takes them off it; confirming a
 * proposal is attaching it. Repeating it changes nothing. Attaching clears a refusal of the
 * expense for that subject. Refused: a subject missing (`SubjectNotFound`) or, for an attachment,
 * archived (`SubjectRefused` `archived`: an expense may still be taken off it), an entry missing (`EntryNotFound`) or an income (`not_an_expense`),
 * more than `MAX_ATTACHED` entries (`entries`); nothing is changed then.
 */
export const attachSubject = (
  owner: string,
  subjectId: string,
  entryIds: ReadonlyArray<string>,
  options: { readonly remove?: boolean } = {},
) =>
  Effect.gen(function* () {
    const userData = yield* UserData;

    const done = yield* userData.transaction(owner, (transaction) =>
      attachIn(transaction, owner, subjectId, entryIds, options.remove === true),
    );

    return yield* Effect.fromResult(done);
  });

/**
 * The user declines the proposals `entryIds` of a subject with dates: they are never proposed for
 * it again, until one is attached by hand. Repeating it changes nothing. Refused as
 * `attachSubject` refuses it, an archived subject aside.
 */
export const refuseProposals = (
  owner: string,
  subjectId: string,
  entryIds: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const userData = yield* UserData;

    const done = yield* userData.transaction(owner, (transaction) =>
      refuseIn(transaction, owner, subjectId, entryIds),
    );

    return yield* Effect.fromResult(done);
  });

/**
 * What deleting a subject would do (#301), as its page and the MCP door's `show` say it before: what
 * keeps it (the subjects within it, the lines that pay it back), the expenses it detaches, its
 * declined proposals, and each rule that attaches it with what becomes of it. Fails with
 * `SubjectNotFound`.
 */
export const subjectDeletion = (owner: string, subjectId: string) =>
  Effect.gen(function* () {
    const userData = yield* UserData;

    const read = yield* userData.transaction(owner, (transaction) =>
      deletionIn(transaction, subjectId),
    );

    return yield* Effect.fromResult(read);
  });

/**
 * Deletes a subject for good (#301): its name is free again. Its expenses lose it and keep their
 * category and classification; its declined proposals and its links to accounts go, the accounts
 * and its loan stay; the rules that set nothing but it are deleted, the others lose it and keep
 * their merchant and category. Refused, nothing changed then: `SubjectNotFound`, and
 * `SubjectNotDeletable` while a subject is within it (archived or not: delete or move it first)
 * or a line pays it back (detach it first). Archiving keeps it all instead.
 */
export const deleteSubject = (owner: string, subjectId: string) =>
  Effect.gen(function* () {
    const userData = yield* UserData;

    const deleted = yield* userData.transaction(owner, (transaction) =>
      deleteIn(transaction, owner, subjectId),
    );

    return yield* Effect.fromResult(deleted);
  });

/**
 * What the past expenses of the merchants `merchantIds` come to, before a subject is made from them
 * (`subjectId` null) or given them: those of one whole line each whose line's merchant is one of
 * them (its entry's, else its label's), and for a subject that exists, neither attached to it yet
 * nor declined for it, archived or not: what `attachPast` would attach, an archived subject once
 * restored. How many, and their cost in the user's
 * `currency`, others apart. Refused for a merchant the user does not have (`MerchantNotFound`).
 */
export const subjectMerchantsPreview = (
  owner: string,
  merchantIds: ReadonlyArray<string>,
  currency: string,
  subjectId: string | null = null,
) =>
  Effect.gen(function* () {
    const userData = yield* UserData;

    const read = yield* userData.transaction(
      owner,
      async (transaction): Promise<Result.Result<SubjectMerchantsPreview, MerchantNotFound>> => {
        // Only a merchant missing refuses a preview: the limit of rules is the save's.
        const missing = await unknownMerchantIn(transaction, merchantIds);

        if (missing !== null) {
          return Result.fail(missing);
        }

        // An id that is none is no subject of the user's: nothing of it is attached nor declined.
        const expenses = await merchantPastIn(
          transaction,
          subjectId !== null && isId(subjectId) ? subjectId : null,
          merchantIds,
        );

        const sums = sumsOf(
          expenses.map((each) => ({ currency: each.currency, minor: Math.abs(each.amountMinor) })),
          currency,
        );

        return Result.succeed({
          expenses: expenses.length,
          total: money(sums.own, currency),
          elsewhere: moneyElsewhere(sums.elsewhere),
        });
      },
    );

    return yield* Effect.fromResult(read);
  });

/** A subject as a name finds it. */
export type NamedSubject = {
  readonly id: string;
  readonly name: string;
  /** Its name with its ancestors', the top first: "House > Garden shed". */
  readonly path: string;
  readonly archived: boolean;
};

/** How many close paths a name that finds no subject gives. */
const CLOSE_NAMES = 5;

/** A name or a path as it is compared: its parts trimmed, in any case. */
const pathKey = (text: string) =>
  text
    .split(">")
    .map((part) => part.trim().replaceAll(/\s+/g, " ").toLowerCase())
    .join(" > ");

/**
 * The subject `name` gives, archived or not: the one of that path ("House > Garden shed", any case),
 * else the only one of that name. Fails with `SubjectNameAmbiguous` (several of that name, under
 * other parents) or `SubjectNameUnknown` (with the paths that contain it).
 */
export const subjectNamed = (owner: string, name: string) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const rows = yield* userData.transaction(owner, subjectRows);
    const nodes = nodesOf(rows);
    const key = pathKey(name);
    const archived = new Set(rows.flatMap((row) => (row.archivedAt === null ? [] : [row.id])));

    const named: ReadonlyArray<NamedSubject> = treeOrder(nodes).map((node) => ({
      id: node.id,
      name: node.name,
      path: pathOf(nodes, node.id),
      archived: archived.has(node.id),
    }));

    const byPath = named.find((each) => pathKey(each.path) === key);
    const byName = named.filter((each) => pathKey(each.name) === key);
    const [only] = byName;

    if (byPath !== undefined) {
      return byPath;
    }

    if (byName.length > 1) {
      return yield* Effect.fail(
        new SubjectNameAmbiguous({ name, matches: byName.map((each) => each.path) }),
      );
    }

    if (only !== undefined) {
      return only;
    }

    return yield* Effect.fail(
      new SubjectNameUnknown({
        name,
        close: named
          .flatMap((each) => (pathKey(each.path).includes(key) ? [each.path] : []))
          .slice(0, CLOSE_NAMES),
      }),
    );
  });

/** A condition on a line's entries: one is attached to any of `subjectIds` (`../lines`). */
export function attachedToAny(lineId: SQL, subjectIds: ReadonlyArray<string>): SQL {
  return subjectIds.length === 0
    ? sql`false`
    : sql`exists (select 1 from ${entryPart} p join ${entrySubject} s on s.entry_id = p.entry_id where p.line_id = ${lineId} and s.subject_id in (${sql.join(
        subjectIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )}))`;
}

/** Every subject of the user's, as their tree reads them (`../lines`, `../month`). */
export const subjectNodesIn = async (transaction: UserTransaction) =>
  (await subjectRows(transaction)).map((row) => ({
    id: row.id,
    parentId: row.parentId,
    name: row.name,
    archived: row.archivedAt !== null,
  }));
