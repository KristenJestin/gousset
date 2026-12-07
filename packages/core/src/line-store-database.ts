import {
  account,
  category,
  entry,
  entryPart,
  entrySubject,
  loanInstalment,
  statementImport,
  statementLine,
  subject,
} from "@gousset/db/schema/ledger";
import { UserData } from "@gousset/db/user-data";
import type { UserTransaction } from "@gousset/db/user-data";
import {
  and,
  asc,
  eq,
  exists,
  gte,
  inArray,
  isNotNull,
  lte,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect, Layer } from "effect";

import { receiptsOfLineIn } from "./attachments/attachments";
import { categoriesOfLines } from "./category-store-database";
import { banksOfLines } from "./merchants/bank-lines";
import type { LineBank } from "./merchants/bank-lines";
import { linesOfMerchant, merchantsOfLines } from "./merchants/line-merchant";
import type { NamedMerchant, RestOf } from "./merchants/line-merchant";
import type { LineCategory } from "./category-store";
import { maybeRefundsAmong, refundsWithAmong } from "./expenses/expenses";
import { institutionNameOf } from "./institutions/columns";
import { tradesOfLines } from "./investments/line-trades";
import type { LineTrade } from "./investments/line-trades";
import { NEWEST_FIRST, olderThan } from "./line-order";
import { LineStore } from "./line-store";
import { isValueMovement } from "./value-entries";
import { subtreeOf } from "./subjects/counting";
import { instalmentsOfLines } from "./loans/loans";
import type { IsHoliday } from "./planned/occurrences";
import { plannedOfLines } from "./planned/paying";
import type { LinePlanned } from "./planned/paying";
import { holidaysOfUser } from "./planned/planned";
import { paybackSubjectsOfLines } from "./subjects/payback";
import type { SubjectName } from "./subjects/counting";
import { attachedToAny, subjectNodesIn } from "./subjects/subjects";
import { linesWithSeveralCandidates } from "./transfers/pair-lines";
import type { FoundLine, FoundLineDetail, LineQuery } from "./line-store";

// Every line of the user's, through `UserData` only (docs/data-model.md, "Ownership and
// isolation"). Every value goes in as a parameter, never into the SQL's text.
//
// The text is searched with `ilike` and no index of its own: under row-level security Postgres
// applies a condition whose operator is not leakproof (`ilike`, pg_trgm's) only after the policy's,
// so a trigram index is never used (docs/data-model.md, "Statement lines", measured for #21). The
// policy's `user_id` picks the user's rows by index; the text is then read on each.

/** A uuid, as the database writes them: anything else names no row, and would fail the query. */
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

const isId = (id: string) => UUID.test(id);

/** The text a search reads: the label, the memo and the counterparty's name, as one. */
const searched = sql`(${statementLine.label} || ' ' || coalesce(${statementLine.memo}, '') || ' ' || coalesce(${statementLine.counterpartyName}, ''))`;

/** `%`, `_` and `\` are themselves in a search, not `like`'s wildcards. */
const substring = (text: string) => `%${text.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`;

/**
 * The lines whose expense or income holds a note with `text` (#457): read apart, once, rather than
 * looked up for each line the search reads.
 */
async function linesNoted(
  transaction: UserTransaction,
  text: string,
): Promise<ReadonlyArray<string>> {
  const rows = await transaction
    .selectDistinct({ lineId: entryPart.lineId })
    .from(entry)
    .innerJoin(entryPart, eq(entryPart.entryId, entry.id))
    .where(sql`${entry.note} ilike ${substring(text)}`);

  return rows.map((row) => row.lineId);
}

/** Each noted line's note (#457): a split line's entries hold the same one. */
async function notesOfLines(
  transaction: UserTransaction,
  lineIds: ReadonlyArray<string>,
): Promise<ReadonlyMap<string, string>> {
  if (lineIds.length === 0) {
    return new Map();
  }

  const rows = await transaction
    .selectDistinct({ lineId: entryPart.lineId, note: entry.note })
    .from(entryPart)
    .innerJoin(entry, eq(entry.id, entryPart.entryId))
    .where(and(inArray(entryPart.lineId, [...lineIds]), isNotNull(entry.note)));

  return new Map(rows.flatMap((row) => (row.note === null ? [] : [[row.lineId, row.note]])));
}

