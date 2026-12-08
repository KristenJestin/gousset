import {
  account,
  accountBalance,
  category,
  rule,
  statementImport,
  statementLine,
  subject,
  subjectAccount,
  subjectLoan,
} from "@gousset/db/schema/ledger";
import { transfer } from "@gousset/db/schema/transfers";
import { UserData } from "@gousset/db/user-data";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, asc, count, eq, lt, lte, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect, Layer, Result } from "effect";

import { AccountStore } from "./account-store";
import type {
  AccountChange,
  AccountContents,
  AccountFacts,
  AccountInstitution,
  AccountRecord,
  BalanceCategory,
  ChoosableCategory,
  DeletionFacts,
  EditFacts,
  LineExpiry,
  LineFacts,
  NewAccount,
  NotedBalance,
  StatementBalanceAt,
} from "./account-store";
import { movementReceiptsIn } from "./attachments/attachments";
import { MovementHoldsReceipts } from "./attachments/errors";
import { remakeBalanceLines } from "./balance-lines";
import type { DayBalance } from "./balances";
import { takeCategoryTurn } from "./category-turn";
import { AccountNotFound, BalanceNotNoted, LineNotFound } from "./errors";
import { afterCardsChanged } from "./expenses/cards-changed";
import { contributionLine } from "./investments/contribution-line";
import { institutionIdIn, institutionsIn } from "./institutions/institutions";
import { NEWEST_FIRST, OLDEST_FIRST, keyOf, olderThan, olderThanLine } from "./line-order";
import { operationsOfLines } from "./investments/line-trades";
import { subjectsOfLines } from "./line-store-database";
import { plannedOfLines } from "./planned/paying";
import { holidaysOfUser } from "./planned/planned";
import { freeScheduleLines, schedulesOf } from "./loans/loans";
import type { ScheduleRow } from "./loans/schedule";
import { classifyByMerchants } from "./merchants/default-classification";
import { afterAccountGone } from "./rules/conditions";
import type { RuleAfterAccount } from "./rules/conditions";
import { listIn as rulesIn } from "./rules/rules";

// The accounts in the database, through `UserData` only (docs/data-model.md, "Ownership and
// isolation"): each call is one transaction of the user's, which row-level security keeps to their
// own rows. Sums are made by Postgres, cast to `bigint` (exact) and read as numbers.

type AccountRow = typeof account.$inferSelect;

/** A transfer's other side, beside the line read. */
const otherSide = alias(statementLine, "other_side");

/** Why a noted balance stays, besides what its caller decides. */
type BalanceKept = AccountNotFound | BalanceNotNoted | MovementHoldsReceipts;

/** The user's institutions by id (`institutionsIn`), which an account's bank is read from. */
type InstitutionsById = ReadonlyMap<string, AccountInstitution>;

/** The name of each institution of the user's, as a write checks the bank it names (#209). */
const bankNames = (institutions: InstitutionsById) =>
  [...institutions.values()].map((each) => each.name);

/** The institution an account's row is at (#209); undefined for none. */
const institutionOf = (row: AccountRow, institutions: InstitutionsById) =>
  row.institutionId === null ? undefined : institutions.get(row.institutionId);

/**
 * An account as the logic reads it. Its bank is its institution's name: `account.institution`, the
 * text the institutions replaced (#209), is read by nothing.
 */
const record = (row: AccountRow, institutions: InstitutionsById): AccountRecord => ({
  id: row.id,
  name: row.name,
  kind: row.kind,
  envelope: row.envelope,
  institution: institutionOf(row, institutions)?.name ?? null,
  currency: row.currency,
  mode: row.mode,
  openingBalanceMinor: row.openingBalanceMinor,
  openedOn: row.openedOn,
  closedOn: row.closedOn,
  settlesIntoAccountId: row.settlesIntoAccountId,
  creditOrder: row.creditOrder,
  balanceCategoryId: row.balanceCategoryId,
  topUpDays: row.topUpDays,
  topUpCapMinor: row.topUpCapMinor,
  contributionCapMinor: row.contributionCapMinor,
  envelopeKeyDate: row.envelopeKeyDate,
  envelopeName: row.envelopeName,
  issuerAliases: row.issuerAliases,
  borrowedMinor: row.borrowedMinor,
  iban: row.iban,
  number: row.number,
});

