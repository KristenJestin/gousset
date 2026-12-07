import { investmentOperation, security, securityName } from "@gousset/db/schema/investments";
import { statementImport, statementLine } from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import type { OperationKind } from "@gousset/import";
import { and, asc, count, eq, gt, gte, inArray, isNull, like, lte, or, sql } from "drizzle-orm";
import { Result } from "effect";

import { parseIsin } from "../investments/isin";
import { OPERATION } from "./operation-keys";

// The securities a broker's file names without their ISIN (#453; docs/data-model.md, v0.6): the
// import asks the user, once per name, which ISIN each is, and keeps the answer in the user's own
// list (`security_name`), so that the broker's next file is read alone. A name never answered keeps
// its rows waiting: nothing is guessed. The user reads that list, changes an ISIN given by mistake or
// forgets it, the next file naming it then asking again (#472); neither moves what is saved.

/** The kinds whose security an operation must name: a fee may name none. */
const NAMED: ReadonlySet<OperationKind> = new Set(["purchase", "sale", "dividend"]);

/**
 * A name as compared: trimmed, its inner spaces made one, in upper case. A broker writes a fund's
 * name in the case and spacing of its export, which may change from one export to the next; two
 * securities whose names differ only so are none a broker lists apart.
 */
export function securityNameKey(name: string): string {
  return name.trim().replaceAll(/\s+/g, " ").toUpperCase();
}

/** What a row of a broker's file says of its security. */
type Named = {
  readonly kind: OperationKind;
  readonly isin: string | null;
  readonly securityName: string | null;
};

/** The name a row asks for, when it names its security without its ISIN. */
function askedBy(row: Named): string | null {
  return row.isin === null && NAMED.has(row.kind) && row.securityName !== null
    ? row.securityName
    : null;
}

/** The names as compared that a file's rows ask, once each. */
export function namesAskedIn(rows: ReadonlyArray<Named>): ReadonlyArray<string> {
  return [
    ...new Set(
      rows.flatMap((row) => {
        const name = askedBy(row);

        return name === null ? [] : [securityNameKey(name)];
      }),
    ),
  ];
}

/**
 * A file's rows with the ISINs the user gave for their names (`known`, by the name as compared), or
 * the names still to ask, as the file first writes each, in its order.
 */
export function namedOperations<Row extends Named>(
  rows: ReadonlyArray<Row>,
  known: ReadonlyMap<string, string>,
): { readonly rows: ReadonlyArray<Row> } | { readonly asked: ReadonlyArray<string> } {
  const asked = new Map<string, string>();

  const filled = rows.map((row) => {
    const name = askedBy(row);

    if (name === null) {
      return row;
    }

    const key = securityNameKey(name);
    const isin = known.get(key);

    if (isin === undefined) {
      if (!asked.has(key)) {
        asked.set(key, name.trim());
      }

      return row;
    }

    return { ...row, isin };
  });

  return asked.size > 0 ? { asked: [...asked.values()] } : { rows: filled };
}

/** An answer: the ISIN the user gives for a name the import asked. */
export type SecurityNameAnswer = { readonly name: string; readonly isin: string };

/**
 * The answers kept (each name as compared, its ISIN checked and written upper case without spaces),
 * or the first answer refused: an ISIN whose check digit does not hold (ISO 6166), or a name the
 * import did not ask.
 */
export function askedAnswers(
  asked: ReadonlyArray<string>,
  answers: ReadonlyArray<SecurityNameAnswer>,
):
  | { readonly kept: ReadonlyArray<SecurityNameAnswer> }
  | { readonly refused: { readonly invalidIsin: string } | { readonly notAsked: string } } {
  const askedKeys = new Set(asked.map(securityNameKey));
  const kept = new Map<string, string>();

  for (const answer of answers) {
    const name = securityNameKey(answer.name);

    if (!askedKeys.has(name)) {
      return { refused: { notAsked: answer.name } };
    }

    const isin = parseIsin(answer.isin);

    if (Result.isFailure(isin)) {
      return { refused: { invalidIsin: answer.isin } };
    }

    kept.set(name, isin.success);
  }

  return { kept: [...kept].map(([name, isin]) => ({ name, isin })) };
}

/** The names asked that the user has given no ISIN for (`known`, by the name as compared). */
export function stillAsked(
  asked: ReadonlyArray<string>,
  known: ReadonlyMap<string, string>,
): ReadonlyArray<string> {
  return asked.filter((name) => !known.has(securityNameKey(name)));
}

/** The ISINs the user gave for these names as compared, by name. */
export async function knownIsins(
  transaction: UserTransaction,
  names: ReadonlyArray<string>,
): Promise<ReadonlyMap<string, string>> {
  if (names.length === 0) {
    return new Map();
  }

  const rows = await transaction
    .select({ name: securityName.name, isin: securityName.isin })
    .from(securityName)
    .where(inArray(securityName.name, [...names]));

  return new Map(rows.map((row) => [row.name, row.isin]));
}

