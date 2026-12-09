import {
  account,
  category,
  entry,
  entryPart,
  loanInstalment,
  statementLine,
} from "@gousset/db/schema/ledger";
import { UserData } from "@gousset/db/user-data";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, sql } from "drizzle-orm";
import type { AnyColumn, SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect, Result } from "effect";

import { addDays } from "../balances";
import { AccountNotFound, ScheduleRefused } from "../errors";
import { isId } from "../imports/rows";
import { institutionNameOf } from "../institutions/columns";
import type { LineAccount } from "../lines";
import type { Money } from "../month";
import { today } from "../today";
import { MATCH_DAYS, matchInstalments } from "./matching";
import {
  dayBeforeFirst,
  instalmentOf,
  owed,
  owedBeforeFirst,
  repaidOf,
  scheduledBalanceAt,
  startsMidLoan,
  tableOf,
  writtenOffOf,
} from "./schedule";
import type { ScheduleRow } from "./schedule";

// A loan's amortization schedule as it is kept and read (#286; docs/data-model.md, "A loan's
// schedule"): set from the bank's table, read through the MCP door, and matched to the lines that
// pay its instalments, which it splits: interest and insurance their expense, the capital the debt
// going down. Every row is the user's, through `UserData`.

/** The line that paid an instalment. */
export type InstalmentLine = {
  readonly id: string;
  readonly bookedOn: string;
  readonly label: string;
  /** The account it was paid from. */
  readonly account: LineAccount;
};

/** One instalment of a loan's schedule, in the loan's currency. */
export type ScheduledInstalment = {
  readonly dueOn: string;
  /** What the bank takes: its interest, insurance and capital. */
  readonly instalment: Money;
  readonly interest: Money;
  readonly insurance: Money;
  readonly capital: Money;
  /** Still owed once it is paid. */
  readonly capitalLeft: Money;
  /** The line that paid it; null until one is found. */
  readonly line: InstalmentLine | null;
};

/** What the instalments due up to a day cost (interest, insurance) and repaid (capital). */
export type PaidSoFar = {
  readonly count: number;
  readonly interest: Money;
  readonly insurance: Money;
  readonly capital: Money;
};

/** What the schedule's last row wrote off (#398): a rounding gap, never a payment. */
export type WrittenOffGap = {
  /** The day of the last instalment, whose capital left says 0 though the chain left this. */
  readonly dueOn: string;
  readonly amount: Money;
};

/**
 * The capital a schedule that starts mid-loan starts from (#396): what was left on the instalment
 * before its first row (`dayBeforeFirst`), its first row's capital and capital left.
 */
export type CapitalBefore = { readonly day: string; readonly amount: Money };

/** A loan's schedule as the MCP door reads it. */
export type LoanSchedule = {
  readonly account: LineAccount;
  /** Today: the day the figures below are given for. */
  readonly day: string;
  /**
   * What was borrowed (#396): the loan's own figure, as the user entered it; else, for a schedule
   * that is the whole loan, its first row's capital and capital left; null when unknown, never
   * counted from a schedule that starts mid-loan.
   */
  readonly borrowed: Money | null;
  /** A schedule that starts mid-loan: the capital left before its first row; null otherwise. */
  readonly capitalBefore: CapitalBefore | null;
  /** The rounding gap the last row writes off; null when the table chains to the cent. */
  readonly writtenOff: WrittenOffGap | null;
  /** Owed at the end of `day`, positive. */
  readonly capitalLeft: Money;
  /** The instalments due up to `day`. */
  readonly paid: PaidSoFar;
  /**
   * The capital repaid (#509): what was borrowed less what is owed when `borrowed` is known; else
   * what the rows due so far repaid, since the table's start (`sinceTableStart`).
   */
  readonly repaid: { readonly amount: Money; readonly sinceTableStart: boolean };
  /** How many instalments a line was found to pay. */
  readonly matched: number;
  /** The next instalment due after `day`; null once the loan is repaid. */
  readonly next: ScheduledInstalment | null;
  /** Every instalment, oldest first. */
  readonly instalments: ReadonlyArray<ScheduledInstalment>;
};