/** Every category of the user's, as a write checks the one an account names. */
async function choosableCategories(
  transaction: UserTransaction,
): Promise<ReadonlyArray<ChoosableCategory>> {
  const rows = await transaction
    .select({ id: category.id, archivedAt: category.archivedAt })
    .from(category);

  return rows.map((row) => ({ id: row.id, archived: row.archivedAt !== null }));
}

/** The user's categories by id, each named with its parent's for a child. */
async function namedCategories(
  transaction: UserTransaction,
): Promise<ReadonlyMap<string, BalanceCategory>> {
  const rows = await transaction
    .select({
      id: category.id,
      parentId: category.parentId,
      name: category.name,
      kind: category.kind,
      archivedAt: category.archivedAt,
    })
    .from(category);

  const nameOf = new Map(rows.map((row) => [row.id, row.name]));

  return new Map(
    rows.map((row) => {
      const parent = row.parentId === null ? undefined : nameOf.get(row.parentId);

      return [
        row.id,
        {
          id: row.id,
          name: parent === undefined ? row.name : `${parent} > ${row.name}`,
          kind: row.kind,
          archived: row.archivedAt !== null,
        },
      ];
    }),
  );
}

/** A uuid, as the database writes them: anything else names no row, and would fail the query. */
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

const isId = (id: string) => UUID.test(id);

const summed = () =>
  sql<number>`coalesce(sum(${statementLine.amountMinor}), 0)::bigint`.mapWith(Number);

const summedPositive = () =>
  sql<number>`coalesce(sum(greatest(${statementLine.amountMinor}, 0)), 0)::bigint`.mapWith(Number);

const summedNegative = () =>
  sql<number>`coalesce(sum(greatest(-${statementLine.amountMinor}, 0)), 0)::bigint`.mapWith(Number);

const counted = (accountId: string) =>
  and(eq(statementLine.accountId, accountId), eq(statementLine.state, "counted"));

