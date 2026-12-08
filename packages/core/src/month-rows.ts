import {
  account,
  accountBalance,
  entry,
  entryPart,
  entrySubject,
  loanInstalment,
  merchant,
  merchantAlias,
  statementImport,
  statementLine,
  subject,
  subjectPayback,
} from "@gousset/db/schema/ledger";
import { transfer } from "@gousset/db/schema/transfers";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, asc, eq, gt, gte, inArray, lte, min, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { readAll } from "./category-store-database";
import { maybeRefundsAmong } from "./expenses/expenses";
import { institutionNameOf } from "./institutions/columns";
import { OLDEST_FIRST } from "./line-order";
import { lookOf } from "./look";
import { logoShaOf } from "./merchants/look-columns";
import type { MonthRows, MonthScope, MonthValueLine, StatementReach } from "./month";
import { paidBackSubjectsIn } from "./subjects/payback";
import { subjectNodesIn } from "./subjects/subjects";
import { chargesIn } from "./subscriptions/charges";
import { KEPT_APART } from "./account-values";
import { notAValueEntry } from "./value-entries";

// The raw rows of a month (#32), read in one transaction of the user's (`MonthFacts`): what the
// month's figures are computed from in `./month`. Every value goes in as a parameter.

/** The later of a day and a noted balance's. */
const laterDay = (latest: string | null, noted: { readonly day: string }) =>
  latest === null || noted.day > latest ? noted.day : latest;

const outLine = alias(statementLine, "out_line");
const inLine = alias(statementLine, "in_line");