/** A line that paid an instalment of the schedule before and pays none of the new one. */
export type FreedLine = {
  readonly id: string;
  readonly bookedOn: string;
  readonly label: string;
  readonly amount: Money;
};

/** A schedule set (`setLoanSchedule`): the schedule, and the lines it freed. */
export type ScheduleSet = {
  readonly schedule: LoanSchedule;
  /** Each a whole expense again, oldest first; none when every line kept its instalment. */
  readonly freed: ReadonlyArray<FreedLine>;
};

/** A row of a table read and checked, not kept yet, in the loan's currency. */
export type ReadInstalment = {
  readonly dueOn: string;
  readonly interest: Money;
  readonly insurance: Money;
  readonly capital: Money;
  readonly capitalLeft: Money;
};

/** What a pasted table gives before it is kept (`readLoanSchedule`): its span, totals, first rows. */
export type ScheduleRead = {
  readonly count: number;
  readonly firstDueOn: string;
  readonly lastDueOn: string;
  /** As `LoanSchedule`'s: the loan's own figure, else a whole table's; null when unknown. */
  readonly borrowed: Money | null;
  /** A table that starts mid-loan (its number, or the user's word): the capital it starts from. */
  readonly capitalBefore: CapitalBefore | null;
  /** The rounding gap the last row writes off; null when the table chains to the cent. */
  readonly writtenOff: WrittenOffGap | null;
  /** Over every instalment of the table. */
  readonly interest: Money;
  readonly insurance: Money;
  /** Its first rows (`READ_ROWS_SHOWN`), as the table gives them. */
  readonly rows: ReadonlyArray<ReadInstalment>;
};

/** How many of a table's rows its reading shows before it is kept. */
export const READ_ROWS_SHOWN = 3;

/** What a line that pays an instalment is to it (#286), as a line's detail says. */
export type LineInstalment = {
  /** The loan account. */
  readonly loan: LineAccount;
  readonly dueOn: string;
  /** Its expense: interest and insurance. */
  readonly interest: Money;
  readonly insurance: Money;
  /** The debt going down: no expense, set aside. */
  readonly capital: Money;
};

/** The ids as one Postgres array parameter (uuids hold no comma). */
const idArray = (ids: ReadonlyArray<string>) => sql`string_to_array(${ids.join(",")}, ',')::uuid[]`;

/** The account an instalment's line was paid from, beside the loan's own. */
const payer = alias(account, "payer");

/** The gap a schedule's last row writes off (`writtenOffOf`), in the loan's currency. */
function writtenOffGap(rows: ReadonlyArray<ScheduleRow>, currency: string): WrittenOffGap | null {
  const gap = writtenOffOf(rows);

  return gap === null ? null : { dueOn: gap.dueOn, amount: { minor: gap.minor, currency } };
}

/**
 * What a schedule says was borrowed and owed before its first row (#396): the loan's own figure
 * first; a whole table's first row's capital and capital left else; and, for a table that starts
 * mid-loan, that capital on the instalment before its first row, never named borrowed.
 */
function startOf(
  rows: ReadonlyArray<ScheduleRow>,
  midLoan: boolean,
  borrowedMinor: number | null,
  currency: string,
) {
  const before = owedBeforeFirst(rows);
  const day = dayBeforeFirst(rows);
  const figure = borrowedMinor ?? (midLoan ? null : before);

  const borrowed: Money | null = figure === null ? null : { minor: figure, currency };

  const capitalBefore: CapitalBefore | null =
    midLoan && day !== null ? { day, amount: { minor: before, currency } } : null;

  return { borrowed, capitalBefore };
}

const sumOf = (minors: ReadonlyArray<number>) => minors.reduce((total, minor) => total + minor, 0);

/** What an instalment costs: its interest and insurance, its line's expense. */
const costOf = (row: ScheduleRow) => row.interestMinor + row.insuranceMinor;

/** Whether `row` is the instalment `paid` was: its day and its amount. */
const sameInstalment = (row: ScheduleRow, paid: ScheduleRow) =>
  row.dueOn === paid.dueOn && instalmentOf(row) === instalmentOf(paid);

