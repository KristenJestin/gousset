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
import { and, asc, eq, gte, inArray, isNull, lt, lte, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect } from "effect";

import { addDays } from "../balances";
import { entriesForLines } from "../entries";
import { AccountNotFound, ScheduleRefused } from "../errors";
import { isId } from "../imports/rows";
import type { LineAccount } from "../lines";
import type { Money } from "../month";
import { today } from "../today";
import { MATCH_DAYS, matchInstalments } from "./matching";
import { borrowedOf, instalmentOf, scheduleOf, scheduledBalanceAt } from "./schedule";
import type { ScheduleRow } from "./schedule";

// A loan's amortization schedule as it is kept and read (#286; docs/data-model.md, "A loan's
// schedule"): set from the bank's table, read on the account's page and through the MCP door, and
// matched to the lines that pay its instalments, which it splits: interest and insurance their
// expense, the capital the debt going down. Every row is the user's, through `UserData`.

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

/** A loan's schedule as its page and the MCP door read it. */
export type LoanSchedule = {
  readonly account: LineAccount;
  /** Today: the day the figures below are given for. */
  readonly day: string;
  readonly borrowed: Money;
  /** Owed at the end of `day`, positive. */
  readonly capitalLeft: Money;
  /** The instalments due up to `day`. */
  readonly paid: PaidSoFar;
  /** How many instalments a line was found to pay. */
  readonly matched: number;
  /** The next instalment due after `day`; null once the loan is repaid. */
  readonly next: ScheduledInstalment | null;
  /** Every instalment, oldest first. */
  readonly instalments: ReadonlyArray<ScheduledInstalment>;
};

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

const sumOf = (minors: ReadonlyArray<number>) => minors.reduce((total, minor) => total + minor, 0);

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

/**
 * Frees the lines among `lineIds` from the instalments they pay, before the user makes them
 * something else (a split, a link, a transfer): each is its expense's whole again, or gets its
 * default entry back when its instalment was all capital. The user's act wins; no matching takes
 * such a line again, since it is no longer an expense of its own classified by default or a rule.
 */
export async function releaseInstalmentLines(
  transaction: UserTransaction,
  owner: string,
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

  await transaction.execute(sql`
    update entry_part p set amount_minor = abs(l.amount_minor)
    from statement_line l
    where l.id = p.line_id and p.line_id = any(${idArray(freed)})`);

  await entriesForLines(transaction, owner, freed);
}

/**
 * Matches the instalments no line paid yet, of every loan's schedule (or of `accountId`'s alone),
 * to the lines that pay them (`matchInstalments`), and splits each line found: its expense keeps
 * the interest and insurance, in the category marked for loans when it was still classified by
 * default (#194, #197), and the capital is the debt going down; an instalment of capital alone
 * leaves its line no expense. A line may pay an instalment when it is money out of an account that
 * is no loan, imported or entered by hand, and one expense of its own, whole, never classified by
 * the user: a hand classification, a split, a link, a transfer stay as they are. How many matched.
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

  const lines = await transaction
    .select({
      id: statementLine.id,
      accountId: statementLine.accountId,
      currency: account.currency,
      bookedOn: statementLine.bookedOn,
      amountMinor: statementLine.amountMinor,
      partId: entryPart.id,
      entryId: entry.id,
      classifiedBy: entry.classifiedBy,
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
        gte(statementLine.bookedOn, addDays(first.dueOn, -MATCH_DAYS)),
        lte(statementLine.bookedOn, addDays(last.dueOn, MATCH_DAYS)),
        eq(entryPart.role, "payment"),
        sql`${entryPart.amountMinor} = -${statementLine.amountMinor}`,
        eq(entry.kind, "expense"),
        ne(entry.classifiedBy, "user"),
        sql`not exists (select 1 from entry_part other where other.line_id = ${statementLine.id} and other.id <> ${entryPart.id})`,
        sql`not exists (select 1 from entry_part other where other.entry_id = ${entry.id} and other.id <> ${entryPart.id})`,
        sql`not exists (select 1 from ${loanInstalment} paid where paid.line_id = ${statementLine.id})`,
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

  // The lines in one order, as every change of a line's expense locks them (`expenses.ts`).
  await transaction
    .select({ id: statementLine.id })
    .from(statementLine)
    .where(
      inArray(
        statementLine.id,
        matches.map((match) => match.lineId),
      ),
    )
    .orderBy(asc(statementLine.id))
    .for("no key update");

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

  for (const match of matches) {
    const instalment = due.find((row) => row.id === match.instalmentId);
    const line = lines.find((row) => row.id === match.lineId);

    if (instalment === undefined || line === undefined) {
      continue;
    }

    const costMinor = instalment.interestMinor + instalment.insuranceMinor;

    await transaction
      .update(loanInstalment)
      .set({ lineId: line.id })
      .where(eq(loanInstalment.id, instalment.id));

    if (costMinor === 0) {
      await transaction.delete(entry).where(eq(entry.id, line.entryId));
    } else {
      await transaction
        .update(entryPart)
        .set({ amountMinor: costMinor })
        .where(eq(entryPart.id, line.partId));

      if (loanCategory !== undefined && line.classifiedBy === "default") {
        await transaction
          .update(entry)
          .set({ categoryId: loanCategory.id })
          .where(eq(entry.id, line.entryId));
      }
    }
  }

  return matches.length;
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
      institution: account.institution,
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

/** The loan account `accountId` names, if it is one of the user's. */
async function accountIn(transaction: UserTransaction, accountId: string) {
  if (!isId(accountId)) {
    return undefined;
  }

  const [found] = await transaction
    .select({
      id: account.id,
      name: account.name,
      institution: account.institution,
      kind: account.kind,
      currency: account.currency,
    })
    .from(account)
    .where(eq(account.id, accountId));

  return found;
}

