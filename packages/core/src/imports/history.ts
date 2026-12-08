import { account, accountBalance, statementImport, statementLine } from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, desc, eq, gte, inArray, lt, lte, notInArray, sql } from "drizzle-orm";

import type { AccountKind, AccountMode } from "../account-values";
import { lastDayOf } from "../benchmarks";
import { localDay } from "../today";
import { selectSummaries, summaryOf } from "./rows";
import type { AccountImportedTo, ImportHistory, ImportMonth, ImportStatus } from "./summary";

// What the import screen shows first (#510): the files waiting, the months of those imported,
// and how far each account is imported. The MCP door's `imports` `list` says the same.

/** How many files waiting the screen lists at most: a handful at a time, in practice. */
const WAITING_LISTED = 50;

/** An import finished: imported, or undone since. The others wait for something. */
const FINISHED: ReadonlyArray<ImportStatus> = ["done", "undone"];

/** A finished import, as its month counts it. */
type FinishedFile = {
  readonly createdAt: string;
  readonly status: ImportStatus;
  readonly linesAdded: number;
};

/** The month a moment falls in, `YYYY-MM`, in the server's time zone, as `today` is. */
const monthOf = (instant: string) => localDay(new Date(instant)).slice(0, 7);

/** The finished files by month, newest first; an undone file is a file, its lines are gone. */
export function monthsOf(files: ReadonlyArray<FinishedFile>): ReadonlyArray<ImportMonth> {
  const months = new Map<string, { files: number; linesAdded: number }>();

  for (const file of files) {
    const month = monthOf(file.createdAt);
    const counted = months.get(month) ?? { files: 0, linesAdded: 0 };

    counted.files += 1;
    counted.linesAdded += file.status === "done" ? file.linesAdded : 0;
    months.set(month, counted);
  }

  return [...months]
    .map(([month, counted]) => ({ month, ...counted }))
    .toSorted((a, b) => b.month.localeCompare(a.month));
}

/** An account, with how far its statements go, as the month's figures read it (`../month-rows`). */
export type AccountReach = {
  readonly id: string;
  readonly name: string;
  readonly kind: AccountKind;
  readonly mode: AccountMode;
  readonly openedOn: string | null;
  readonly closedOn: string | null;
  /** The last day of its done imports. */
  readonly importedTo: string | null;
  /** The day of its latest statement balance. */
  readonly statementTo: string | null;
  /** Lines entered by hand and none imported (#235): it expects no file. */
  readonly keptByHand: boolean;
};

const later = (a: string | null, b: string | null) => {
  if (a === null || b === null) {
    return a ?? b;
  }

  return a > b ? a : b;
};

/** Where an account ranks in the column: behind, imported, then asking for nothing. */
function rankOf(each: AccountImportedTo): number {
  if (each.asks !== "statements") {
    return 2;
  }

  return each.behind ? 0 : 1;
}

/** Behind first, the oldest day first (none at all before any); then by name. */
function byUrgency(a: AccountImportedTo, b: AccountImportedTo): number {
  const ranked = rankOf(a) - rankOf(b);

  if (ranked !== 0) {
    return ranked;
  }

  const days = (a.importedTo ?? "").localeCompare(b.importedTo ?? "");

  return days === 0 || a.asks !== "statements" ? a.name.localeCompare(b.name) : days;
}

/**
 * How far each account is imported today, by the rule the Overview's status line counts with
 * (`../month`, `importStateOf`): an account kept by its lines and not by hand asks for its
 * statements up to today, or up to its closing day; the others ask for none. An account closed
 * before this month is left out; one closed in it and imported to its closing day is set apart.
 */