/** Each account's schedule among `accountIds` (every account's when left out), oldest first. */
export async function schedulesOf(
  transaction: UserTransaction,
  accountIds?: ReadonlyArray<string>,
): Promise<ReadonlyMap<string, ReadonlyArray<ScheduleRow>>> {
  const rows = await transaction
    .select({
      accountId: loanInstalment.accountId,
      dueOn: loanInstalment.dueOn,
      interestMinor: loanInstalment.interestMinor,
      insuranceMinor: loanInstalment.insuranceMinor,
      capitalMinor: loanInstalment.capitalMinor,
      capitalLeftMinor: loanInstalment.capitalLeftMinor,
    })
    .from(loanInstalment)
    .where(
      accountIds === undefined
        ? undefined
        : inArray(loanInstalment.accountId, accountIds.filter(isId)),
    )
    .orderBy(asc(loanInstalment.accountId), asc(loanInstalment.dueOn));

  const byAccount = new Map<string, Array<ScheduleRow>>();

  for (const row of rows) {
    const rowsOfAccount = byAccount.get(row.accountId) ?? [];

    rowsOfAccount.push(row);
    byAccount.set(row.accountId, rowsOfAccount);
  }

  return byAccount;
}

/** Locks the lines among `lineIds` in one order, as every change of a line's expense does. */
async function lockLines(transaction: UserTransaction, lineIds: ReadonlyArray<string>) {
  if (lineIds.length > 0) {
    await transaction
      .select({ id: statementLine.id })
      .from(statementLine)
      .where(inArray(statementLine.id, [...lineIds]))
      .orderBy(asc(statementLine.id))
      .for("no key update");
  }
}

/**
 * Each line among `lineIds` is its expense's whole again: its one part takes the line's amount. The
 * entry stays, so its category, its classification and its subjects stay too. The line is to
 * review again: the schedule no longer classifies it.
 */
async function wholeAgain(transaction: UserTransaction, lineIds: ReadonlyArray<string>) {
  if (lineIds.length > 0) {
    await transaction.execute(sql`
      update entry_part p set amount_minor = abs(l.amount_minor)
      from statement_line l
      where l.id = p.line_id and p.line_id = any(${idArray(lineIds)})`);

    await transaction
      .update(statementLine)
      .set({ reviewState: "to_review" })
      .where(inArray(statementLine.id, [...lineIds]));
  }
}

/**
 * Frees the lines among `lineIds` from the instalments they pay, before the user makes them
 * something else (a split, a link, a transfer), once nothing refuses that change: each is its
 * expense's whole again, its entry kept (`wholeAgain`). The user's act wins: no matching takes such
 * a line again, since it is no longer one expense of its own classified by default or by a rule. One
 * whose expense only gained a refund still is, and the next matching takes it again (#460).
 */
export async function releaseInstalmentLines(
  transaction: UserTransaction,
  lineIds: ReadonlyArray<string>,
): Promise<void> {
  const ids = lineIds.filter(isId);

  if (ids.length === 0) {
    return;
  }

  const matched = await transaction
    .select({ lineId: loanInstalment.lineId })
    .from(loanInstalment)
    .where(inArray(loanInstalment.lineId, ids));

  const freed = matched.flatMap((row) => (row.lineId === null ? [] : [row.lineId]));

  if (freed.length === 0) {
    return;
  }

  await transaction
    .update(loanInstalment)
    .set({ lineId: null })
    .where(inArray(loanInstalment.lineId, freed));

  await wholeAgain(transaction, freed);
}

/**
 * Frees every line that pays an instalment of `accountId`'s schedule (`releaseInstalmentLines`), as
 * the loan is deleted with it: none is left paying an instalment that no longer exists.
 */
export async function freeScheduleLines(
  transaction: UserTransaction,
  accountId: string,
): Promise<void> {
  const paid = await transaction
    .select({ lineId: loanInstalment.lineId })
    .from(loanInstalment)
    .where(and(eq(loanInstalment.accountId, accountId), isNotNull(loanInstalment.lineId)));

  await releaseInstalmentLines(
    transaction,
    paid.flatMap((row) => (row.lineId === null ? [] : [row.lineId])),
  );
}