async function readFacts(transaction: UserTransaction, day: string) {
  const accounts = await transaction.select().from(account).orderBy(asc(account.id));
  const institutions = await institutionsIn(transaction);

  const countedSums = await transaction
    .select({ accountId: statementLine.accountId, minor: summed() })
    .from(statementLine)
    .where(and(eq(statementLine.state, "counted"), lte(statementLine.bookedOn, day)))
    .groupBy(statementLine.accountId);

  // What the net contributions and an investment account's cap count (#397, #404): the money in
  // among those lines, and the first's day.
  const contributionSums = await transaction
    .select({
      accountId: statementLine.accountId,
      inMinor: summedPositive(),
      since: sql<string>`min(${statementLine.bookedOn})::text`,
    })
    .from(statementLine)
    .where(
      and(eq(statementLine.state, "counted"), lte(statementLine.bookedOn, day), contributionLine),
    )
    .groupBy(statementLine.accountId);

  const balances = await transaction
    .select({
      accountId: accountBalance.accountId,
      day: accountBalance.day,
      minor: accountBalance.balanceMinor,
      source: accountBalance.source,
      cashOnly: accountBalance.cashOnly,
    })
    .from(accountBalance)
    .where(lte(accountBalance.day, day))
    .orderBy(asc(accountBalance.day), asc(accountBalance.id));

  const imported = await transaction
    .select({
      accountId: statementImport.accountId,
      to: sql<string | null>`max(${statementImport.periodTo})::text`,
    })
    .from(statementImport)
    .where(eq(statementImport.status, "done"))
    .groupBy(statementImport.accountId);

  // Every distinct day an account has a statement balance, on or before `day`: the account page's
  // check compares the latest against the app's balance, and the earlier ones too, each at the end
  // of its own day.
  const statementDays = transaction
    .select({ accountId: accountBalance.accountId, day: accountBalance.day })
    .from(accountBalance)
    .where(and(eq(accountBalance.source, "statement"), lte(accountBalance.day, day)))
    .groupBy(accountBalance.accountId, accountBalance.day)
    .as("statement_days");

  const countedAtEachStatement = await transaction
    .select({ accountId: statementLine.accountId, day: statementDays.day, minor: summed() })
    .from(statementLine)
    .innerJoin(statementDays, eq(statementDays.accountId, statementLine.accountId))
    .where(
      and(
        eq(statementLine.state, "counted"),
        sql`${statementLine.bookedOn} <= ${statementDays.day}`,
      ),
    )
    .groupBy(statementLine.accountId, statementDays.day);

  const categories = accounts.some((row) => row.balanceCategoryId !== null)
    ? await namedCategories(transaction)
    : new Map<string, BalanceCategory>();

  // A loan's schedule (#286) is what it owes on any day, whatever its mode.
  const schedules = accounts.some((row) => row.kind === "loan")
    ? await schedulesOf(transaction)
    : new Map<string, ReadonlyArray<ScheduleRow>>();

  const countedOf = new Map(countedSums.map((row) => [row.accountId, row.minor]));
  const contributionsOf = new Map(contributionSums.map((row) => [row.accountId, row]));
  const importedOf = new Map(imported.map((row) => [row.accountId, row.to]));
  const notedOf = new Map<string, Array<DayBalance>>();
  // Per account, per day: of two statement balances on one day, the latest import's (`balances` is
  // ordered oldest first, by day then by id, so the last write for a day wins).
  const statementMinorOf = new Map<string, Map<string, number>>();

  for (const balance of balances) {
    if (balance.source === "statement") {
      const byDay = statementMinorOf.get(balance.accountId) ?? new Map<string, number>();

      byDay.set(balance.day, balance.minor);
      statementMinorOf.set(balance.accountId, byDay);
    } else if (!balance.cashOnly) {
      // The value of an investment account's cash alone (#253) is no balance of the account: it
      // makes its movement line (`./balance-lines`), which the balance counts.
      const noted = notedOf.get(balance.accountId) ?? [];

      noted.push({ day: balance.day, minor: balance.minor });
      notedOf.set(balance.accountId, noted);
    }
  }

  const countedAtOf = new Map<string, Map<string, number>>();

  for (const row of countedAtEachStatement) {
    const byDay = countedAtOf.get(row.accountId) ?? new Map<string, number>();

    byDay.set(row.day, row.minor);
    countedAtOf.set(row.accountId, byDay);
  }

  const statementsOf = (accountId: string): ReadonlyArray<StatementBalanceAt> => {
    const byDay = statementMinorOf.get(accountId);

    if (byDay === undefined) {
      return [];
    }

    const countedByDay = countedAtOf.get(accountId);

    return [...byDay.entries()]
      .sort(([dayA], [dayB]) => dayA.localeCompare(dayB))
      .map(([statementDay, minor]) => ({
        day: statementDay,
        minor,
        countedMinor: countedByDay?.get(statementDay) ?? 0,
      }));
  };

  return accounts.map((row): AccountFacts => ({
    account: record(row, institutions),
    institution: institutionOf(row, institutions) ?? null,
    balanceCategory:
      row.balanceCategoryId === null ? null : (categories.get(row.balanceCategoryId) ?? null),
    countedMinor: countedOf.get(row.id) ?? 0,
    contributions: {
      inMinor: contributionsOf.get(row.id)?.inMinor ?? 0,
      since: contributionsOf.get(row.id)?.since ?? null,
    },
    noted: notedOf.get(row.id) ?? [],
    schedule: row.kind === "loan" ? (schedules.get(row.id) ?? []) : [],
    statements: statementsOf(row.id),
    importedTo: importedOf.get(row.id) ?? null,
  }));
}

async function findAccount(transaction: UserTransaction, accountId: string) {
  if (!isId(accountId)) {
    return undefined;
  }

  const [row] = await transaction.select().from(account).where(eq(account.id, accountId));

  return row === undefined ? undefined : record(row, await institutionsIn(transaction));
}

async function hasEntries(transaction: UserTransaction, accountId: string): Promise<boolean> {
  const [line] = await transaction
    .select({ id: statementLine.id })
    .from(statementLine)
    .where(eq(statementLine.accountId, accountId))
    .limit(1);

  const [balance] = await transaction
    .select({ id: accountBalance.id })
    .from(accountBalance)
    .where(eq(accountBalance.accountId, accountId))
    .limit(1);

  return line !== undefined || balance !== undefined;
}