/** The month's rows, as `scope` asks for them, in `owner`'s transaction. */
export async function monthRowsIn(
  transaction: UserTransaction,
  scope: MonthScope,
): Promise<MonthRows> {
  const accounts = await transaction
    .select({
      id: account.id,
      name: account.name,
      institution: institutionNameOf(account.institutionId),
      kind: account.kind,
      currency: account.currency,
      mode: account.mode,
      openingBalanceMinor: account.openingBalanceMinor,
      openedOn: account.openedOn,
      closedOn: account.closedOn,
      creditOrder: account.creditOrder,
    })
    .from(account)
    .orderBy(asc(account.name), asc(account.id));

  const categories = await readAll(transaction);

  // Each part once, with its entry and its line (`entry_user_id_happened_on_idx`). A part of
  // nothing, the expense of a loan's instalment of capital alone (#286), spent nothing: no entry of
  // the month's, of its averages nor of its rows.
  const parts = await transaction
    .select({
      entryId: entry.id,
      kind: entry.kind,
      happenedOn: entry.happenedOn,
      categoryId: entry.categoryId,
      entryMerchantId: entry.merchantId,
      role: entryPart.role,
      amountMinor: entryPart.amountMinor,
      lineId: entryPart.lineId,
      label: statementLine.label,
      counterpartyName: statementLine.counterpartyName,
      accountId: statementLine.accountId,
    })
    .from(entry)
    .innerJoin(entryPart, eq(entryPart.entryId, entry.id))
    .innerJoin(statementLine, eq(statementLine.id, entryPart.lineId))
    .where(
      and(
        gte(entry.happenedOn, scope.entries.from),
        lte(entry.happenedOn, scope.entries.to),
        gt(entryPart.amountMinor, 0),
      ),
    );

  const transfers = await transaction
    .select({
      outAccountId: outLine.accountId,
      outBookedOn: outLine.bookedOn,
      outMinor: outLine.amountMinor,
      inAccountId: inLine.accountId,
      inBookedOn: inLine.bookedOn,
      inMinor: inLine.amountMinor,
    })
    .from(transfer)
    .innerJoin(outLine, eq(outLine.id, transfer.outLineId))
    .innerJoin(inLine, eq(inLine.id, transfer.inLineId))
    .where(
      or(
        and(gte(outLine.bookedOn, scope.transfers.from), lte(outLine.bookedOn, scope.transfers.to)),
        and(gte(inLine.bookedOn, scope.transfers.from), lte(inLine.bookedOn, scope.transfers.to)),
      ),
    );

  const merchantRows = await transaction
    .select({
      id: merchant.id,
      name: merchant.name,
      intermediary: merchant.isIntermediary,
      color: merchant.color,
      logoSha: logoShaOf(merchant.id),
    })
    .from(merchant);

  const merchants = merchantRows.map(({ color, logoSha, ...row }) => ({
    ...row,
    look: lookOf(color, logoSha),
  }));

  const aliases = await transaction
    .select({ alias: merchantAlias.alias, merchantId: merchantAlias.merchantId })
    .from(merchantAlias);

  // A change in value is no entry of the month's (#270, #285): the user's data starts with their
  // first entry that is none, or a month of noted balances alone would count in averages.
  const [first] = await transaction
    .select({ day: min(entry.happenedOn) })
    .from(entry)
    .where(notAValueEntry(transaction));

  // A benefit account's credits are replayed from its counted lines, oldest first (`./line-order`).
  const benefitLines = await transaction
    .select({
      accountId: statementLine.accountId,
      id: statementLine.id,
      bookedOn: statementLine.bookedOn,
      amountMinor: statementLine.amountMinor,
      label: statementLine.label,
      expiresOn: statementLine.expiresOn,
    })
    .from(statementLine)
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .where(
      and(
        eq(account.kind, "benefit"),
        eq(statementLine.state, "counted"),
        lte(statementLine.bookedOn, scope.benefitTo),
      ),
    )
    .orderBy(...OLDEST_FIRST);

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
    .where(and(eq(accountBalance.source, "statement"), lte(accountBalance.day, scope.statementsTo)))
    .groupBy(accountBalance.accountId);

  // The month's incomes of one line each: those that may be refunds are no income until answered.
  const maybeRefunds = await maybeRefundsAmong(
    transaction,
    parts.flatMap((part) =>
      part.kind === "income" &&
      part.role === "payment" &&
      part.happenedOn >= scope.maybeRefunds.from &&
      part.happenedOn <= scope.maybeRefunds.to
        ? [part.lineId]
        : [],
    ),
  );

  // The accounts with lines entered by hand: those never imported are kept by hand (#235).
  const manual = await transaction
    .selectDistinct({ accountId: statementLine.accountId })
    .from(statementLine)
    .where(eq(statementLine.source, "manual"));

  // The loans with a schedule: their instalments are read from it, no statement comes (#508).
  const scheduled = await transaction
    .selectDistinct({ accountId: loanInstalment.accountId })
    .from(loanInstalment);

  // The subjects (#37), and those of the entries the scope reads, for "by subject".
  const subjects = await subjectNodesIn(transaction);

  const entrySubjects = await transaction
    .select({ entryId: entrySubject.entryId, subjectId: entrySubject.subjectId })
    .from(entrySubject)
    .innerJoin(entry, eq(entry.id, entrySubject.entryId))
    .where(and(gte(entry.happenedOn, scope.entries.from), lte(entry.happenedOn, scope.entries.to)));

  // The subjects paid back by someone else (#217): what each cost and got back all time, as of
  // today, and the payback lines booked in the month, which are its movements apart.
  const { paidBack } = await paidBackSubjectsIn(transaction, scope.statementsTo);

  const paybacks = await transaction
    .select({
      lineId: statementLine.id,
      bookedOn: statementLine.bookedOn,
      amountMinor: statementLine.amountMinor,
      accountId: statementLine.accountId,
      subjectId: subject.id,
      subject: subject.name,
      from: sql<string>`coalesce(${subject.paybackFrom}, '')`,
    })
    .from(subjectPayback)
    .innerJoin(statementLine, eq(statementLine.id, subjectPayback.lineId))
    .innerJoin(subject, eq(subject.id, subjectPayback.subjectId))
    .where(
      and(
        eq(statementLine.state, "counted"),
        gte(statementLine.bookedOn, scope.transfers.from),
        lte(statementLine.bookedOn, scope.transfers.to),
      ),
    );

  // A balance noted on an investment account is a change in value, on a loan the debt changing,
  // neither income nor expense (#270, #285): its movement, over the entries' range, and the
  // balances noted before, for its start.
  const valueRows = await transaction
    .select({
      lineId: statementLine.id,
      accountId: statementLine.accountId,
      day: statementLine.bookedOn,
      amountMinor: statementLine.amountMinor,
    })
    .from(statementLine)
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .where(
      and(
        eq(statementLine.source, "balance"),
        inArray(account.kind, [...KEPT_APART]),
        gte(statementLine.bookedOn, scope.entries.from),
        lte(statementLine.bookedOn, scope.entries.to),
      ),
    );

  const notedDays = await transaction
    .select({ accountId: accountBalance.accountId, day: accountBalance.day })
    .from(accountBalance)
    .innerJoin(account, eq(account.id, accountBalance.accountId))
    .where(
      and(
        eq(accountBalance.source, "noted"),
        inArray(account.kind, [...KEPT_APART]),
        lte(accountBalance.day, scope.entries.to),
      ),
    );

  // The capital the lines paying a loan's instalments repaid in the month (#286): set aside.
  const loanCapital = await transaction
    .select({
      lineId: statementLine.id,
      accountId: statementLine.accountId,
      loanAccountId: loanInstalment.accountId,
      bookedOn: statementLine.bookedOn,
      capitalMinor: loanInstalment.capitalMinor,
    })
    .from(loanInstalment)
    .innerJoin(account, eq(account.id, loanInstalment.accountId))
    .innerJoin(statementLine, eq(statementLine.id, loanInstalment.lineId))
    .where(
      and(
        eq(account.kind, "loan"),
        eq(statementLine.state, "counted"),
        gte(statementLine.bookedOn, scope.transfers.from),
        lte(statementLine.bookedOn, scope.transfers.to),
      ),
    );

  const valueLines = valueRows.map((row): MonthValueLine => {
    const before = notedDays.filter(
      (noted) => noted.accountId === row.accountId && noted.day < row.day,
    );

    return { ...row, since: before.reduce<string | null>(laterDay, null) };
  });

  const reach = statementReachOf({
    accountIds: accounts.map((each) => each.id),
    imported,
    statements,
    manual: manual.map((row) => row.accountId),
    scheduled: scheduled.map((row) => row.accountId),
  });

  return {
    accounts,
    categories,
    parts,
    transfers,
    merchants,
    aliases,
    firstDay: first?.day ?? null,
    benefitLines,
    reach,
    subjects,
    entrySubjects,
    charges: scope.charges === null ? [] : await chargesIn(transaction, scope.charges),
    paidBack,
    paybacks,
    maybeRefunds: [...maybeRefunds],
    valueLines,
    loanCapital,
  };
}