/**
 * What the refunds linked to the entry come to. A line that pays an instalment keeps its interest
 * and insurance alone as its payment, which they must not pass: an expense never costs less than
 * nothing (#27).
 */
const refundedOf = (entryId: AnyColumn) =>
  sql<number>`(select coalesce(sum(other.amount_minor), 0) from entry_part other where other.entry_id = ${entryId} and other.role = 'refund')`.mapWith(
    Number,
  );

/**
 * The lines `where` selects that may pay an instalment: money out, counted, on an account that is
 * no loan, imported or entered by hand, one expense of its own, whole, never classified by the
 * user, paying no instalment nor planned occurrence yet; each with its account's currency, its part,
 * its entry and what was refunded to it. The refunds linked to its expense do not keep it out
 * (#460): they change what it costs, not which line paid.
 */
function payingLines(transaction: UserTransaction, where: SQL | undefined) {
  return transaction
    .select({
      id: statementLine.id,
      accountId: statementLine.accountId,
      currency: account.currency,
      bookedOn: statementLine.bookedOn,
      amountMinor: statementLine.amountMinor,
      partId: entryPart.id,
      entryId: entry.id,
      classifiedBy: entry.classifiedBy,
      refundedMinor: refundedOf(entry.id),
    })
    .from(statementLine)
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .innerJoin(entryPart, eq(entryPart.lineId, statementLine.id))
    .innerJoin(entry, eq(entry.id, entryPart.entryId))
    .where(
      and(
        eq(statementLine.state, "counted"),
        lt(statementLine.amountMinor, 0),
        ne(account.kind, "loan"),
        inArray(statementLine.source, ["import", "manual"]),
        eq(entryPart.role, "payment"),
        sql`${entryPart.amountMinor} = -${statementLine.amountMinor}`,
        eq(entry.kind, "expense"),
        ne(entry.classifiedBy, "user"),
        sql`not exists (select 1 from entry_part other where other.line_id = ${statementLine.id} and other.id <> ${entryPart.id})`,
        sql`not exists (select 1 from entry_part other where other.entry_id = ${entry.id} and other.role = 'payment' and other.id <> ${entryPart.id})`,
        sql`not exists (select 1 from ${loanInstalment} paid where paid.line_id = ${statementLine.id})`,
        // A line pays one thing, whichever matched it first (#279): a planned occurrence's line stays.
        sql`not exists (select 1 from planned_payment_match paid where paid.line_id = ${statementLine.id})`,
        where,
      ),
    );
}

/**
 * Matches the instalments no line paid yet, of every loan's schedule (or of `accountId`'s alone),
 * to the lines that pay them (`matchInstalments`, `payingLines`), and splits each line found: its
 * expense keeps the interest and insurance, in the category marked for loans when it was still
 * classified by default (#194, #197), and the capital is the debt going down. An instalment of
 * capital alone (a zero-rate loan's) leaves its line's expense a part of nothing, its entry kept
 * with its category and subjects: the one part of nothing anything writes. The line is reviewed:
 * the schedule the user gave classifies it. The lines found are locked, then read again: a change
 * that took one meanwhile wins. How many matched.
 */