/** The text is in the line's own words, or in the note of one of the lines `noted`. */
function textCondition(text: string, noted: ReadonlyArray<string>): SQL {
  const own = sql`${searched} ilike ${substring(text)}`;

  // One array parameter however many lines (uuids hold no comma).
  return noted.length === 0
    ? own
    : sql`(${own} or ${statementLine.id} = any(string_to_array(${noted.join(",")}, ',')::uuid[]))`;
}

type AccountColumns = {
  readonly id: string;
  readonly name: string;
  readonly institution: string | null;
  readonly currency: string;
};

/** The amount's bounds, by the currency of each line's account: one condition per account. */
function amountCondition(
  accounts: ReadonlyArray<AccountColumns>,
  bounds: NonNullable<LineQuery["amount"]>,
): SQL {
  const absolute = sql`abs(${statementLine.amountMinor})`;

  const each = accounts.flatMap(({ id, currency }) => {
    const bound = bounds(currency);

    if (bound === null) {
      return [];
    }

    const condition = and(
      eq(statementLine.accountId, id),
      bound.minMinor === null ? undefined : sql`${absolute} >= ${bound.minMinor}`,
      bound.maxMinor === null ? undefined : sql`${absolute} <= ${bound.maxMinor}`,
    );

    return condition === undefined ? [] : [condition];
  });

  return or(...each) ?? sql`false`;
}

/**
 * A line whose entry is still where the import put it, in its kind's fallback: to classify, by its
 * payment part. A refund part follows its expense's entry, reviewed through the expense's own line
 * (#35). A noted balance's movement in its account's own category is not (#31): the user chose that
 * category. Nor is a line paying a loan's instalment (#286): its day and amount are the schedule's,
 * as sure as a rule; freed, it is to classify again.
 */
const byDefault = and(
  exists(
    sql`(select 1 from ${entryPart} inner join ${entry} on ${entry.id} = ${entryPart.entryId} where ${entryPart.lineId} = ${statementLine.id} and ${entryPart.role} = 'payment' and ${entry.classifiedBy} = 'default' and not (${statementLine.source} = 'balance' and coalesce(${entry.categoryId} = (select ${account.balanceCategoryId} from ${account} where ${account.id} = ${statementLine.accountId}), false)))`,
  ),
  notExists(
    sql`(select 1 from ${loanInstalment} where ${loanInstalment.lineId} = ${statementLine.id})`,
  ),
);

/** A condition on a line's entries: one is in any of `categoryIds` (a category and its children). */
function inCategories(lineId: SQL, categoryIds: ReadonlyArray<string>): SQL {
  return categoryIds.length === 0
    ? sql`false`
    : sql`exists (select 1 from ${entryPart} p join ${entry} e on e.id = p.entry_id where p.line_id = ${lineId} and e.category_id in (${sql.join(
        categoryIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )}))`;
}

function conditions(
  accounts: ReadonlyArray<AccountColumns>,
  query: LineQuery,
  scope: {
    readonly subtree: ReadonlyArray<string> | null;
    readonly merchantLines: ReadonlyArray<string> | null;
    readonly categories: ReadonlyArray<string> | null;
    readonly noted: ReadonlyArray<string>;
  },
) {
  const ofState = eq(statementLine.state, query.state);
  const ids = query.alsoLineIds.filter(isId);
  const only = query.onlyLineIds?.filter(isId);

  return and(
    query.state === "held"
      ? or(
          ofState,
          and(
            eq(statementLine.state, "counted"),
            ids.length > 0 ? or(inArray(statementLine.id, ids), byDefault) : byDefault,
          ),
        )
      : ofState,
    lte(statementLine.bookedOn, query.to),
    query.from === null ? undefined : gte(statementLine.bookedOn, query.from),
    query.accountId === null ? undefined : eq(statementLine.accountId, query.accountId),
    scope.subtree === null ? undefined : attachedToAny(sql`${statementLine.id}`, scope.subtree),
    scope.merchantLines === null
      ? undefined
      : scope.merchantLines.length === 0
        ? sql`false`
        : inArray(statementLine.id, [...scope.merchantLines]),
    scope.categories === null
      ? undefined
      : inCategories(sql`${statementLine.id}`, scope.categories),
    query.text === null ? undefined : textCondition(query.text, scope.noted),
    query.amount === null ? undefined : amountCondition(accounts, query.amount),
    only === undefined
      ? undefined
      : only.length === 0
        ? sql`false`
        : inArray(statementLine.id, only),
  );
}