/**
 * The balance the account has noted on a day, if any: one a day, and one value of its cash alone
 * (`cashOnly`, #253), which an investment account kept by its lines notes.
 */
async function notedOn(
  transaction: UserTransaction,
  accountId: string,
  day: string,
  cashOnly: boolean,
) {
  const [found] = await transaction
    .select({ id: accountBalance.id, minor: accountBalance.balanceMinor })
    .from(accountBalance)
    .where(
      and(
        eq(accountBalance.accountId, accountId),
        eq(accountBalance.source, "noted"),
        eq(accountBalance.day, day),
        eq(accountBalance.cashOnly, cashOnly),
      ),
    )
    .limit(1);

  return found;
}

/** How many rows a query found, as a number. */
const rowsOf = (found: ReadonlyArray<{ readonly rows: number }>) => found[0]?.rows ?? 0;

/** What an account holds, as its deletion is decided from (#287). */
async function contentsOf(
  transaction: UserTransaction,
  accountId: string,
): Promise<AccountContents> {
  const lines = await transaction
    .select({ source: statementLine.source, rows: count() })
    .from(statementLine)
    .where(eq(statementLine.accountId, accountId))
    .groupBy(statementLine.source);

  const linesFrom = (source: (typeof lines)[number]["source"]) =>
    rowsOf(lines.filter((each) => each.source === source));

  const balances = await transaction
    .select({ rows: count() })
    .from(accountBalance)
    .where(eq(accountBalance.accountId, accountId));

  // An undone import took its lines with it, and a failed one never added any.
  const imports = await transaction
    .select({ rows: count() })
    .from(statementImport)
    .where(
      and(
        eq(statementImport.accountId, accountId),
        notInArray(statementImport.status, ["undone", "failed"]),
      ),
    );

  const cards = await transaction
    .select({ name: account.name })
    .from(account)
    .where(eq(account.settlesIntoAccountId, accountId))
    .orderBy(asc(account.name));

  const loans = await transaction
    .select({ name: subject.name })
    .from(subjectLoan)
    .innerJoin(subject, eq(subject.id, subjectLoan.subjectId))
    .where(eq(subjectLoan.accountId, accountId))
    .orderBy(asc(subject.name));

  const linked = await transaction
    .select({ name: subject.name })
    .from(subjectAccount)
    .innerJoin(subject, eq(subject.id, subjectAccount.subjectId))
    .where(eq(subjectAccount.accountId, accountId))
    .orderBy(asc(subject.name));

  return {
    lines: {
      import: linesFrom("import"),
      manual: linesFrom("manual"),
      balance: linesFrom("balance"),
      counterpart: linesFrom("counterpart"),
    },
    balances: rowsOf(balances),
    imports: rowsOf(imports),
    cards: cards.map((each) => each.name),
    subjects: [...new Set([...loans, ...linked].map((each) => each.name))],
  };
}

/** An account with what it holds and the rules turned on that name it, with what each becomes. */
async function deletionFacts(
  transaction: UserTransaction,
  found: AccountRecord,
): Promise<DeletionFacts> {
  const { rules } = await rulesIn(transaction);

  const naming = rules.flatMap((rule) => {
    // A rule whose lines are transfers with it (#214) would make none: it is turned off.
    const after: RuleAfterAccount | null = !rule.enabled
      ? null
      : rule.transfer?.account?.id === found.id
        ? { fate: "turned_off", conditions: rule.conditions }
        : afterAccountGone(rule.conditions, found.id);

    return after === null ? [] : [{ ...after, rule }];
  });

  return { account: found, contents: await contentsOf(transaction, found.id), rules: naming };
}