export async function matchLoanInstalments(
  transaction: UserTransaction,
  accountId?: string,
): Promise<number> {
  const due = await transaction
    .select({
      id: loanInstalment.id,
      accountId: loanInstalment.accountId,
      currency: account.currency,
      dueOn: loanInstalment.dueOn,
      interestMinor: loanInstalment.interestMinor,
      insuranceMinor: loanInstalment.insuranceMinor,
      capitalMinor: loanInstalment.capitalMinor,
      capitalLeftMinor: loanInstalment.capitalLeftMinor,
    })
    .from(loanInstalment)
    .innerJoin(account, eq(account.id, loanInstalment.accountId))
    .where(
      and(
        isNull(loanInstalment.lineId),
        eq(account.kind, "loan"),
        accountId === undefined ? undefined : eq(loanInstalment.accountId, accountId),
      ),
    )
    .orderBy(asc(loanInstalment.dueOn), asc(loanInstalment.id));

  const [first] = due;
  const last = due.at(-1);

  if (first === undefined || last === undefined) {
    return 0;
  }

  const lines = await payingLines(
    transaction,
    and(
      gte(statementLine.bookedOn, addDays(first.dueOn, -MATCH_DAYS)),
      lte(statementLine.bookedOn, addDays(last.dueOn, MATCH_DAYS)),
    ),
  );

  const matches = matchInstalments(
    due.map((row) => ({
      id: row.id,
      accountId: row.accountId,
      currency: row.currency,
      dueOn: row.dueOn,
      totalMinor: instalmentOf(row),
    })),
    lines,
  );

  if (matches.length === 0) {
    return 0;
  }

  const lineIds = matches.map((match) => match.lineId);

  await lockLines(transaction, lineIds);

  const still = await payingLines(transaction, inArray(statementLine.id, lineIds));

  const [loanCategory] = await transaction
    .select({ id: category.id })
    .from(category)
    .where(
      and(
        eq(category.operation, "loan"),
        eq(category.kind, "expense"),
        isNull(category.archivedAt),
      ),
    )
    .limit(1);

  let matched = 0;

  for (const match of matches) {
    const instalment = due.find((row) => row.id === match.instalmentId);
    const line = still.find((row) => row.id === match.lineId);

    // More was refunded than the instalment costs: the line stays whole.
    if (instalment === undefined || line === undefined || line.refundedMinor > costOf(instalment)) {
      continue;
    }

    const taken = await transaction
      .update(loanInstalment)
      .set({ lineId: line.id })
      .where(and(eq(loanInstalment.id, instalment.id), isNull(loanInstalment.lineId)))
      .returning({ id: loanInstalment.id });

    if (taken.length === 0) {
      continue;
    }

    await transaction
      .update(entryPart)
      .set({ amountMinor: costOf(instalment) })
      .where(eq(entryPart.id, line.partId));

    await transaction
      .update(statementLine)
      .set({ reviewState: "done" })
      .where(eq(statementLine.id, line.id));

    if (loanCategory !== undefined && line.classifiedBy === "default") {
      await transaction
        .update(entry)
        .set({ categoryId: loanCategory.id })
        .where(eq(entry.id, line.entryId));
    }

    matched += 1;
  }

  return matched;
}

/** What each line among `lineIds` that pays an instalment is to it, by line. */
export async function instalmentsOfLines(
  transaction: UserTransaction,
  lineIds: ReadonlyArray<string>,
): Promise<ReadonlyMap<string, LineInstalment>> {
  const ids = lineIds.filter(isId);

  if (ids.length === 0) {
    return new Map();
  }

  const rows = await transaction
    .select({
      lineId: loanInstalment.lineId,
      dueOn: loanInstalment.dueOn,
      interestMinor: loanInstalment.interestMinor,
      insuranceMinor: loanInstalment.insuranceMinor,
      capitalMinor: loanInstalment.capitalMinor,
      loanId: account.id,
      loanName: account.name,
      institution: institutionNameOf(account.institutionId),
      currency: account.currency,
    })
    .from(loanInstalment)
    .innerJoin(account, eq(account.id, loanInstalment.accountId))
    .where(inArray(loanInstalment.lineId, ids));

  const byLine = new Map<string, LineInstalment>();

  for (const row of rows) {
    if (row.lineId !== null) {
      byLine.set(row.lineId, {
        loan: { id: row.loanId, name: row.loanName, institution: row.institution },
        dueOn: row.dueOn,
        interest: { minor: row.interestMinor, currency: row.currency },
        insurance: { minor: row.insuranceMinor, currency: row.currency },
        capital: { minor: row.capitalMinor, currency: row.currency },
      });
    }
  }

  return byLine;
}

/** The account `accountId` names, if it is one of the user's. */
async function accountIn(transaction: UserTransaction, accountId: string) {
  if (!isId(accountId)) {
    return undefined;
  }

  const [found] = await transaction
    .select({
      id: account.id,
      name: account.name,
      institution: institutionNameOf(account.institutionId),
      kind: account.kind,
      currency: account.currency,
      borrowedMinor: account.borrowedMinor,
      midLoan: account.scheduleStartsMidLoan,
    })
    .from(account)
    .where(eq(account.id, accountId));

  return found;
}