const lineColumns = {
  id: statementLine.id,
  bookedOn: statementLine.bookedOn,
  valueOn: statementLine.valueOn,
  label: statementLine.label,
  memo: statementLine.memo,
  counterpartyName: statementLine.counterpartyName,
  amountMinor: statementLine.amountMinor,
  state: statementLine.state,
  accountId: account.id,
  accountName: account.name,
  institution: institutionNameOf(account.institutionId),
  currency: account.currency,
  source: statementLine.source,
  accountKind: account.kind,
};

type LineColumns = {
  readonly id: string;
  readonly bookedOn: string;
  readonly valueOn: string | null;
  readonly label: string;
  readonly memo: string | null;
  readonly counterpartyName: string | null;
  readonly amountMinor: number;
  readonly state: "counted" | "held" | "discarded";
  readonly accountId: string;
  readonly accountName: string;
  readonly institution: string | null;
  readonly currency: string;
  readonly source: "import" | "manual" | "balance" | "counterpart";
  readonly accountKind: string;
};

/** Each line's entries' subjects, each once, by name (#37); an account's lines read them too. */
export async function subjectsOfLines(
  transaction: UserTransaction,
  lineIds: ReadonlyArray<string>,
): Promise<ReadonlyMap<string, ReadonlyArray<SubjectName>>> {
  if (lineIds.length === 0) {
    return new Map();
  }

  const rows = await transaction
    .selectDistinct({ lineId: entryPart.lineId, id: subject.id, name: subject.name })
    .from(entryPart)
    .innerJoin(entrySubject, eq(entrySubject.entryId, entryPart.entryId))
    .innerJoin(subject, eq(subject.id, entrySubject.subjectId))
    .where(inArray(entryPart.lineId, [...lineIds]))
    .orderBy(asc(subject.name), asc(subject.id));

  const byLine = new Map<string, Array<SubjectName>>();

  for (const row of rows) {
    byLine.set(row.lineId, [...(byLine.get(row.lineId) ?? []), { id: row.id, name: row.name }]);
  }

  return byLine;
}

/**
 * A row of `lineColumns`, with its category, merchant and subjects; a discarded one is never asked
 * for.
 */
function found(
  row: LineColumns,
  category: LineCategory | null,
  merchant: NamedMerchant | null,
  restOf: RestOf | null,
  bank: LineBank | null,
  maybeRefund: boolean,
  subjects: ReadonlyArray<SubjectName>,
  payback: SubjectName | null,
  planned: LinePlanned | null,
  trade: LineTrade | null,
  note: string | null,
  refundsWith: ReadonlyArray<string> = [],
): FoundLine {
  return {
    id: row.id,
    bookedOn: row.bookedOn,
    valueOn: row.valueOn,
    label: row.label,
    memo: row.memo,
    counterpartyName: row.counterpartyName,
    amountMinor: row.amountMinor,
    state: row.state === "held" ? "held" : "counted",
    account: {
      id: row.accountId,
      name: row.accountName,
      institution: row.institution,
      currency: row.currency,
    },
    category,
    merchant,
    restOf,
    bank,
    fromBalance: row.source === "balance",
    valueChange: isValueMovement(row.source, row.accountKind),
    subjects,
    payback,
    maybeRefund,
    refundsWith,
    planned,
    trade,
    note,
  };
}