type ReachFacts = {
  readonly accountIds: ReadonlyArray<string>;
  /** The latest end of each account's done imports. */
  readonly imported: ReadonlyArray<{
    readonly accountId: string | null;
    readonly to: string | null;
  }>;
  /** The latest statement balance of each account. */
  readonly statements: ReadonlyArray<{ readonly accountId: string; readonly to: string | null }>;
  /** The accounts with lines entered by hand. */
  readonly manual: ReadonlyArray<string>;
  /** The loans with a schedule. */
  readonly scheduled: ReadonlyArray<string>;
};

/**
 * How far each account's statements reach. One kept by hand (#235) or a loan kept by its schedule
 * (#508) expects no statement, unless one was ever imported or read for it: then it still does.
 */
export function statementReachOf(facts: ReachFacts): ReadonlyArray<StatementReach> {
  const importedOf = new Map(facts.imported.map((row) => [row.accountId, row.to]));
  const statementOf = new Map(facts.statements.map((row) => [row.accountId, row.to]));
  const byHand = new Set(facts.manual);
  const bySchedule = new Set(facts.scheduled);

  return facts.accountIds.map((id): StatementReach => {
    const never = !importedOf.has(id) && !statementOf.has(id);

    return {
      accountId: id,
      importedTo: importedOf.get(id) ?? null,
      statementTo: statementOf.get(id) ?? null,
      keptByHand: byHand.has(id) && never,
      keptBySchedule: bySchedule.has(id) && never,
    };
  });
}