/** A loan's schedule read whole, with the line that paid each instalment, as of `day`. */
async function loanScheduleIn(
  transaction: UserTransaction,
  loan: LineAccount & {
    readonly currency: string;
    readonly borrowedMinor: number | null;
    readonly midLoan: boolean;
  },
  day: string,
): Promise<LoanSchedule | null> {
  const rows = await transaction
    .select({
      dueOn: loanInstalment.dueOn,
      interestMinor: loanInstalment.interestMinor,
      insuranceMinor: loanInstalment.insuranceMinor,
      capitalMinor: loanInstalment.capitalMinor,
      capitalLeftMinor: loanInstalment.capitalLeftMinor,
      lineId: statementLine.id,
      bookedOn: statementLine.bookedOn,
      label: statementLine.label,
      payerId: payer.id,
      payerName: payer.name,
      payerInstitution: institutionNameOf(payer.institutionId),
    })
    .from(loanInstalment)
    .leftJoin(statementLine, eq(statementLine.id, loanInstalment.lineId))
    .leftJoin(payer, eq(payer.id, statementLine.accountId))
    .where(eq(loanInstalment.accountId, loan.id))
    .orderBy(asc(loanInstalment.dueOn));

  if (rows.length === 0) {
    return null;
  }

  const money = (minor: number): Money => ({ minor, currency: loan.currency });

  const instalments = rows.map((row): ScheduledInstalment => ({
    dueOn: row.dueOn,
    instalment: money(instalmentOf(row)),
    interest: money(row.interestMinor),
    insurance: money(row.insuranceMinor),
    capital: money(row.capitalMinor),
    capitalLeft: money(row.capitalLeftMinor),
    line:
      row.lineId === null || row.bookedOn === null || row.label === null || row.payerId === null
        ? null
        : {
            id: row.lineId,
            bookedOn: row.bookedOn,
            label: row.label,
            account: {
              id: row.payerId,
              name: row.payerName ?? "",
              institution: row.payerInstitution,
            },
          },
  }));

  const paid = rows.filter((row) => row.dueOn <= day);
  const start = startOf(rows, loan.midLoan, loan.borrowedMinor, loan.currency);
  const capitalLeft = owed(scheduledBalanceAt(rows, day));
  const paidCapital = sumOf(paid.map((row) => row.capitalMinor));
  const repaid = repaidOf(start.borrowed?.minor ?? null, capitalLeft, paidCapital);

  return {
    account: { id: loan.id, name: loan.name, institution: loan.institution },
    day,
    ...start,
    writtenOff: writtenOffGap(rows, loan.currency),
    capitalLeft: money(capitalLeft),
    paid: {
      count: paid.length,
      interest: money(sumOf(paid.map((row) => row.interestMinor))),
      insurance: money(sumOf(paid.map((row) => row.insuranceMinor))),
      capital: money(paidCapital),
    },
    repaid: { amount: money(repaid.minor), sinceTableStart: repaid.sinceTableStart },
    matched: instalments.filter((instalment) => instalment.line !== null).length,
    next: instalments.find((instalment) => instalment.dueOn > day) ?? null,
    instalments,
  };
}

/**
 * A loan's schedule (#286), as of today: what was borrowed, what is owed, what the instalments due
 * so far cost and repaid, the next one, and every instalment with the line that paid it. Null for
 * an account with no schedule. `AccountNotFound` for no account of the user's.
 */
export const loanSchedule = (owner: string, accountId: string) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const day = yield* today;

    const read = yield* userData.transaction(owner, async (transaction) => {
      const loan = await accountIn(transaction, accountId);

      return loan === undefined
        ? undefined
        : { schedule: await loanScheduleIn(transaction, loan, day) };
    });

    if (read === undefined) {
      return yield* new AccountNotFound({ accountId });
    }

    return read.schedule;
  });

/** The loan a schedule was read for: its id, and the currency its amounts are in. */
type ScheduledLoan = { readonly id: string; readonly currency: string };