export function importedToOf(
  today: string,
  reach: ReadonlyArray<AccountReach>,
): Pick<ImportHistory, "accounts" | "closed"> {
  const first = `${today.slice(0, 7)}-01`;
  const accounts: Array<AccountImportedTo> = [];
  const closed: Array<{ name: string; closedOn: string }> = [];

  for (const each of reach) {
    if (each.closedOn !== null && each.closedOn < first) {
      continue;
    }

    const statements = each.mode === "lines" && !each.keptByHand;
    const importedTo = later(each.importedTo, each.statementTo);
    const due = each.closedOn !== null && each.closedOn < today ? each.closedOn : today;
    const behind = statements && (importedTo === null || importedTo < due);

    if (each.closedOn !== null && !behind) {
      closed.push({ name: each.name, closedOn: each.closedOn });

      continue;
    }

    let asks: AccountImportedTo["asks"] = "hand";

    if (statements) {
      asks = "statements";
    } else if (each.kind === "loan") {
      asks = "schedule";
    }

    accounts.push({ id: each.id, name: each.name, kind: each.kind, asks, importedTo, behind });
  }

  return {
    accounts: accounts.toSorted(byUrgency),
    closed: closed.toSorted((a, b) => a.name.localeCompare(b.name)),
  };
}

/** What the import screen shows first, read in one transaction. */
export async function readHistory(
  transaction: UserTransaction,
  today: string,
): Promise<ImportHistory> {
  const waiting = await selectSummaries(transaction)
    .where(notInArray(statementImport.status, [...FINISHED]))
    .orderBy(desc(statementImport.id))
    .limit(WAITING_LISTED);

  const finished = await transaction
    .select({
      createdAt: statementImport.createdAt,
      status: statementImport.status,
      linesAdded: statementImport.linesAdded,
    })
    .from(statementImport)
    .where(inArray(statementImport.status, [...FINISHED]));

  const accounts = await transaction
    .select({
      id: account.id,
      name: account.name,
      kind: account.kind,
      mode: account.mode,
      openedOn: account.openedOn,
      closedOn: account.closedOn,
    })
    .from(account);

  // As the month's figures read them (`../month-rows`).
  const imported = await transaction
    .select({
      accountId: statementImport.accountId,
      to: sql<string | null>`max(${statementImport.periodTo})::text`,
    })
    .from(statementImport)
    .where(eq(statementImport.status, "done"))
    .groupBy(statementImport.accountId);

  const statements = await transaction
    .select({
      accountId: accountBalance.accountId,
      to: sql<string | null>`max(${accountBalance.day})::text`,
    })
    .from(accountBalance)
    .where(
      and(
        eq(accountBalance.source, "statement"),
        lte(accountBalance.day, lastDayOf(today.slice(0, 7))),
      ),
    )
    .groupBy(accountBalance.accountId);

  const manual = await transaction
    .selectDistinct({ accountId: statementLine.accountId })
    .from(statementLine)
    .where(eq(statementLine.source, "manual"));

  const importedOf = new Map(imported.map((row) => [row.accountId, row.to]));
  const statementOf = new Map(statements.map((row) => [row.accountId, row.to]));
  const byHand = new Set(manual.map((row) => row.accountId));

  return {
    today,
    waiting: waiting.map(summaryOf),
    months: monthsOf(finished.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }))),
    ...importedToOf(
      today,
      accounts.map((each) => ({
        ...each,
        importedTo: importedOf.get(each.id) ?? null,
        statementTo: statementOf.get(each.id) ?? null,
        keptByHand: byHand.has(each.id) && !importedOf.has(each.id) && !statementOf.has(each.id),
      })),
    ),
  };
}

/** The first moment of a month, `YYYY-MM`, in the server's time zone. */
const startOf = (month: string) =>
  new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1);

/** The finished imports of a month (#510), newest first, from before the import `before`. */
export function selectMonth(transaction: UserTransaction, month: string, before: string | null) {
  const start = startOf(month);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 1);

  return selectSummaries(transaction)
    .where(
      and(
        inArray(statementImport.status, [...FINISHED]),
        gte(statementImport.createdAt, start),
        lt(statementImport.createdAt, end),
        before === null ? undefined : lt(statementImport.id, before),
      ),
    )
    .orderBy(desc(statementImport.id));
}