// The accounts are read apart, not joined: a user has tens of them, and with a join Postgres reads
// each account's lines in turn, about three times the pages of reading the user's lines once by
// `user_id` (measured for #21 on 30,000 lines: 60 ms against 22 ms for a text search).
async function search(transaction: UserTransaction, query: LineQuery, isHoliday: IsHoliday) {
  if (
    (query.accountId !== null && !isId(query.accountId)) ||
    (query.subjectId !== null && !isId(query.subjectId)) ||
    (query.merchantId !== null && !isId(query.merchantId)) ||
    (query.categoryId !== null && !isId(query.categoryId))
  ) {
    return { lines: [], total: 0 };
  }

  // A subject's lines are its descendants' too (#37): the user has 200 subjects at most.
  const subtree =
    query.subjectId === null
      ? null
      : [...subtreeOf(await subjectNodesIn(transaction), query.subjectId)];

  // A merchant's lines are read as the list names them (#415); a category's are its children's too,
  // one level down (a third is refused, docs/data-model.md).
  const merchantLines =
    query.merchantId === null ? null : await linesOfMerchant(transaction, query.merchantId);

  const categoryId = query.categoryId;

  const categoryTree =
    categoryId === null
      ? null
      : (
          await transaction
            .select({ id: category.id })
            .from(category)
            .where(or(eq(category.id, categoryId), eq(category.parentId, categoryId)))
        ).map((row) => row.id);

  const accounts = await transaction
    .select({
      id: account.id,
      name: account.name,
      institution: institutionNameOf(account.institutionId),
      currency: account.currency,
      kind: account.kind,
    })
    .from(account);

  const accountOf = new Map(accounts.map((each) => [each.id, each]));
  const noted = query.text === null ? [] : await linesNoted(transaction, query.text);

  const where = conditions(accounts, query, {
    subtree,
    merchantLines,
    categories: categoryTree,
    noted,
  });

  const { after } = query;

  const older = after === null ? undefined : olderThan(after);

  const rows = await transaction
    .select({
      id: statementLine.id,
      bookedOn: statementLine.bookedOn,
      valueOn: statementLine.valueOn,
      label: statementLine.label,
      memo: statementLine.memo,
      counterpartyName: statementLine.counterpartyName,
      amountMinor: statementLine.amountMinor,
      state: statementLine.state,
      accountId: statementLine.accountId,
      source: statementLine.source,
    })
    .from(statementLine)
    .where(and(where, older))
    .orderBy(...NEWEST_FIRST)
    .limit(query.limit);

  const [counted] = await transaction
    .select({ total: sql<number>`count(*)::int`.mapWith(Number) })
    .from(statementLine)
    .where(where);

  const categories = await categoriesOfLines(
    transaction,
    rows.map((row) => row.id),
  );

  const subjects = await subjectsOfLines(
    transaction,
    rows.map((row) => row.id),
  );

  const paybacks = await paybackSubjectsOfLines(
    transaction,
    rows.map((row) => row.id),
  );

  const planned = await plannedOfLines(
    transaction,
    rows.map((row) => row.id),
    isHoliday,
  );

  const trades = await tradesOfLines(
    transaction,
    rows.map((row) => row.id),
  );

  const notes = await notesOfLines(
    transaction,
    rows.map((row) => row.id),
  );

  // A trade's cash line names no one: it reads as the trade (#455).
  const naming = rows.filter((row) => !trades.has(row.id));
  const named = await merchantsOfLines(transaction, naming);
  const banks = await banksOfLines(transaction, naming, new Set(named.merchants.keys()));

  const maybeRefunds = await maybeRefundsAmong(
    transaction,
    rows.flatMap((row) => (row.amountMinor > 0 && row.state === "counted" ? [row.id] : [])),
  );

  // The lines to review list the refunds of one purchase proposed together once (#207).
  const refundsWith =
    query.state === "held"
      ? await refundsWithAmong(transaction, [...maybeRefunds])
      : new Map<string, ReadonlyArray<string>>();

  // Every line's account is the user's (a composite foreign key) and so among those just read.
  const lines = rows.flatMap((row) => {
    const owned = accountOf.get(row.accountId);

    return owned === undefined
      ? []
      : [
          found(
            {
              ...row,
              accountName: owned.name,
              institution: owned.institution,
              currency: owned.currency,
              accountKind: owned.kind,
            },
            categories.get(row.id) ?? null,
            named.merchants.get(row.id) ?? null,
            named.rests.get(row.id) ?? null,
            banks.get(row.id) ?? null,
            maybeRefunds.has(row.id),
            subjects.get(row.id) ?? [],
            paybacks.get(row.id) ?? null,
            planned.get(row.id) ?? null,
            trades.get(row.id) ?? null,
            notes.get(row.id) ?? null,
            refundsWith.get(row.id) ?? [],
          ),
        ];
  });

  return { lines, total: counted?.total ?? 0 };
}

const duplicate = alias(statementLine, "duplicate");
const duplicateAccount = alias(account, "duplicate_account");