/** A table kept as a loan's schedule: its rows, and whether it starts mid-loan (#396). */
type KeptTable = { readonly rows: ReadonlyArray<ScheduleRow>; readonly midLoan: boolean };

/** The lines among `lineIds` that pay no instalment, as a schedule set names those it freed. */
async function freedLinesIn(
  transaction: UserTransaction,
  lineIds: ReadonlyArray<string>,
  currency: string,
): Promise<ReadonlyArray<FreedLine>> {
  if (lineIds.length === 0) {
    return [];
  }

  const rows = await transaction
    .select({
      id: statementLine.id,
      bookedOn: statementLine.bookedOn,
      label: statementLine.label,
      amountMinor: statementLine.amountMinor,
    })
    .from(statementLine)
    .where(
      and(
        inArray(statementLine.id, [...lineIds]),
        sql`not exists (select 1 from ${loanInstalment} paid where paid.line_id = ${statementLine.id})`,
      ),
    )
    .orderBy(asc(statementLine.bookedOn), asc(statementLine.id));

  return rows.map((line) => ({
    id: line.id,
    bookedOn: line.bookedOn,
    label: line.label,
    amount: { minor: line.amountMinor, currency },
  }));
}

/**
 * Keeps `rows` as the loan's schedule in place of the one before (`setLoanSchedule`). The loan is
 * read again: one that is no loan any longer, or of another currency than the schedule was read in,
 * is refused (`changed`). A line that paid an instalment of the one before keeps paying the
 * instalment of the same day and amount in this one, as the user left it (its category, a hand
 * classification), its part following the new interest and insurance, unless these are now less than
 * what was refunded to it (`refundedOf`); the others are freed, each a whole expense again
 * (`wholeAgain`), and named. Then the lines that pay the new instalments are
 * matched (`matchLoanInstalments`), a freed one among them.
 */
async function setScheduleIn(
  transaction: UserTransaction,
  owner: string,
  loan: ScheduledLoan,
  table: KeptTable,
  day: string,
): Promise<Result.Result<ScheduleSet, AccountNotFound | ScheduleRefused>> {
  const { rows, midLoan } = table;
  const kept = await accountIn(transaction, loan.id);

  if (kept === undefined) {
    return Result.fail(new AccountNotFound({ accountId: loan.id }));
  }

  if (kept.kind !== "loan" || kept.currency !== loan.currency) {
    return Result.fail(new ScheduleRefused({ reason: "changed" }));
  }

  const before = await transaction
    .select({
      lineId: loanInstalment.lineId,
      dueOn: loanInstalment.dueOn,
      interestMinor: loanInstalment.interestMinor,
      insuranceMinor: loanInstalment.insuranceMinor,
      capitalMinor: loanInstalment.capitalMinor,
      capitalLeftMinor: loanInstalment.capitalLeftMinor,
      refundedMinor: refundedOf(entryPart.entryId),
    })
    .from(loanInstalment)
    .leftJoin(
      entryPart,
      and(eq(entryPart.lineId, loanInstalment.lineId), eq(entryPart.role, "payment")),
    )
    .where(and(eq(loanInstalment.accountId, kept.id), isNotNull(loanInstalment.lineId)));

  await lockLines(
    transaction,
    before.flatMap((row) => (row.lineId === null ? [] : [row.lineId])),
  );

  await transaction.delete(loanInstalment).where(eq(loanInstalment.accountId, kept.id));

  await transaction
    .update(account)
    .set({ scheduleStartsMidLoan: midLoan })
    .where(eq(account.id, kept.id));

  const written = await transaction
    .insert(loanInstalment)
    .values(rows.map((row) => ({ ...row, userId: owner, accountId: kept.id })))
    .returning({ id: loanInstalment.id, dueOn: loanInstalment.dueOn });

  const freedIds: Array<string> = [];

  for (const paid of before) {
    if (paid.lineId === null) {
      continue;
    }

    const same = rows.find((row) => sameInstalment(row, paid));
    const sameId = written.find((row) => row.dueOn === paid.dueOn)?.id;

    if (same === undefined || sameId === undefined || paid.refundedMinor > costOf(same)) {
      freedIds.push(paid.lineId);
      continue;
    }

    await transaction
      .update(loanInstalment)
      .set({ lineId: paid.lineId })
      .where(eq(loanInstalment.id, sameId));

    await transaction
      .update(entryPart)
      .set({ amountMinor: costOf(same) })
      .where(eq(entryPart.lineId, paid.lineId));
  }

  await wholeAgain(transaction, freedIds);
  await matchLoanInstalments(transaction, kept.id);

  const freed = await freedLinesIn(transaction, freedIds, kept.currency);
  const schedule = await loanScheduleIn(transaction, { ...kept, midLoan }, day);

  if (schedule === null) {
    return Result.fail(new AccountNotFound({ accountId: loan.id }));
  }

  return Result.succeed({ schedule, freed });
}

