import { investmentOperation } from "@gousset/db/schema/investments";
import { account, importProfile, statementImport, statementLine } from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import { LIBRARY } from "@gousset/import";
import { eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { ImportSummary } from "./summary";

// An import's row as the screen and the MCP door read it (`./summary`).

/** Gousset's ids are uuids: anything else names no row, rather than a query Postgres refuses. */
export const isId = (id: string) =>
  /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id);

/** The account that had an import's IBAN already (#458), read by its name of today. */
const ibanHolder = alias(account, "iban_holder");

/**
 * Each library profile's name, by its key: an import read with one without taking it, or with a
 * profile shipped until 0.6 under its key, says which (#258).
 */
const LIBRARY_NAMES: ReadonlyMap<string, string> = new Map(
  LIBRARY.map((each) => [each.key, each.name]),
);

/**
 * Whether the import reads a broker's operations (v0.6): its profile, the user's, is of the kind
 * `operations`, or its lines are operations' cash (a definition given by hand, or a library
 * profile read without being taken, which the import does not record as the user's).
 */
const readsOperations =
  sql<boolean>`(${importProfile.kind} = 'operations' or exists (select 1 from ${statementLine} inner join ${investmentOperation} on ${investmentOperation.lineId} = ${statementLine.id} where ${statementLine.importId} = ${statementImport.id}))`.mapWith(
    Boolean,
  );

const summaryColumns = {
  id: statementImport.id,
  fileName: statementImport.fileName,
  format: statementImport.format,
  status: statementImport.status,
  accountId: statementImport.accountId,
  accountName: account.name,
  periodFrom: statementImport.periodFrom,
  periodTo: statementImport.periodTo,
  linesRead: statementImport.linesRead,
  linesAdded: statementImport.linesAdded,
  linesDuplicate: statementImport.linesDuplicate,
  linesHeld: statementImport.linesHeld,
  readsOperations,
  profileName: importProfile.name,
  shippedProfile: statementImport.shippedProfile,
  balanceIgnored: statementImport.balanceIgnored,
  errorCode: statementImport.errorCode,
  ibanHeldBy: ibanHolder.name,
  securityNamesAsked: statementImport.securityNamesAsked,
  jobId: statementImport.jobId,
  createdAt: statementImport.createdAt,
  finishedAt: statementImport.finishedAt,
  undoneAt: statementImport.undoneAt,
};

/** The imports a query selects, with the name of their account. */
export function selectSummaries(transaction: UserTransaction) {
  return transaction
    .select(summaryColumns)
    .from(statementImport)
    .leftJoin(account, eq(account.id, statementImport.accountId))
    .leftJoin(importProfile, eq(importProfile.id, statementImport.profileId))
    .leftJoin(ibanHolder, eq(ibanHolder.id, statementImport.ibanHeldByAccountId));
}

type SummaryRow = Awaited<ReturnType<typeof selectSummaries>>[number];

/** What a waiting import waits for: its account first, then its securities' ISINs (#453). */
function waitingFor(
  waiting: boolean,
  accountId: string | null,
  asked: ReadonlyArray<string>,
): ImportSummary["waitingFor"] {
  if (!waiting) {
    return null;
  }

  if (accountId === null) {
    return "account";
  }

  return asked.length > 0 ? "securities" : "profile";
}

export function summaryOf(row: SummaryRow): ImportSummary {
  const waiting = row.status === "waiting";
  const asked = waiting ? (row.securityNamesAsked ?? []) : [];

  return {
    id: row.id,
    fileName: row.fileName,
    format: row.format,
    status: row.status,
    waitingFor: waitingFor(waiting, row.accountId, asked),
    securityNamesAsked: asked,
    account:
      row.accountId === null || row.accountName === null
        ? null
        : { id: row.accountId, name: row.accountName },
    periodFrom: row.periodFrom,
    periodTo: row.periodTo,
    linesRead: row.linesRead,
    linesAdded: row.linesAdded,
    linesDuplicate: row.linesDuplicate,
    linesHeld: row.linesHeld,
    reads: row.readsOperations ? "operations" : "statement",
    profile:
      row.profileName ??
      (row.shippedProfile === null ? null : (LIBRARY_NAMES.get(row.shippedProfile) ?? null)),
    balanceIgnored: row.balanceIgnored,
    errorCode: row.errorCode,
    ibanHeldBy: row.status === "done" ? row.ibanHeldBy : null,
    jobId: row.jobId,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    undoneAt: row.undoneAt?.toISOString() ?? null,
  };
}

/** The import with this id, or `undefined` when the user has none. */
export async function findSummary(
  transaction: UserTransaction,
  importId: string,
): Promise<ImportSummary | undefined> {
  if (!isId(importId)) {
    return undefined;
  }

  const [row] = await selectSummaries(transaction).where(eq(statementImport.id, importId));

  return row === undefined ? undefined : summaryOf(row);
}