/** `AccountStore` on the user's tables, through `UserData`. */
export const DatabaseAccountStore = Layer.effect(
  AccountStore,
  Effect.gen(function* () {
    const userData = yield* UserData;

    return {
      facts: (owner, day) =>
        userData.transaction(owner, (transaction) => readFacts(transaction, day)),

      lines: (owner, accountId, { before, limit, day }) =>
        Effect.flatMap(
          // The user's holidays, which move a planned payment's due day (#454).
          holidaysOfUser(owner).pipe(Effect.provideService(UserData, userData)),
          ({ isHoliday }) =>
            userData.transaction(owner, async (transaction) => {
              if (!isId(accountId) || (before !== undefined && !isId(before))) {
                return { lines: [], olderMinor: 0, more: false };
              }

              // A cursor of another account's, or of no line, matches nothing: an empty page.
              const older = before === undefined ? undefined : olderThanLine(accountId, before);

              const rows = await transaction
                .select({
                  id: statementLine.id,
                  bookedOn: statementLine.bookedOn,
                  valueOn: statementLine.valueOn,
                  amountMinor: statementLine.amountMinor,
                  label: statementLine.label,
                  memo: statementLine.memo,
                  counterpartyName: statementLine.counterpartyName,
                  expiresOn: statementLine.expiresOn,
                  source: statementLine.source,
                })
                .from(statementLine)
                .where(and(counted(accountId), lte(statementLine.bookedOn, day), older))
                .orderBy(...NEWEST_FIRST)
                .limit(limit + 1);

              const shown = rows.slice(0, limit);

              // What each line's expense is for (#37), as the operations show it.
              const subjects = await subjectsOfLines(
                transaction,
                shown.map((line) => line.id),
              );

              // What each line paid of the planned payments (#454), in one read for the page.
              const planned = await plannedOfLines(
                transaction,
                shown.map((line) => line.id),
                isHoliday,
              );

              // The lines that are an operation's cash read as the operation (#455, #482).
              const { trades, cashMoves } = await operationsOfLines(
                transaction,
                shown.map((line) => line.id),
              );

              const lines = shown.map((line) => ({
                ...line,
                subjects: subjects.get(line.id) ?? [],
                planned: planned.get(line.id) ?? null,
                trade: trades.get(line.id) ?? null,
                cashMove: cashMoves.get(line.id) ?? null,
              }));

              const oldest = lines.at(-1);

              if (oldest === undefined) {
                return { lines, olderMinor: 0, more: false };
              }

              const [beyond] = await transaction
                .select({ minor: summed() })
                .from(statementLine)
                .where(and(counted(accountId), olderThan(keyOf(oldest))));

              return { lines, olderMinor: beyond?.minor ?? 0, more: rows.length > limit };
            }),
        ),

      moves: (owner, accountId, { from, to }) =>
        userData.transaction(owner, async (transaction) => {
          if (!isId(accountId)) {
            return { beforeMinor: 0, moves: [] };
          }

          const [before] = await transaction
            .select({ minor: summed() })
            .from(statementLine)
            .where(and(counted(accountId), lt(statementLine.bookedOn, from)));

          const moves = await transaction
            .select({ day: statementLine.bookedOn, minor: summed() })
            .from(statementLine)
            .where(
              and(
                counted(accountId),
                sql`${statementLine.bookedOn} between ${from}::date and ${to}::date`,
              ),
            )
            .groupBy(statementLine.bookedOn)
            .orderBy(asc(statementLine.bookedOn));

          return { beforeMinor: before?.minor ?? 0, moves };
        }),

      inOut: (owner, accountId, { from, to }) =>
        userData.transaction(owner, async (transaction) => {
          if (!isId(accountId)) {
            return { inMinor: 0, outMinor: 0 };
          }

          const [row] = await transaction
            .select({ inMinor: summedPositive(), outMinor: summedNegative() })
            .from(statementLine)
            .where(
              and(
                counted(accountId),
                sql`${statementLine.bookedOn} between ${from}::date and ${to}::date`,
              ),
            );

          return { inMinor: row?.inMinor ?? 0, outMinor: row?.outMinor ?? 0 };
        }),

      countedLines: (owner, accountId, day) =>
        userData.transaction(owner, async (transaction) => {
          if (!isId(accountId)) {
            return [];
          }

          return transaction
            .select({
              id: statementLine.id,
              bookedOn: statementLine.bookedOn,
              amountMinor: statementLine.amountMinor,
              label: statementLine.label,
              expiresOn: statementLine.expiresOn,
            })
            .from(statementLine)
            .where(and(counted(accountId), lte(statementLine.bookedOn, day)))
            .orderBy(...OLDEST_FIRST);
        }),

      months: (owner, accountId, day) =>
        userData.transaction(owner, async (transaction) => {
          if (!isId(accountId)) {
            return [];
          }

          const month = sql<string>`to_char(${statementLine.bookedOn}, 'YYYY-MM')`;

          return transaction
            .select({ month, lines: count(), minor: summed() })
            .from(statementLine)
            .where(and(counted(accountId), lte(statementLine.bookedOn, day)))
            .groupBy(month)
            .orderBy(sql`1 desc`);
        }),

      sidedLines: (owner, accountId, day) =>
        userData.transaction(owner, async (transaction) => {
          if (!isId(accountId)) {
            return [];
          }

          // A line is the side of one transfer at most: the joins give each line once.
          return transaction
            .select({
              id: statementLine.id,
              bookedOn: statementLine.bookedOn,
              amountMinor: statementLine.amountMinor,
              otherSideAccountId: otherSide.accountId,
            })
            .from(statementLine)
            .leftJoin(
              transfer,
              or(eq(transfer.inLineId, statementLine.id), eq(transfer.outLineId, statementLine.id)),
            )
            .leftJoin(
              otherSide,
              sql`${otherSide.id} = case when ${transfer.inLineId} = ${statementLine.id} then ${transfer.outLineId} else ${transfer.inLineId} end`,
            )
            .where(and(counted(accountId), lte(statementLine.bookedOn, day)))
            .orderBy(...OLDEST_FIRST);
        }),

      notedBalances: (owner, accountId) =>
        userData.transaction(owner, async (transaction) => {
          if (!isId(accountId)) {
            return [];
          }

          return transaction
            .select({ day: accountBalance.day, minor: accountBalance.balanceMinor })
            .from(accountBalance)
            .where(
              and(
                eq(accountBalance.accountId, accountId),
                eq(accountBalance.source, "noted"),
                // A value of an investment account's cash alone (#253) is none of its balances.
                eq(accountBalance.cashOnly, false),
              ),
            )
            .orderBy(asc(accountBalance.day));
        }),

      create: <E>(
        owner: string,
        decide: (
          accounts: ReadonlyArray<AccountRecord>,
          categories: ReadonlyArray<ChoosableCategory>,
          banks: ReadonlyArray<string>,
        ) => Result.Result<NewAccount, E>,
      ) =>
        userData
          .transaction(owner, async (transaction): Promise<Result.Result<AccountRecord, E>> => {
            // A benefit card's issuer and category classify the bank's top-ups below (#28).
            await takeCategoryTurn(transaction, owner);

            const accounts = await transaction.select().from(account);
            const institutions = await institutionsIn(transaction);
            const categories = await choosableCategories(transaction);

            const decided = decide(
              accounts.map((row) => record(row, institutions)),
              categories,
              bankNames(institutions),
            );

            if (Result.isFailure(decided)) {
              return Result.fail(decided.failure);
            }

            // Its bank, by name: the institution of that very name, made when the user has none.
            const { institution: bank, ...settings } = decided.success;

            const [created] = await transaction
              .insert(account)
              .values({
                userId: owner,
                ...settings,
                institutionId: await institutionIdIn(transaction, owner, bank),
              })
              .returning();

            if (created === undefined) {
              throw new Error("The insert returned no row.");
            }

            await classifyByMerchants(transaction, { every: true });

            return Result.succeed(record(created, await institutionsIn(transaction)));
          })
          .pipe(Effect.flatMap(Effect.fromResult)),

      update: <E>(
        owner: string,
        accountId: string,
        decide: (facts: EditFacts) => Result.Result<AccountChange, E>,
      ) =>
        userData
          .transaction(
            owner,
            async (transaction): Promise<Result.Result<AccountRecord, E | AccountNotFound>> => {
              // Its opening balance, mode and category shape its movement lines, made again below.
              await takeCategoryTurn(transaction, owner);

              const found = await findAccount(transaction, accountId);

              if (found === undefined) {
                return Result.fail(new AccountNotFound({ accountId }));
              }

              const accounts = await transaction.select().from(account);
              const institutions = await institutionsIn(transaction);

              const decided = decide({
                account: found,
                accounts: accounts.map((row) => record(row, institutions)),
                hasEntries: await hasEntries(transaction, accountId),
                categories: await choosableCategories(transaction),
                banks: bankNames(institutions),
                movementReceipts: await movementReceiptsIn(transaction, accountId),
              });

              if (Result.isFailure(decided)) {
                return Result.fail(decided.failure);
              }

              // Its bank, when the change names one, by name as `create` links it; left out, it
              // stays where it is.
              const { institution: bank, ...change } = decided.success;

              const institutionId =
                bank === undefined ? undefined : await institutionIdIn(transaction, owner, bank);

              const [changed] = await transaction
                .update(account)
                .set({ ...change, institutionId })
                .where(eq(account.id, accountId))
                .returning();

              if (changed === undefined) {
                return Result.fail(new AccountNotFound({ accountId }));
              }

              await remakeBalanceLines(transaction, owner);

              // A benefit card's issuer, days, cap and category shape what its top-ups are (#28),
              // as it was found: a category cleared or an issuer renamed sends them back too.
              await afterCardsChanged(transaction, owner, found.kind === "benefit" ? [found] : []);

              return Result.succeed(record(changed, await institutionsIn(transaction)));
            },
          )
          .pipe(Effect.flatMap(Effect.fromResult)),

      noteBalance: <E>(
        owner: string,
        accountId: string,
        decide: (account: AccountRecord) => Result.Result<DayBalance, E>,
      ) =>
        userData
          .transaction(
            owner,
            async (transaction): Promise<Result.Result<NotedBalance, E | AccountNotFound>> => {
              // The movement lines are made again in this transaction (`./balance-lines`); the
              // user's turn keeps two notes of the same day apart.
              await takeCategoryTurn(transaction, owner);

              const found = await findAccount(transaction, accountId);

              if (found === undefined) {
                return Result.fail(new AccountNotFound({ accountId }));
              }

              const decided = decide(found);

              if (Result.isFailure(decided)) {
                return Result.fail(decided.failure);
              }

              const noted = decided.success;
              // On an account kept by its lines, what is noted is its cash's value alone (#253).
              const cashOnly = found.mode === "lines";
              const taken = await notedOn(transaction, accountId, noted.day, cashOnly);

              // A balance already noted that day is corrected in place (#274): its movement line
              // stays its own, and gets a new entry if its amount changes.
              if (taken === undefined) {
                await transaction.insert(accountBalance).values({
                  userId: owner,
                  accountId,
                  day: noted.day,
                  balanceMinor: noted.minor,
                  source: "noted",
                  cashOnly,
                });
              } else {
                await transaction
                  .update(accountBalance)
                  .set({ balanceMinor: noted.minor })
                  .where(eq(accountBalance.id, taken.id));
              }

              await remakeBalanceLines(transaction, owner);

              return Result.succeed({ ...noted, replacedMinor: taken?.minor ?? null });
            },
          )
          .pipe(Effect.flatMap(Effect.fromResult)),

      removeBalance: <E>(
        owner: string,
        accountId: string,
        decide: (account: AccountRecord) => Result.Result<string, E>,
      ) =>
        userData
          .transaction(
            owner,
            async (transaction): Promise<Result.Result<DayBalance, E | BalanceKept>> => {
              await takeCategoryTurn(transaction, owner);

              const found = await findAccount(transaction, accountId);

              if (found === undefined) {
                return Result.fail(new AccountNotFound({ accountId }));
              }

              const decided = decide(found);

              if (Result.isFailure(decided)) {
                return Result.fail(decided.failure);
              }

              const day = decided.success;
              const taken = await notedOn(transaction, accountId, day, found.mode === "lines");

              if (taken === undefined) {
                return Result.fail(new BalanceNotNoted({ accountId, day }));
              }

              // A receipt goes with its line: one on the movement is deleted by the user first,
              // never unsaid (#347). None is attached to a movement any more.
              const receipts = await movementReceiptsIn(transaction, accountId, taken.id);

              if (receipts.length > 0) {
                return Result.fail(new MovementHoldsReceipts({ accountId, receipts }));
              }

              // Its movement line goes with it (`on delete cascade`), and the line's parts; the
              // entry left with none, and the next balance's movement, go in the remake.
              await transaction.delete(accountBalance).where(eq(accountBalance.id, taken.id));
              await remakeBalanceLines(transaction, owner);

              return Result.succeed({ day, minor: taken.minor });
            },
          )
          .pipe(Effect.flatMap(Effect.fromResult)),

      setLineExpiry: <E>(
        owner: string,
        lineId: string,
        decide: (line: LineFacts) => Result.Result<string | null, E>,
      ) =>
        userData
          .transaction(
            owner,
            async (transaction): Promise<Result.Result<LineExpiry, E | LineNotFound>> => {
              if (!isId(lineId)) {
                return Result.fail(new LineNotFound({ lineId }));
              }

              // Row-level security keeps another user's line out: as good as unknown. The line is
              // locked until the write, so that a concurrent change of it waits.
              const [found] = await transaction
                .select({
                  id: statementLine.id,
                  bookedOn: statementLine.bookedOn,
                  amountMinor: statementLine.amountMinor,
                  state: statementLine.state,
                  expiresOn: statementLine.expiresOn,
                  account,
                })
                .from(statementLine)
                .innerJoin(account, eq(account.id, statementLine.accountId))
                .where(eq(statementLine.id, lineId))
                .for("update", { of: statementLine });

              if (found === undefined) {
                return Result.fail(new LineNotFound({ lineId }));
              }

              const decided = decide({
                ...found,
                account: record(found.account, await institutionsIn(transaction)),
              });

              if (Result.isFailure(decided)) {
                return Result.fail(decided.failure);
              }

              const [changed] = await transaction
                .update(statementLine)
                .set({ expiresOn: decided.success })
                .where(eq(statementLine.id, lineId))
                .returning({
                  accountId: statementLine.accountId,
                  expiresOn: statementLine.expiresOn,
                });

              return changed === undefined
                ? Result.fail(new LineNotFound({ lineId }))
                : Result.succeed({ lineId, ...changed });
            },
          )
          .pipe(Effect.flatMap(Effect.fromResult)),

      deletion: (owner, accountId) =>
        userData
          .transaction(
            owner,
            async (transaction): Promise<Result.Result<DeletionFacts, AccountNotFound>> => {
              const found = await findAccount(transaction, accountId);

              return found === undefined
                ? Result.fail(new AccountNotFound({ accountId }))
                : Result.succeed(await deletionFacts(transaction, found));
            },
          )
          .pipe(Effect.flatMap(Effect.fromResult)),

      remove: <E>(
        owner: string,
        accountId: string,
        decide: (facts: DeletionFacts) => Result.Result<void, E>,
      ) =>
        userData
          .transaction(
            owner,
            async (transaction): Promise<Result.Result<DeletionFacts, E | AccountNotFound>> => {
              if (!isId(accountId)) {
                return Result.fail(new AccountNotFound({ accountId }));
              }

              // Locked before it is read: a line, a balance or an import landing on it waits for
              // this transaction, and finds it gone, rather than going with it uncounted.
              const [row] = await transaction
                .select()
                .from(account)
                .where(eq(account.id, accountId))
                .for("update");

              if (row === undefined) {
                return Result.fail(new AccountNotFound({ accountId }));
              }

              const facts = await deletionFacts(
                transaction,
                record(row, await institutionsIn(transaction)),
              );

              const decided = decide(facts);

              if (Result.isFailure(decided)) {
                return Result.fail(decided.failure);
              }

              // Each rule as `afterAccountGone` says: one kept to the account's lines would match
              // nothing, and is turned off; one that left them out loses that condition, true of
              // every line once the account is gone, and stays on, matching the same lines.
              for (const each of facts.rules) {
                const change =
                  each.fate === "turned_off" ? { enabled: false } : { conditions: each.conditions };

                await transaction.update(rule).set(change).where(eq(rule.id, each.rule.id));
              }

              // A loan's schedule goes with it (#286): the lines that paid its instalments, on
              // other accounts, are each a whole expense again first.
              await freeScheduleLines(transaction, accountId);

              // Its undone and failed imports, and an agent's upload for it, go with it.
              await transaction.delete(account).where(eq(account.id, accountId));

              return Result.succeed(facts);
            },
          )
          .pipe(Effect.flatMap(Effect.fromResult)),
    };
  }),
);