/**
 * Sets a loan's schedule from the bank's table (#286): the text pasted, or a CSV file's, read and
 * checked (`tableOf`) in the loan's currency, starting mid-loan when its first row's number is past
 * 1 or the user says so (`midLoan`, for a table with no number column; #396), then kept in place of the one before
 * (`setScheduleIn`): its lines keep their instalments where the new one has the same day and
 * amount, the others are freed and named; then the lines that pay the new instalments are matched
 * and split. Refused (`ScheduleRefused`) for a table that cannot be read or does not add up, naming
 * its row, for an account that is no loan, and for a loan changed while the table was read;
 * `AccountNotFound` for no account of the user's.
 */
export const setLoanSchedule = (owner: string, accountId: string, text: string, midLoan = false) =>
  Effect.gen(function* () {
    const userData = yield* UserData;
    const day = yield* today;

    const loan = yield* userData.transaction(owner, (transaction) =>
      accountIn(transaction, accountId),
    );

    if (loan === undefined) {
      return yield* new AccountNotFound({ accountId });
    }

    if (loan.kind !== "loan") {
      return yield* new ScheduleRefused({ reason: "not_a_loan" });
    }

    const table = yield* tableOf(text, loan.currency);
    const kept = { rows: table.rows, midLoan: startsMidLoan(table.firstNumber, midLoan) };

    return yield* userData
      .transaction(owner, (transaction) => setScheduleIn(transaction, owner, loan, kept, day))
      .pipe(Effect.flatMap(Effect.fromResult));
  });

/**
 * Reads and checks the bank's table for a loan as `setLoanSchedule` would (`tableOf`), and keeps
 * nothing: the loan's page shows what was read before the user saves it. Refused as
 * `setLoanSchedule` is, but for a loan changed meanwhile, which only a write can meet.
 */
export const readLoanSchedule = (owner: string, accountId: string, text: string, midLoan = false) =>
  Effect.gen(function* () {
    const userData = yield* UserData;

    const loan = yield* userData.transaction(owner, (transaction) =>
      accountIn(transaction, accountId),
    );

    if (loan === undefined) {
      return yield* new AccountNotFound({ accountId });
    }

    if (loan.kind !== "loan") {
      return yield* new ScheduleRefused({ reason: "not_a_loan" });
    }

    const { rows, firstNumber } = yield* tableOf(text, loan.currency);
    const money = (minor: number): Money => ({ minor, currency: loan.currency });
    const start = startsMidLoan(firstNumber, midLoan);

    const read: ScheduleRead = {
      count: rows.length,
      firstDueOn: rows.at(0)?.dueOn ?? "",
      lastDueOn: rows.at(-1)?.dueOn ?? "",
      ...startOf(rows, start, loan.borrowedMinor, loan.currency),
      writtenOff: writtenOffGap(rows, loan.currency),
      interest: money(sumOf(rows.map((row) => row.interestMinor))),
      insurance: money(sumOf(rows.map((row) => row.insuranceMinor))),
      rows: rows.slice(0, READ_ROWS_SHOWN).map((row) => ({
        dueOn: row.dueOn,
        interest: money(row.interestMinor),
        insurance: money(row.insuranceMinor),
        capital: money(row.capitalMinor),
        capitalLeft: money(row.capitalLeftMinor),
      })),
    };

    return read;
  });
