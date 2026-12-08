import { ACCOUNT_GROUPS, groupOf } from "./account-values";
import type { AccountGroup, AccountKind, AccountMode } from "./account-values";
import { scheduledBalanceAt } from "./loans/schedule";
import type { ScheduleRow } from "./loans/schedule";
import { lookOf } from "./look";
import type { Look } from "./look";
import type { Money } from "./month";

// The dense pure logic of the accounts: balances at the end of a day, day by day and after each
// line, the groups and their totals per currency, and the check against a statement. Every figure
// is computed on read from these, never stored (docs/data-model.md, "Open choices").

/** A balance at the end of a day, in minor units of the account's currency. */
export type DayBalance = { readonly day: string; readonly minor: number };

/** The day `count` days after `day` (before, when negative), both `YYYY-MM-DD`. */
export function addDays(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00Z`);

  date.setUTCDate(date.getUTCDate() + count);

  return date.toISOString().slice(0, 10);
}

/** How many days run from `from` to `to`, both included: 1 for the same day. */
export function daysFrom(from: string, to: string): number {
  return (
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  );
}

/** The latest of balances (oldest first) on or before `day`, if any. */
function latestBy(balances: ReadonlyArray<DayBalance>, day: string): DayBalance | undefined {
  let latest: DayBalance | undefined;

  for (const balance of balances) {
    if (balance.day > day) {
      break;
    }

    latest = balance;
  }

  return latest;
}

/**
 * What an account holds at the end of `day`. A loan with a schedule (#286, `schedule`): what its
 * schedule says is owed, whatever its mode. Kept by its lines: the opening balance plus every
 * counted line booked up to that day (`countedMinor`). Kept by its balance: the latest balance
 * noted up to that day (`noted`, oldest first), or the opening balance before the first.
 */
export function balanceAt(
  account: { readonly mode: AccountMode; readonly openingBalanceMinor: number },
  countedMinor: number,
  noted: ReadonlyArray<DayBalance>,
  day: string,
  schedule: ReadonlyArray<ScheduleRow> = [],
): number {
  if (schedule.length > 0) {
    return scheduledBalanceAt(schedule, day);
  }

  if (account.mode === "lines") {
    return account.openingBalanceMinor + countedMinor;
  }

  return latestBy(noted, day)?.minor ?? account.openingBalanceMinor;
}

/**
 * The balance after each line, for lines given newest first (`./line-order`): `before` is the
 * balance before the oldest of them. The newest line's balance is that balance plus every line.
 */
export function balancesAfter(
  newestFirst: ReadonlyArray<{ readonly amountMinor: number }>,
  before: number,
): ReadonlyArray<number> {
  const after = Array.from({ length: newestFirst.length }, () => 0);
  let balance = before;

  for (let index = newestFirst.length - 1; index >= 0; index -= 1) {
    balance += newestFirst[index]?.amountMinor ?? 0;
    after[index] = balance;
  }

  return after;
}

/**
 * The balance at the end of every day from `from` to `to`, both included, with no gap: a day
 * without a line keeps the day before's balance, so a chart draws steps.
 *
 * - Kept by its lines: `before` is the balance at the end of the day before `from`, and `moves`
 *   the sum of the counted lines of each day that has some.
 * - Kept by its balance: each day is the latest balance noted up to it (`noted`, oldest first),
 *   or the opening balance before the first.
 * - A loan with a schedule (#286): what its schedule says is owed each day.
 */
export function dailyBalances(
  account: { readonly mode: AccountMode; readonly openingBalanceMinor: number },
  range: { readonly from: string; readonly to: string },
  before: number,
  moves: ReadonlyArray<DayBalance>,
  noted: ReadonlyArray<DayBalance>,
  schedule: ReadonlyArray<ScheduleRow> = [],
): ReadonlyArray<DayBalance> {
  const days = Math.max(daysFrom(range.from, range.to), 0);

  if (account.mode === "balance" || schedule.length > 0) {
    return Array.from({ length: days }, (_, index) => {
      const day = addDays(range.from, index);

      return { day, minor: balanceAt(account, 0, noted, day, schedule) };
    });
  }

  const moveOn = new Map<string, number>();

  for (const move of moves) {
    moveOn.set(move.day, (moveOn.get(move.day) ?? 0) + move.minor);
  }

  const balances: Array<DayBalance> = [];
  let balance = before;

  for (let index = 0; index < days; index += 1) {
    const day = addDays(range.from, index);

    balance += moveOn.get(day) ?? 0;
    balances.push({ day, minor: balance });
  }

  return balances;
}

/** One total per currency, never converted (docs/data-model.md, "Open choices"), by code. */
export function totalsByCurrency(amounts: ReadonlyArray<Money>): ReadonlyArray<Money> {
  const totals = new Map<string, number>();

  for (const amount of amounts) {
    totals.set(amount.currency, (totals.get(amount.currency) ?? 0) + amount.minor);
  }

  return [...totals]
    .map(([currency, minor]) => ({ minor, currency }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

/** What the grouping reads of an account. */
type Groupable = {
  readonly id: string;
  readonly name: string;
  readonly institution: string | null;
  readonly kind: AccountKind;
  readonly closedOn: string | null;
  readonly balance: Money;
};

export type Grouped<Account> = {
  /** Every group, in the page's order, even an empty one. */
  readonly groups: ReadonlyArray<{
    readonly group: AccountGroup;
    readonly accounts: ReadonlyArray<Account>;
    readonly totals: ReadonlyArray<Money>;
  }>;
  /** The closed accounts, apart and out of every total. */
  readonly closed: ReadonlyArray<Account>;
};

/** What a total counts of an account by default: its balance (#491 counts a value instead). */
const balanceOf = (account: Groupable): Money => account.balance;

const byName = (a: Groupable, b: Groupable) =>
  a.name.localeCompare(b.name) ||
  (a.institution ?? "").localeCompare(b.institution ?? "") ||
  a.id.localeCompare(b.id);

/**
 * The open accounts in their groups (docs/data-model.md, "Accounts"), by name within each, and
 * each group's totals per currency of what `counted` gives (their balances by default); the closed
 * accounts apart, out of the totals.
 */
export function groupAccounts<Account extends Groupable>(
  accounts: ReadonlyArray<Account>,
  counted: (account: Account) => Money = balanceOf,
): Grouped<Account> {
  const sorted = [...accounts].sort(byName);
  const open = sorted.filter((account) => account.closedOn === null);

  return {
    groups: ACCOUNT_GROUPS.map((group) => {
      const members = open.filter((account) => groupOf(account.kind) === group);

      return {
        group,
        accounts: members,
        totals: totalsByCurrency(members.map(counted)),
      };
    }),
    closed: sorted.filter((account) => account.closedOn !== null),
  };
}

/** What the grouping by bank reads of an account (#209): the institution it is at, if any. */
type AtInstitution = Groupable & {
  readonly institutionId: string | null;
  readonly institutionLook: Look | null;
};

/** An institution as its group is headed: its name and how it is shown. */
export type GroupInstitution = { readonly id: string; readonly name: string; readonly look: Look };

/** The open accounts at one institution, by name, and their totals per currency. */
export type InstitutionGroup<Account> = {
  /** Null for the accounts at none. */
  readonly institution: GroupInstitution | null;
  readonly accounts: ReadonlyArray<Account>;
  readonly totals: ReadonlyArray<Money>;
};

/** The institution an account is at, as its group is headed; null for none. */
function headingOf(account: AtInstitution): GroupInstitution | null {
  if (account.institutionId === null) {
    return null;
  }

  return {
    id: account.institutionId,
    name: account.institution ?? "",
    look: account.institutionLook ?? lookOf(null, null),
  };
}

/** Groups by their institution's name, then its id; the accounts at none last. */
function byInstitution(
  a: { readonly institution: GroupInstitution | null },
  b: { readonly institution: GroupInstitution | null },
): number {
  if (a.institution === null || b.institution === null) {
    return Number(a.institution === null) - Number(b.institution === null);
  }

  return (
    a.institution.name.localeCompare(b.institution.name) ||
    a.institution.id.localeCompare(b.institution.id)
  );
}

/**
 * The open accounts grouped by the institution they are at (#209), beside the groups by use: each
 * group's accounts by name, and its totals per currency, never converted, of every one of them, a
 * loan's debt included. The groups come by their institution's name, the accounts at none last. An
 * institution no open account is at has no group; closed accounts are left out, as they are of the
 * totals.
 */
export function groupByInstitution<Account extends AtInstitution>(
  accounts: ReadonlyArray<Account>,
  counted: (account: Account) => Money = balanceOf,
): ReadonlyArray<InstitutionGroup<Account>> {
  const open = [...accounts].sort(byName).filter((account) => account.closedOn === null);

  const groups = new Map<
    string | null,
    { readonly institution: GroupInstitution | null; readonly accounts: Array<Account> }
  >();

  for (const account of open) {
    const group = groups.get(account.institutionId);

    if (group === undefined) {
      groups.set(account.institutionId, { institution: headingOf(account), accounts: [account] });
    } else {
      group.accounts.push(account);
    }
  }

  return [...groups.values()].sort(byInstitution).map((group) => ({
    institution: group.institution,
    accounts: group.accounts,
    totals: totalsByCurrency(group.accounts.map(counted)),
  }));
}

/**
 * Whether a statement balance looks empty: some banks write 0.00 although the account is not
 * empty. A balance of exactly zero while the app's balance at the end of that same day is not zero
 * is taken as not given (docs/data-model.md, "account_balance"); any other balance is kept, a
 * true zero included.
 */
export function looksEmpty(statementMinor: number, appMinor: number): boolean {
  return statementMinor === 0 && appMinor !== 0;
}

/** The account's balance against its statement's, at the end of the statement's day. */
export type BalanceCheck = {
  readonly day: string;
  readonly statementMinor: number;
  readonly appMinor: number;
  /** What the app counts beyond the statement: negative when it counts less. */
  readonly differenceMinor: number;
  readonly agrees: boolean;
};

/**
 * A statement balance against the balance the app computes at the end of that same day
 * (docs/data-model.md, "account_balance"): the account page's check runs it on the latest
 * statement balance, and on each earlier one too, to show a past mismatch. Null without a
 * statement balance.
 */
export function balanceCheck(
  statement: DayBalance,
  appMinorOn: (day: string) => number,
): BalanceCheck;
export function balanceCheck(statement: null, appMinorOn: (day: string) => number): null;
export function balanceCheck(
  statement: DayBalance | null,
  appMinorOn: (day: string) => number,
): BalanceCheck | null {
  if (statement === null) {
    return null;
  }

  const appMinor = appMinorOn(statement.day);
  const differenceMinor = appMinor - statement.minor;

  return {
    day: statement.day,
    statementMinor: statement.minor,
    appMinor,
    differenceMinor,
    agrees: differenceMinor === 0,
  };
}