/** Keeps the user's answers: a name answered again takes the new ISIN. */
export async function rememberIsins(
  transaction: UserTransaction,
  owner: string,
  answers: ReadonlyArray<SecurityNameAnswer>,
): Promise<void> {
  if (answers.length === 0) {
    return;
  }

  await transaction
    .insert(securityName)
    .values(answers.map((answer) => ({ userId: owner, name: answer.name, isin: answer.isin })))
    .onConflictDoUpdate({
      target: [securityName.userId, securityName.name],
      set: { isin: sql`excluded.isin`, updatedAt: new Date() },
    });
}

/**
 * The ISINs the user gave, by the name as compared, in the names' order (#472): all of them, or those
 * of the names that come after `after`.
 */
export async function givenIsins(
  transaction: UserTransaction,
  after?: string,
): Promise<Array<SecurityNameAnswer>> {
  return transaction
    .select({ name: securityName.name, isin: securityName.isin })
    .from(securityName)
    .where(after === undefined ? undefined : gt(securityName.name, after))
    .orderBy(asc(securityName.name));
}

/** The operations saved under an ISIN a name had, which a file repeating them would add again. */
export type RepeatableOperations = { readonly isin: string; readonly operations: number };

/** Names given other ISINs (#472), and what that leaves under the ISINs they had. */
export type SecurityNamesChanged = {
  readonly changed: ReadonlyArray<SecurityNameAnswer>;
  /** One for each ISIN replaced that has such operations. */
  readonly repeatable: ReadonlyArray<RepeatableOperations>;
};

/**
 * The imported operations of these ISINs' securities whose dedup key holds the ISIN: those a broker's
 * reference does not key (`operationDedupKeys`). An operation entered by hand has no key. No row
 * keeps the name its file gave, so a security's operations are counted whatever named it.
 */
async function repeatableUnder(
  transaction: UserTransaction,
  isins: ReadonlyArray<string>,
): Promise<Array<RepeatableOperations>> {
  if (isins.length === 0) {
    return [];
  }

  const rows = await transaction
    .select({ isin: security.isin, operations: count() })
    .from(investmentOperation)
    .innerJoin(security, eq(security.id, investmentOperation.securityId))
    .innerJoin(statementLine, eq(statementLine.id, investmentOperation.lineId))
    .where(and(inArray(security.isin, [...isins]), like(statementLine.dedupKey, `${OPERATION}%`)))
    .groupBy(security.isin)
    .orderBy(asc(security.isin));

  return rows.flatMap(({ isin, operations }) => (isin === null ? [] : [{ isin, operations }]));
}

/** The name a change found no answer for, kept past the savepoint it undoes. */
type Unanswered = { name: string | null };

/**
 * Gives names already answered another ISIN, all or none; the first name with no answer otherwise.
 * `answers` are checked, their names as compared. An update alone, never an insert: a name forgotten
 * while this runs stays forgotten.
 */
export async function changeIsins(
  transaction: UserTransaction,
  answers: ReadonlyArray<SecurityNameAnswer>,
): Promise<SecurityNamesChanged | { readonly notAnswered: string }> {
  const missing: Unanswered = { name: null };
  const replaced = new Set<string>();

  try {
    await transaction.transaction(async (savepoint) => {
      // In one order, so that two changes of the same names take turns.
      for (const answer of answers.toSorted((a, b) => a.name.localeCompare(b.name))) {
        const [row] = await savepoint
          .update(securityName)
          .set({ isin: answer.isin })
          .where(eq(securityName.name, answer.name))
          // The ISIN it had, as this very update found it (Postgres 18's `old`).
          .returning({ was: sql<string>`old.isin` });

        if (row === undefined) {
          missing.name = answer.name;
          savepoint.rollback();
        } else if (row.was !== answer.isin) {
          replaced.add(row.was);
        }
      }
    });
  } catch (error) {
    // The savepoint undone for a name with no answer; any other failure goes on.
    if (missing.name !== null) {
      return { notAnswered: missing.name };
    }

    throw error;
  }

  return { changed: answers, repeatable: await repeatableUnder(transaction, [...replaced]) };
}

/** Forgets the ISIN given for a name; the answer as it was, undefined when none was given. */
export async function forgetIsin(
  transaction: UserTransaction,
  name: string,
): Promise<SecurityNameAnswer | undefined> {
  const [gone] = await transaction
    .delete(securityName)
    .where(eq(securityName.name, securityNameKey(name)))
    .returning({ name: securityName.name, isin: securityName.isin });

  return gone;
}

/**
 * The ISINs given while an import lived, from its start to its end (or now): those its question was
 * answered with, or another import's that waited on the same names. A later change of one keeps it
 * here: it is when the name was first answered that counts.
 */
export async function isinsGivenDuring(
  transaction: UserTransaction,
  importId: string,
): Promise<Array<SecurityNameAnswer>> {
  return transaction
    .select({ name: securityName.name, isin: securityName.isin })
    .from(securityName)
    .innerJoin(statementImport, eq(statementImport.id, importId))
    .where(
      and(
        gte(securityName.createdAt, statementImport.createdAt),
        or(
          isNull(statementImport.finishedAt),
          lte(securityName.createdAt, statementImport.finishedAt),
        ),
      ),
    )
    .orderBy(asc(securityName.name));
}