/** A loan's schedule read whole, with the line that paid each instalment, as of `day`. */
async function loanScheduleIn(
  transaction: UserTransaction,
  loan: LineAccount & { readonly currency: string },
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
      payerInstitution: payer.institution,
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
            account: { id: row.payerId, name: row.payerName ?? "", institution: row.payerInstitution },
          },
  }));

  const paid = rows.filter((row) => row.dueOn <= day);

  return {
    account: { id: loan.id, name: loan.name, institution: loan.institution },
    day,
    borrowed: money(borrowedOf(rows)),
    capitalLeft: money(-scheduledBalanceAt(rows, day)),
    paid: {
      count: paid.length,
      interest: money(sumOf(paid.map((row) => row.interestMinor))),
      insurance: money(sumOf(paid.map((row) => row.insuranceMinor))),
      capital: money(sumOf(paid.map((row) => row.capitalMinor))),
    },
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

/**
 * Sets a loan's schedule from the bank's table (#286): the text pasted, or a CSV file's, read and
 * checked (`scheduleOf`) in the loan's currency, then kept in place of the one before, whose lines
 * are freed first (`releaseInstalmentLines`); then the lines that pay its instalments are matched
 * and split (`matchLoanInstalments`). Refused (`ScheduleRefused`) for a table that cannot be read or
 * does not add up, naming its row, and for an account that is no loan; `AccountNotFound` for none.
 */
export const setLoanSchedule = (owner: string, accountId: string, text: string) =>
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

    const rows = yield* scheduleOf(text, loan.currency);

    const written = yield* userData.transaction(owner, async (transaction) => {
      const kept = await accountIn(transaction, accountId);

      if (kept === undefined) {
        return undefined;
      }

      const before = await transaction
        .select({ lineId: loanInstalment.lineId })
        .from(loanInstalment)
        .where(eq(loanInstalment.accountId, accountId));

      await releaseInstalmentLines(
        transaction,
        owner,
        before.flatMap((row) => (row.lineId === null ? [] : [row.lineId])),
      );

      await transaction.delete(loanInstalment).where(eq(loanInstalment.accountId, accountId));

      await transaction
        .insert(loanInstalment)
        .values(rows.map((row) => ({ ...row, userId: owner, accountId })));

      await matchLoanInstalments(transaction, accountId);

      return { schedule: await loanScheduleIn(transaction, kept, day) };
    });

    if (written === undefined || written.schedule === null) {
      return yield* new AccountNotFound({ accountId });
    }

    return written.schedule;
  });