async function show(
  transaction: UserTransaction,
  lineId: string,
  day: string,
  isHoliday: IsHoliday,
): Promise<FoundLineDetail | undefined> {
  if (!isId(lineId)) {
    return undefined;
  }

  const [row] = await transaction
    .select({
      ...lineColumns,
      originalAmountMinor: statementLine.originalAmountMinor,
      originalCurrency: statementLine.originalCurrency,
      counterpartyIban: statementLine.counterpartyIban,
      expiresOn: statementLine.expiresOn,
      duplicateId: duplicate.id,
      duplicateBookedOn: duplicate.bookedOn,
      duplicateLabel: duplicate.label,
      duplicateAmountMinor: duplicate.amountMinor,
      duplicateCurrency: duplicateAccount.currency,
      importId: statementImport.id,
      fileName: statementImport.fileName,
      format: statementImport.format,
      importedAt: statementImport.createdAt,
      periodFrom: statementImport.periodFrom,
      periodTo: statementImport.periodTo,
    })
    .from(statementLine)
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .leftJoin(duplicate, eq(duplicate.id, statementLine.duplicateOfLineId))
    .leftJoin(duplicateAccount, eq(duplicateAccount.id, duplicate.accountId))
    .leftJoin(statementImport, eq(statementImport.id, statementLine.importId))
    .where(
      and(
        eq(statementLine.id, lineId),
        inArray(statementLine.state, ["counted", "held"]),
        lte(statementLine.bookedOn, day),
      ),
    );

  if (row === undefined) {
    return undefined;
  }

  const categories = await categoriesOfLines(transaction, [row.id]);
  const subjects = await subjectsOfLines(transaction, [row.id]);
  const paybacks = await paybackSubjectsOfLines(transaction, [row.id]);
  const receipts = await receiptsOfLineIn(transaction, row.id);
  const trades = await tradesOfLines(transaction, [row.id]);
  const naming = trades.has(row.id) ? [] : [row];
  const named = await merchantsOfLines(transaction, naming);
  const banks = await banksOfLines(transaction, naming, new Set(named.merchants.keys()));
  const maybeRefunds = await maybeRefundsAmong(transaction, [row.id]);
  const instalments = await instalmentsOfLines(transaction, [row.id]);
  const planned = await plannedOfLines(transaction, [row.id], isHoliday);
  const notes = await notesOfLines(transaction, [row.id]);

  return {
    ...found(
      row,
      categories.get(row.id) ?? null,
      named.merchants.get(row.id) ?? null,
      named.rests.get(row.id) ?? null,
      banks.get(row.id) ?? null,
      maybeRefunds.has(row.id),
      subjects.get(row.id) ?? [],
      paybacks.get(row.id) ?? null,
      planned.get(row.id) ?? null,
      trades.get(row.id) ?? null,
      notes.get(row.id) ?? null,
    ),
    instalment: instalments.get(row.id) ?? null,
    source: row.source,
    originalAmountMinor: row.originalAmountMinor,
    originalCurrency: row.originalCurrency,
    counterpartyIban: row.counterpartyIban,
    expiresOn: row.expiresOn,
    receipts,
    duplicateOf:
      row.duplicateId === null ||
      row.duplicateBookedOn === null ||
      row.duplicateLabel === null ||
      row.duplicateAmountMinor === null ||
      row.duplicateCurrency === null
        ? null
        : {
            id: row.duplicateId,
            bookedOn: row.duplicateBookedOn,
            label: row.duplicateLabel,
            amountMinor: row.duplicateAmountMinor,
            currency: row.duplicateCurrency,
          },
    import:
      row.importId === null ||
      row.fileName === null ||
      row.format === null ||
      row.importedAt === null
        ? null
        : {
            id: row.importId,
            fileName: row.fileName,
            format: row.format,
            importedAt: row.importedAt.toISOString(),
            periodFrom: row.periodFrom,
            periodTo: row.periodTo,
          },
  };
}

/** `LineStore` on the user's tables, through `UserData`. */
export const DatabaseLineStore = Layer.effect(
  LineStore,
  Effect.gen(function* () {
    const userData = yield* UserData;

    // The user's holidays, which move a planned payment's due day (#454).
    const holidays = (owner: string) =>
      holidaysOfUser(owner).pipe(Effect.provideService(UserData, userData));

    return {
      search: (owner, query) =>
        Effect.flatMap(holidays(owner), ({ isHoliday }) =>
          userData.transaction(owner, (transaction) => search(transaction, query, isHoliday)),
        ),

      show: (owner, lineId, day) =>
        Effect.flatMap(holidays(owner), ({ isHoliday }) =>
          userData.transaction(owner, (transaction) => show(transaction, lineId, day, isHoliday)),
        ),

      severalCandidates: (owner, day) =>
        userData.transaction(owner, (transaction) => linesWithSeveralCandidates(transaction, day)),
    };
  }),
);
