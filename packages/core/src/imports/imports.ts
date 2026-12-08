import { createHash } from "node:crypto";

import { investmentOperation } from "@gousset/db/schema/investments";
import {
  account,
  accountBalance,
  importFile,
  importUpload,
  statementImport,
  statementLine,
} from "@gousset/db/schema/ledger";
import { UserData } from "@gousset/db/user-data";
import type { QueryFailed, UserTransaction } from "@gousset/db/user-data";
import {
  csvFile,
  detectCsvProfile,
  detectFormat,
  previewCsvRows,
  readCsvHeader,
  readsOperations,
  testReadCsv,
  testReadOperations,
} from "@gousset/import";
import type { CsvDefinition, CsvFile, CsvProfile, CsvUnsure, ReadError } from "@gousset/import";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { Context, Effect, Layer, Option } from "effect";

import { remakeBalanceLines } from "../balance-lines";
import { takeCategoryTurn } from "../category-turn";
import { entriesForLines, paymentsOfLines, settleEntries } from "../entries";
import { institutionNameOf } from "../institutions/columns";
import type {
  FileUploadPartRefused,
  ImportUnavailable,
  ProfileNotFound,
  ProfileUnreadable,
  TooManyParts,
} from "./errors";
import {
  AccountNotFound,
  EmptyFile,
  FileTooLarge,
  FileUploadExpired,
  FileUploadIncomplete,
  FileUploadNotFound,
  ImportBusy,
  ImportNotFound,
  SecurityNameNotAnswered,
  SecurityNameNotAsked,
  TooManyFileUploads,
  UnknownFormat,
} from "./errors";
import { InvalidIsin } from "../investments/errors";
import { today } from "../today";
import { unpairForUndo } from "../transfers/pair-lines";
import { ProfileLibrary } from "./library";
import { resolveProfile } from "./profiles";
import { readHistory, selectMonth } from "./history";
import { findSummary, isId, selectSummaries, summaryOf } from "./rows";
import type { ImportJobInput } from "./run";
import {
  askedAnswers,
  changeIsins,
  forgetIsin,
  givenIsins,
  isinsGivenDuring,
  knownIsins,
  rememberIsins,
  securityNameKey,
  stillAsked,
} from "./security-names";
import type { SecurityNameAnswer, SecurityNamesChanged } from "./security-names";
import { MAX_FILE_BYTES, TEST_READ_SHOWN } from "./summary";
import {
  MAX_PENDING_UPLOADS,
  appendPart,
  insertUpload,
  isSecretOf,
  lockedUpload,
  parseUploadToken,
  partRefusal,
  requestRefusal,
  uploadColumns,
  uploadState,
} from "./uploads";
import type { CreatedUpload, FileUploadRequest, FileUploadStatus, ReceivedPart } from "./uploads";
import type {
  CsvPreview,
  CsvReadRefusal,
  ImportFormat,
  ImportHistory,
  ImportStatus,
  ImportSummary,
  ProfileChoice,
} from "./summary";

// Importing statements (#20), as the import screen and the MCP door both do it: a file dropped
// becomes an import and its job; the screen follows the job, answers what the file left open,
// lists the imports and undoes one.

/** How many imports a page of the list holds at most. */
export const IMPORTS_LISTED = 50;

/** Where the import's job goes: the app's job queue (`apps/web`), which runs `runImport`. */
export class ImportJobs extends Context.Service<
  ImportJobs,
  {
    /** Sends the import's job for `owner`; its id, which the screen follows. */
    readonly send: (
      owner: string,
      input: ImportJobInput,
    ) => Effect.Effect<string, ImportUnavailable>;
    /**
     * Whether the job is over: completed, failed for good, or gone from the queue. An import whose
     * job is over and which still says it runs was left by an attempt that could not say how it
     * ended (a crash on the last one).
     */
    readonly isOver: (owner: string, jobId: string) => Effect.Effect<boolean>;
  }
>()("@gousset/core/ImportJobs") {}

/** A file dropped: its bytes, its name, and the format and account when the user named them. */
export type Upload = {
  readonly fileName: string;
  readonly content: Uint8Array;
  readonly format: ImportFormat | null;
  readonly accountId: string | null;
};

/** What an upload address names, once its secret is checked: whose it is, and for which grant. */
export type UploadAddress = {
  readonly owner: string;
  readonly grantId: string;
  /** The bytes the file upload still expects. */
  readonly bytesLeft: number;
};

/** What the agent names when it imports a file upload, over what it declared when making it. */
export type UploadChoices = {
  readonly format: ImportFormat | null;
  readonly accountId: string | null;
};

/** An import started, and the import of the same file done before, when there is one. */
export type Started = {
  readonly started: ImportSummary;
  readonly sameFile: { readonly fileName: string; readonly importedAt: string } | null;
};

/** A page of imports, newest first; `next` is the id to pass as `before` for the next page. */
export type ImportPage = {
  readonly imports: ReadonlyArray<ImportSummary>;
  readonly next: string | null;
};

/**
 * What undoing removed: the import's lines (counted, held and discarded), the lines of other
 * imports it gave back (held as near duplicates of its lines, counted again), and the later imports
 * of the account whose period overlaps it, which skipped some of its lines as duplicates.
 */
export type Undone = {
  readonly undone: ImportSummary;
  readonly linesRemoved: number;
  readonly linesGivenBack: number;
  /** The transfers its lines were a side of, undone with them. */
  readonly transfersRemoved: number;
  readonly laterOverlapping: number;
  readonly months: ReadonlyArray<string>;
  /** The ISINs given with it for securities' names (#472): they stay. */
  readonly answersKept: ReadonlyArray<SecurityNameAnswer>;
};

/** An account an import may go to. */
export type ImportAccount = {
  readonly id: string;
  readonly name: string;
  readonly currency: string;
  readonly institution: string | null;
};

/** How a waiting CSV import's file reads, as far as detection could tell, and what it left open. */
export type CsvQuestions = {
  readonly profile: CsvProfile;
  /** The header's columns, normalised (lower case), in order; empty when the file has none. */
  readonly header: ReadonlyArray<string>;
  readonly unsure: ReadonlyArray<CsvUnsure>;
};

/**
 * What the user answers a waiting import: its account, and how to read its CSV: a definition made
 * on the screen (`csvProfile`), or a profile chosen by id or key (`profile`), which wins when both
 * are given. With neither, the import chooses again as it did the first time.
 */
export type Answers = {
  readonly accountId: string | null;
  /** A statement's, or a broker's operations' (v0.6). */
  readonly csvProfile: CsvDefinition | null;
  readonly profile: ProfileChoice | null;
};

type Failure = QueryFailed;

/** Importing statements, for the user `owner` of each call. */
export class Imports extends Context.Service<
  Imports,
  {
    /**
     * Keeps the file and starts its import: refused when it is empty, over `MAX_FILE_BYTES`, in no
     * format the file or the user names, or for an account the user does not have.
     */
    readonly start: (
      owner: string,
      upload: Upload,
    ) => Effect.Effect<
      Started,
      EmptyFile | FileTooLarge | UnknownFormat | AccountNotFound | ImportUnavailable | Failure
    >;
    readonly show: (
      owner: string,
      importId: string,
    ) => Effect.Effect<ImportSummary, ImportNotFound | Failure>;
    /** The imports, newest first, `IMPORTS_LISTED` a page, from before the import `before`. */
    readonly list: (owner: string, before: string | null) => Effect.Effect<ImportPage, Failure>;
    /**
     * What the import screen shows first (#510): the files waiting, the months of those imported,
     * how far each account is imported today.
     */
    readonly history: (owner: string) => Effect.Effect<ImportHistory, Failure>;
    /**
     * The finished imports of `month` (`YYYY-MM`, by the day imported), newest first,
     * `IMPORTS_LISTED` a page, from before the import `before`.
     */
    readonly month: (
      owner: string,
      month: string,
      before: string | null,
    ) => Effect.Effect<ImportPage, Failure>;
    /**
     * Removes exactly what the import added: its lines and balances, and its file; the lines of
     * other imports held as near duplicates of its lines count again. Refused while it runs.
     */
    readonly undo: (
      owner: string,
      importId: string,
    ) => Effect.Effect<Undone, ImportNotFound | ImportBusy | Failure>;
    /**
     * Runs a waiting or failed import again, with the user's answers: its account, how to read its
     * CSV, the import recording the profile chosen. Refused for an import that runs, is done or
     * undone, and for a profile the user does not have or that no longer reads.
     */
    readonly resume: (
      owner: string,
      importId: string,
      answers: Answers,
    ) => Effect.Effect<
      ImportSummary,
      | ImportNotFound
      | ImportBusy
      | AccountNotFound
      | ProfileNotFound
      | ProfileUnreadable
      | ImportUnavailable
      | Failure
    >;
    /**
     * Gives the ISINs of securities a waiting import's broker's file names without one (#453), one
     * or several, each kept in the user's list so that the next file naming them is read alone. The
     * import runs again, with the profile it recorded, once every name it asked is answered, and
     * waits for the others meanwhile. So do the user's other imports waiting on these names: none
     * asks a name already given. Refused for an import that asks no ISIN, a name it did not ask
     * (`SecurityNameNotAsked`), and an ISIN whose check digit does not hold (`InvalidIsin`).
     */
    readonly nameSecurities: (
      owner: string,
      importId: string,
      answers: ReadonlyArray<SecurityNameAnswer>,
    ) => Effect.Effect<
      ImportSummary,
      | ImportNotFound
      | ImportBusy
      | SecurityNameNotAsked
      | InvalidIsin
      | ProfileNotFound
      | ProfileUnreadable
      | ImportUnavailable
      | Failure
    >;
    /**
     * The ISINs the user gave for securities' names (#472), by name as compared, in order: all of
     * them, or those of the names that come after `after`.
     */
    readonly securityNames: (
      owner: string,
      after?: string,
    ) => Effect.Effect<ReadonlyArray<SecurityNameAnswer>, Failure>;
    /**
     * Gives names already answered another ISIN (#472), all or none: the next files naming them are
     * filed under it, and no operation saved moves; the result counts those a file repeating them
     * would add again. Refused for a name never answered or forgotten, and an ISIN whose check
     * digit does not hold.
     */
    readonly changeSecurityNames: (
      owner: string,
      answers: ReadonlyArray<SecurityNameAnswer>,
    ) => Effect.Effect<SecurityNamesChanged, SecurityNameNotAnswered | InvalidIsin | Failure>;
    /**
     * Forgets the ISIN given for a name (#472): the next file naming it asks again. The answer as
     * it was.
     */
    readonly forgetSecurityName: (
      owner: string,
      name: string,
    ) => Effect.Effect<SecurityNameAnswer, SecurityNameNotAnswered | Failure>;
    /**
     * Makes a file upload (#129) for a file the MCP door's grant `request.grantId` will send to its
     * address: refused when it is declared empty, over `MAX_FILE_BYTES` or in too many parts, for
     * an account the user does not have, and while the user has `MAX_PENDING_UPLOADS` waiting.
     */
    readonly createUpload: (
      owner: string,
      request: FileUploadRequest,
    ) => Effect.Effect<
      CreatedUpload,
      EmptyFile | FileTooLarge | TooManyParts | TooManyFileUploads | AccountNotFound | Failure
    >;
    /** The file upload an address's token names, when its secret matches and it has not expired. */
    readonly uploadAddress: (
      token: string,
    ) => Effect.Effect<UploadAddress, FileUploadNotFound | FileUploadExpired | Failure>;
    /** Keeps one part sent to an address (`partRefusal` says which it refuses). */
    readonly receivePart: (
      token: string,
      part: number | null,
      content: Uint8Array,
    ) => Effect.Effect<
      ReceivedPart,
      FileUploadNotFound | FileUploadExpired | FileUploadPartRefused | Failure
    >;
    /** Where one of the user's file uploads stands. */
    readonly uploadStatus: (
      owner: string,
      id: string,
    ) => Effect.Effect<FileUploadStatus, FileUploadNotFound | Failure>;
    /**
     * Imports a file upload that received all its parts, as `start` imports a file dropped, and
     * deletes it in the same transaction: it is imported once. Only the grant that made it may.
     * Refused before anything is kept (an unknown format, an account the user does not have), it
     * stays, so that the agent can name them and import it again.
     */
    readonly startUpload: (
      owner: string,
      id: string,
      grantId: string,
      choices: UploadChoices,
    ) => Effect.Effect<
      Started,
      | FileUploadNotFound
      | FileUploadExpired
      | FileUploadIncomplete
      | UnknownFormat
      | AccountNotFound
      | ImportUnavailable
      | Failure
    >;
    /** The accounts an import may go to: the open ones, by name. */
    readonly accounts: (owner: string) => Effect.Effect<ReadonlyArray<ImportAccount>, Failure>;
    /** What detection proposes for a CSV import's file, and what it left open. */
    readonly csvQuestions: (
      owner: string,
      importId: string,
    ) => Effect.Effect<CsvQuestions, ImportNotFound | Failure>;
    /**
     * A CSV import's file read with `profile`, as the import screen previews it before importing:
     * its first rows, the header it would be recognised by, and a test read of its top in the
     * account's currency. A file the profile cannot read is said so, never failed.
     */
    readonly csvPreview: (
      owner: string,
      importId: string,
      profile: CsvDefinition,
    ) => Effect.Effect<CsvPreview, ImportNotFound | Failure>;
  }
>()("@gousset/core/Imports") {}

const refused = (refusal: CsvReadRefusal) => Effect.succeed({ refused: refusal });

/** The first lines a test read shows: a statement's lines, or a broker's operations. */
const testLines = (
  file: CsvFile,
  profile: CsvDefinition,
  currency: string | null,
): Effect.Effect<CsvPreview["read"], ReadError> =>
  readsOperations(profile)
    ? Effect.map(testReadOperations(file, profile, currency), (read) => ({
        lines: read.operations.slice(0, TEST_READ_SHOWN).map((operation, index) => ({
          position: index + 1,
          bookedOn: operation.bookedOn,
          label: operation.label ?? operation.securityName ?? "",
          amountMinor: operation.amountMinor,
          kind: operation.kind,
        })),
      }))
    : Effect.map(testReadCsv(file, profile, currency), (statement) => ({
        lines: statement.lines.slice(0, TEST_READ_SHOWN).map((line, index) => ({
          position: index + 1,
          bookedOn: line.bookedOn,
          label: line.label,
          amountMinor: line.amountMinor,
          kind: null,
        })),
      }));

/** A test read of a file's top with a profile: its first lines, or why the reader refuses it. */
const testRead = (
  file: CsvFile,
  profile: CsvDefinition,
  currency: string | null,
): Effect.Effect<CsvPreview["read"]> =>
  testLines(file, profile, currency).pipe(
    Effect.catchTags({
      NotAStatement: () =>
        refused({ error: "NotAStatement", line: null, column: null, field: null, text: null }),
      MalformedFile: (error) =>
        refused({
          error: "MalformedFile",
          line: error.line,
          column: error.column ?? null,
          field: null,
          text: null,
        }),
      MissingField: (error) =>
        refused({
          error: "MissingField",
          line: error.line,
          column: error.column ?? null,
          field: error.field,
          text: null,
        }),
      InvalidField: (error) =>
        refused({
          error: "InvalidField",
          line: error.line,
          column: error.column ?? null,
          field: error.field,
          text: error.text,
        }),
      UnsupportedContent: (error) =>
        refused({
          error: "UnsupportedContent",
          line: error.line,
          column: error.column ?? null,
          field: null,
          text: null,
        }),
      InvalidOption: (error) =>
        refused({
          error: "InvalidOption",
          line: null,
          column: null,
          field: error.option,
          text: error.text,
        }),
    }),
  );

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function accountExists(transaction: UserTransaction, accountId: string): Promise<boolean> {
  if (!isId(accountId)) {
    return false;
  }

  const [found] = await transaction
    .select({ id: account.id })
    .from(account)
    .where(eq(account.id, accountId));

  return found !== undefined;
}

/** An import may be run again only when it waits for the user or failed. */
const RESUMABLE: ReadonlySet<ImportStatus> = new Set(["waiting", "failed"]);

/** An import may be undone once nothing runs it. */
const UNDOABLE: ReadonlySet<ImportStatus> = new Set(["done", "waiting", "failed"]);

/** What an import says while its job runs it. */
const UNDER_WAY: ReadonlySet<ImportStatus> = new Set(["queued", "reading", "saving"]);

/**
 * The row as an action read it: its status among `statuses`, and the same job, so that two
 * actions on one import never both pass (a resume clears the job id it replaces).
 */
function asRead(importId: string, found: ImportSummary, statuses: Array<ImportStatus>) {
  return and(
    eq(statementImport.id, importId),
    inArray(statementImport.status, statuses),
    found.jobId === null ? isNull(statementImport.jobId) : eq(statementImport.jobId, found.jobId),
  );
}

/** The profile an import recorded, as a choice to read its file with again; `null` for none. */
function recordedChoice(
  profileId: string | null,
  shippedProfile: string | null,
): ProfileChoice | null {
  if (profileId !== null) {
    return { kind: "stored", id: profileId };
  }

  return shippedProfile === null ? null : { kind: "library", key: shippedProfile };
}

/** What `work` does with the file upload a token names; a token that names none is refused. */
function byToken<A, E>(
  token: string,
  work: (owner: string, id: string, secret: string) => Effect.Effect<A, E>,
): Effect.Effect<A, E | FileUploadNotFound> {
  return Option.match(parseUploadToken(token), {
    onNone: () => Effect.fail(new FileUploadNotFound()),
    onSome: ({ owner, id, secret }) => work(owner, id, secret),
  });
}

/** A part sent to an address: kept, or why not. */
type PartOutcome =
  | { readonly refused: FileUploadNotFound | FileUploadExpired | FileUploadPartRefused }
  | { readonly received: ReceivedPart };

/** `Imports` on the database (`UserData`) and the app's job queue (`ImportJobs`). */
export const importsLayer = Layer.effect(
  Imports,
  Effect.gen(function* () {
    const userData = yield* UserData;
    const jobs = yield* ImportJobs;
    const library = yield* ProfileLibrary;

    const inTransaction = <A>(owner: string, work: (transaction: UserTransaction) => Promise<A>) =>
      userData.transaction(owner, work);

    const show = (owner: string, importId: string) =>
      inTransaction(owner, (transaction) => findSummary(transaction, importId)).pipe(
        Effect.flatMap((found) =>
          found === undefined
            ? Effect.fail(new ImportNotFound({ importId }))
            : Effect.succeed(found),
        ),
      );

    /**
     * The statuses an action accepts for this import, and which the transaction checks again under
     * the row's lock (the job takes the same one): `accepted`, and the status of an import whose job
     * is over though the import still says it runs. An import with no job yet is never stuck: it is
     * being started or resumed this very moment, and its job id comes next.
     */
    const statusesFor = (
      owner: string,
      found: ImportSummary,
      accepted: ReadonlySet<ImportStatus>,
    ) =>
      Effect.gen(function* () {
        const stuck =
          UNDER_WAY.has(found.status) &&
          found.jobId !== null &&
          (yield* jobs.isOver(owner, found.jobId));

        return stuck ? [...accepted, found.status] : [...accepted];
      });

    /** Sends the import's job and keeps its id; an import the queue did not take has failed. */
    const sendJob = (owner: string, input: ImportJobInput) =>
      jobs.send(owner, input).pipe(
        Effect.tapError(() =>
          inTransaction(owner, (transaction) =>
            transaction
              .update(statementImport)
              .set({ status: "failed", errorCode: "QUEUE_UNAVAILABLE" })
              // Unless it was undone or answered meanwhile.
              .where(
                and(eq(statementImport.id, input.importId), eq(statementImport.status, "queued")),
              ),
          ).pipe(Effect.ignore),
        ),
        Effect.flatMap((jobId) =>
          inTransaction(owner, (transaction) =>
            transaction
              .update(statementImport)
              .set({ jobId })
              .where(eq(statementImport.id, input.importId)),
          ),
        ),
      );

    /**
     * Keeps the file and starts its import; with `consumes`, the file upload it comes from is
     * deleted in the same transaction, and nothing is kept when it is gone already.
     */
    const startImport = (owner: string, upload: Upload, consumes: string | null) =>
      Effect.gen(function* () {
        const bytes = upload.content.byteLength;

        if (bytes === 0) {
          return yield* new EmptyFile();
        }

        if (bytes > MAX_FILE_BYTES) {
          return yield* new FileTooLarge({ bytes, limit: MAX_FILE_BYTES });
        }

        const format = upload.format ?? detectFormat(upload.content, upload.fileName);

        if (format === null) {
          return yield* new UnknownFormat();
        }

        const fileSha256 = sha256(upload.content);
        const { accountId } = upload;

        const created = yield* inTransaction(owner, async (transaction) => {
          if (accountId !== null && !(await accountExists(transaction, accountId))) {
            return { refused: "account" } as const;
          }

          if (consumes !== null) {
            const [taken] = await transaction
              .delete(importUpload)
              .where(and(eq(importUpload.id, consumes), gt(importUpload.expiresAt, new Date())))
              .returning({ id: importUpload.id });

            if (taken === undefined) {
              return { refused: "upload" } as const;
            }
          }

          const [same] = await transaction
            .select({ fileName: statementImport.fileName, createdAt: statementImport.createdAt })
            .from(statementImport)
            .where(
              and(eq(statementImport.fileSha256, fileSha256), eq(statementImport.status, "done")),
            )
            .orderBy(desc(statementImport.id))
            .limit(1);

          const [row] = await transaction
            .insert(statementImport)
            .values({ userId: owner, accountId, fileName: upload.fileName, fileSha256, format })
            .returning({ id: statementImport.id });

          if (row === undefined) {
            throw new Error("The insert returned no row.");
          }

          await transaction
            .insert(importFile)
            .values({ importId: row.id, userId: owner, content: Buffer.from(upload.content) });

          return {
            id: row.id,
            sameFile:
              same === undefined
                ? null
                : { fileName: same.fileName, importedAt: same.createdAt.toISOString() },
          };
        });

        if ("refused" in created) {
          return yield* created.refused === "account"
            ? Effect.fail(new AccountNotFound({ accountId: accountId ?? "" }))
            : Effect.fail(new FileUploadNotFound());
        }

        yield* sendJob(owner, {
          importId: created.id,
          csvProfile: null,
          accountNamed: accountId !== null,
        });

        return {
          started: yield* show(owner, created.id).pipe(Effect.orDie),
          sameFile: created.sameFile,
        };
      });

    return {
      // With nothing to consume, no file upload is ever gone.
      start: (owner, upload) =>
        startImport(owner, upload, null).pipe(Effect.catchTag("FileUploadNotFound", Effect.die)),

      createUpload: (owner, request) =>
        Effect.gen(function* () {
          const refusal = requestRefusal(request.size, request.parts);

          if (refusal !== null) {
            return yield* Effect.fail(refusal);
          }

          const { accountId } = request;

          const created = yield* inTransaction(owner, async (transaction) =>
            accountId !== null && !(await accountExists(transaction, accountId))
              ? ("account" as const)
              : insertUpload(transaction, owner, request, new Date()),
          );

          if (created === "account") {
            return yield* new AccountNotFound({ accountId: accountId ?? "" });
          }

          if (created === null) {
            return yield* new TooManyFileUploads({ limit: MAX_PENDING_UPLOADS });
          }

          return created;
        }),

      uploadAddress: (token) =>
        byToken(token, (owner, id, secret) =>
          Effect.gen(function* () {
            const [row] = yield* inTransaction(owner, (transaction) =>
              transaction.select(uploadColumns).from(importUpload).where(eq(importUpload.id, id)),
            );

            if (row === undefined || !isSecretOf(secret, row.secretSha256)) {
              return yield* new FileUploadNotFound();
            }

            if (row.expiresAt.getTime() <= Date.now()) {
              return yield* new FileUploadExpired({ expiresAt: row.expiresAt.toISOString() });
            }

            return { owner, grantId: row.grantId, bytesLeft: row.size - row.bytesReceived };
          }),
        ),

      receivePart: (token, part, content) =>
        byToken(token, (owner, id, secret) =>
          Effect.gen(function* () {
            const kept = yield* inTransaction(owner, async (transaction): Promise<PartOutcome> => {
              const row = await lockedUpload(transaction, id);

              if (row === undefined || !isSecretOf(secret, row.secretSha256)) {
                return { refused: new FileUploadNotFound() };
              }

              if (row.expiresAt.getTime() <= Date.now()) {
                return {
                  refused: new FileUploadExpired({ expiresAt: row.expiresAt.toISOString() }),
                };
              }

              const refusal = partRefusal(row, part, content.byteLength);

              if (refusal !== null) {
                return { refused: refusal };
              }

              await appendPart(transaction, id, content);

              const partsReceived = row.partsReceived + 1;

              return {
                received: {
                  id,
                  part: partsReceived,
                  size: row.size,
                  parts: row.parts,
                  partsReceived,
                  bytesReceived: row.bytesReceived + content.byteLength,
                  complete: partsReceived === row.parts,
                },
              };
            });

            return "refused" in kept ? yield* Effect.fail(kept.refused) : kept.received;
          }),
        ),

      uploadStatus: (owner, id) =>
        Effect.gen(function* () {
          const row = yield* inTransaction(owner, async (transaction) => {
            if (!isId(id)) {
              return undefined;
            }

            const [found] = await transaction
              .select(uploadColumns)
              .from(importUpload)
              .where(eq(importUpload.id, id));

            return found;
          });

          if (row === undefined) {
            return yield* new FileUploadNotFound();
          }

          return {
            id: row.id,
            fileName: row.fileName,
            size: row.size,
            parts: row.parts,
            partsReceived: row.partsReceived,
            bytesReceived: row.bytesReceived,
            state: uploadState(row, row.expiresAt, new Date()),
            expiresAt: row.expiresAt.toISOString(),
          };
        }),

      startUpload: (owner, id, grantId, choices) =>
        Effect.gen(function* () {
          const found = yield* inTransaction(owner, async (transaction) => {
            if (!isId(id)) {
              return undefined;
            }

            const [row] = await transaction
              .select({ ...uploadColumns, content: importUpload.content })
              .from(importUpload)
              .where(eq(importUpload.id, id));

            return row;
          });

          // Another grant's upload is not said to exist.
          if (found === undefined || found.grantId !== grantId) {
            return yield* new FileUploadNotFound();
          }

          if (found.expiresAt.getTime() <= Date.now()) {
            return yield* new FileUploadExpired({ expiresAt: found.expiresAt.toISOString() });
          }

          if (found.partsReceived < found.parts || found.bytesReceived !== found.size) {
            return yield* new FileUploadIncomplete({
              partsReceived: found.partsReceived,
              parts: found.parts,
              bytesReceived: found.bytesReceived,
              size: found.size,
            });
          }

          return yield* startImport(
            owner,
            {
              fileName: found.fileName,
              content: new Uint8Array(found.content),
              format: choices.format ?? found.format,
              accountId: choices.accountId ?? found.accountId,
            },
            found.id,
          ).pipe(
            // Read whole and within its limits when it was received: never refused for them now.
            Effect.catchTags({
              EmptyFile: (refused) => Effect.die(refused),
              FileTooLarge: (refused) => Effect.die(refused),
            }),
          );
        }),

      show,

      list: (owner, before) =>
        inTransaction(owner, async (transaction) => {
          const rows = await selectSummaries(transaction)
            .where(before === null || !isId(before) ? undefined : lt(statementImport.id, before))
            .orderBy(desc(statementImport.id))
            .limit(IMPORTS_LISTED + 1);

          const page = rows.slice(0, IMPORTS_LISTED).map(summaryOf);
          const last = page.at(-1);

          return {
            imports: page,
            next: rows.length > IMPORTS_LISTED && last !== undefined ? last.id : null,
          };
        }),

      history: (owner) =>
        Effect.flatMap(today, (day) =>
          inTransaction(owner, (transaction) => readHistory(transaction, day)),
        ),

      month: (owner, month, before) =>
        inTransaction(owner, async (transaction) => {
          const rows = await selectMonth(
            transaction,
            month,
            before === null || !isId(before) ? null : before,
          ).limit(IMPORTS_LISTED + 1);

          const page = rows.slice(0, IMPORTS_LISTED).map(summaryOf);
          const last = page.at(-1);

          return {
            imports: page,
            next: rows.length > IMPORTS_LISTED && last !== undefined ? last.id : null,
          };
        }),

      undo: (owner, importId) =>
        Effect.gen(function* () {
          const found = yield* show(owner, importId);
          const statuses = yield* statusesFor(owner, found, UNDOABLE);

          const counts = yield* inTransaction(owner, async (transaction) => {
            // The user's turn before any row lock: the movements of the accounts kept by their
            // balance are made again below, as an import's end makes them (`../balance-lines`).
            await takeCategoryTurn(transaction, owner);

            // First, and under the row's lock: a job still writing waits, then finds it undone.
            const [claimed] = await transaction
              .update(statementImport)
              .set({ status: "undone", undoneAt: new Date() })
              .where(asRead(importId, found, statuses))
              .returning({ id: statementImport.id });

            if (claimed === undefined) {
              return undefined;
            }

            const own = transaction
              .select({ id: statementLine.id })
              .from(statementLine)
              .where(eq(statementLine.importId, importId));

            // Read before its operations go: only an import of securities has ISINs to say of.
            const [operation] = await transaction
              .select({ id: investmentOperation.id })
              .from(investmentOperation)
              .innerJoin(statementLine, eq(statementLine.id, investmentOperation.lineId))
              .where(eq(statementLine.importId, importId))
              .limit(1);

            const answersKept =
              operation === undefined && found.securityNamesAsked.length === 0
                ? []
                : await isinsGivenDuring(transaction, importId);

            // Lines of other imports held or discarded as near duplicates of this import's lines
            // lose what they duplicated: they count again.
            const givenBack = await transaction
              .update(statementLine)
              .set({ state: "counted", duplicateOfLineId: null })
              .where(
                and(
                  inArray(statementLine.duplicateOfLineId, own),
                  or(isNull(statementLine.importId), ne(statementLine.importId, importId)),
                ),
              )
              .returning({ id: statementLine.id, bookedOn: statementLine.bookedOn });

            // Its lines' transfers go with them (#26), and the sides the app made for them.
            const unpaired = await unpairForUndo(transaction, own);

            // The lines' parts go with them (`on delete cascade`); an entry left with no payment
            // goes too, and one whose refunds now pass its payments loses them, the lines of those
            // refunds getting their own entry back (#27); and a line
            // counted again, or no side of a transfer any more, gets its entry, in this same
            // transaction. An expense whose day came from a payment undone happens on its next.
            const gone = await paymentsOfLines(transaction, eq(statementLine.importId, importId));

            const removed = await transaction
              .delete(statementLine)
              .where(eq(statementLine.importId, importId))
              .returning({ bookedOn: statementLine.bookedOn });

            await settleEntries(transaction, owner, gone);

            await entriesForLines(transaction, owner, [
              ...givenBack.map((line) => line.id),
              ...unpaired.others,
            ]);

            await transaction.delete(accountBalance).where(eq(accountBalance.importId, importId));
            await transaction.delete(importFile).where(eq(importFile.importId, importId));

            // Its lines, and the sides the app made for them, counted in the movements (#31).
            await remakeBalanceLines(transaction, owner);

            const overlapping =
              found.account === null || found.periodFrom === null || found.periodTo === null
                ? []
                : await transaction
                    .select({ id: statementImport.id })
                    .from(statementImport)
                    .where(
                      and(
                        eq(statementImport.accountId, found.account.id),
                        eq(statementImport.status, "done"),
                        gt(statementImport.id, importId),
                        sql`${statementImport.periodFrom} <= ${found.periodTo}`,
                        sql`${statementImport.periodTo} >= ${found.periodFrom}`,
                      ),
                    );

            const months = new Set(
              [...removed, ...givenBack].map((line) => line.bookedOn.slice(0, 7)),
            );

            return {
              linesRemoved: removed.length,
              linesGivenBack: givenBack.length,
              transfersRemoved: unpaired.removed,
              laterOverlapping: overlapping.length,
              months: [...months].toSorted(),
              answersKept,
            };
          });

          if (counts === undefined) {
            const now = yield* show(owner, importId);

            return yield* new ImportBusy({ importId, status: now.status });
          }

          return { undone: yield* show(owner, importId), ...counts };
        }),

      resume: (owner, importId, answers) =>
        Effect.gen(function* () {
          const found = yield* show(owner, importId);
          const statuses = yield* statusesFor(owner, found, RESUMABLE);
          const { accountId } = answers;

          const chosen =
            answers.profile === null
              ? undefined
              : yield* resolveProfile(owner, answers.profile).pipe(
                  Effect.provideService(UserData, userData),
                  Effect.provideService(ProfileLibrary, library),
                );

          const outcome = yield* inTransaction(owner, async (transaction) => {
            if (accountId !== null && !(await accountExists(transaction, accountId))) {
              return "no-account" as const;
            }

            const [claimed] = await transaction
              .update(statementImport)
              .set({
                status: "queued",
                errorCode: null,
                accountId: accountId ?? found.account?.id ?? null,
                // The profile chosen; none for a definition given, or for the job to choose again.
                profileId: chosen?.profileId ?? null,
                shippedProfile: chosen?.libraryKey ?? null,
                // The job it replaces is forgotten at once: the new one's id comes with its send.
                jobId: null,
              })
              .where(asRead(importId, found, statuses))
              .returning({ id: statementImport.id });

            return claimed === undefined ? ("busy" as const) : ("queued" as const);
          });

          if (outcome === "no-account") {
            return yield* new AccountNotFound({ accountId: accountId ?? "" });
          }

          if (outcome === "busy") {
            const now = yield* show(owner, importId);

            return yield* new ImportBusy({ importId, status: now.status });
          }

          yield* sendJob(owner, {
            importId,
            csvProfile: chosen?.profile ?? answers.csvProfile,
            accountNamed: accountId !== null,
          });

          return yield* show(owner, importId);
        }),

      nameSecurities: (owner, importId, answers) =>
        Effect.gen(function* () {
          const found = yield* show(owner, importId);

          if (found.waitingFor !== "securities") {
            return yield* new ImportBusy({ importId, status: found.status });
          }

          const answered = askedAnswers(found.securityNamesAsked, answers);

          if ("refused" in answered) {
            const { refused } = answered;

            return yield* "notAsked" in refused
              ? Effect.fail(
                  new SecurityNameNotAsked({
                    name: refused.notAsked,
                    asked: [...found.securityNamesAsked],
                  }),
                )
              : Effect.fail(new InvalidIsin({ isin: refused.invalidIsin }));
          }

          // The profile the import recorded reads the file again: the job would otherwise choose
          // again, and a library profile read without being taken is never tried on its own.
          const [stored] = yield* inTransaction(owner, (transaction) =>
            transaction
              .select({
                profileId: statementImport.profileId,
                shippedProfile: statementImport.shippedProfile,
              })
              .from(statementImport)
              .where(eq(statementImport.id, importId)),
          );

          const choice = recordedChoice(stored?.profileId ?? null, stored?.shippedProfile ?? null);

          const chosen =
            choice === null
              ? undefined
              : yield* resolveProfile(owner, choice).pipe(
                  Effect.provideService(UserData, userData),
                  Effect.provideService(ProfileLibrary, library),
                );

          const requeued = yield* inTransaction(owner, async (transaction) => {
            // Every import of the user's waiting for ISINs, locked in one order: answers given at
            // once are taken one after the other, each on what the one before left.
            const waiting = await transaction
              .select({
                id: statementImport.id,
                asked: statementImport.securityNamesAsked,
                profileId: statementImport.profileId,
                shippedProfile: statementImport.shippedProfile,
              })
              .from(statementImport)
              .where(
                and(
                  eq(statementImport.status, "waiting"),
                  isNotNull(statementImport.securityNamesAsked),
                ),
              )
              .orderBy(asc(statementImport.id))
              .for("update");

            if (!waiting.some((each) => each.id === importId)) {
              return undefined;
            }

            // Kept for good: the next file naming them is read alone.
            await rememberIsins(transaction, owner, answered.kept);

            const known = await knownIsins(
              transaction,
              waiting.flatMap((each) => (each.asked ?? []).map(securityNameKey)),
            );

            const answeredWhole: Array<(typeof waiting)[number]> = [];

            // The other imports waiting on these names are answered too: none asks a name twice.
            for (const each of waiting) {
              const asked = each.asked ?? [];
              const left = stillAsked(asked, known);

              if (left.length === asked.length) {
                continue;
              }

              if (left.length === 0) {
                answeredWhole.push(each);
              }

              await transaction
                .update(statementImport)
                .set(
                  left.length > 0
                    ? { securityNamesAsked: [...left] }
                    : { status: "queued", errorCode: null, securityNamesAsked: null, jobId: null },
                )
                .where(eq(statementImport.id, each.id));
            }

            return answeredWhole;
          });

          if (requeued === undefined) {
            const now = yield* show(owner, importId);

            return yield* new ImportBusy({ importId, status: now.status });
          }

          // A broker's file names no account, so the run has nothing for one to learn (#458).
          const runAgain = (id: string, csvProfile: ImportJobInput["csvProfile"]) =>
            sendJob(owner, { importId: id, csvProfile, accountNamed: false });

          // The others first, and none stops the rest: one the queue refuses is marked failed, and
          // one whose profile no longer reads chooses again.
          for (const other of requeued) {
            if (other.id === importId) {
              continue;
            }

            const recorded = recordedChoice(other.profileId, other.shippedProfile);

            const csvProfile =
              recorded === null
                ? null
                : yield* resolveProfile(owner, recorded).pipe(
                    Effect.provideService(UserData, userData),
                    Effect.provideService(ProfileLibrary, library),
                    Effect.map((resolved) => resolved.profile),
                    Effect.orElseSucceed(() => null),
                  );

            yield* runAgain(other.id, csvProfile).pipe(Effect.ignore);
          }

          if (requeued.some((each) => each.id === importId)) {
            yield* runAgain(importId, chosen?.profile ?? null);
          }

          return yield* show(owner, importId);
        }),

      securityNames: (owner, after) =>
        inTransaction(owner, (transaction) => givenIsins(transaction, after)),

      changeSecurityNames: (owner, answers) =>
        Effect.gen(function* () {
          // Their ISINs checked as an import's answers are; whether each name is answered is the
          // update's to find, so that nothing is read before it is written.
          const checked = askedAnswers(
            answers.map((each) => each.name),
            answers,
          );

          if ("refused" in checked) {
            const { refused } = checked;

            return yield* "notAsked" in refused
              ? Effect.fail(new SecurityNameNotAnswered({ name: refused.notAsked }))
              : Effect.fail(new InvalidIsin({ isin: refused.invalidIsin }));
          }

          const changed = yield* inTransaction(owner, (transaction) =>
            changeIsins(transaction, checked.kept),
          );

          if ("notAnswered" in changed) {
            const written = answers.find(
              (each) => securityNameKey(each.name) === changed.notAnswered,
            );

            return yield* new SecurityNameNotAnswered({
              name: written?.name ?? changed.notAnswered,
            });
          }

          return changed;
        }),

      forgetSecurityName: (owner, name) =>
        Effect.gen(function* () {
          const gone = yield* inTransaction(owner, (transaction) => forgetIsin(transaction, name));

          return gone ?? (yield* new SecurityNameNotAnswered({ name }));
        }),

      accounts: (owner) =>
        inTransaction(owner, (transaction) =>
          transaction
            .select({
              id: account.id,
              name: account.name,
              currency: account.currency,
              institution: institutionNameOf(account.institutionId),
            })
            .from(account)
            .where(isNull(account.closedOn))
            .orderBy(asc(account.name), asc(account.id)),
        ),

      csvQuestions: (owner, importId) =>
        Effect.gen(function* () {
          const content = yield* inTransaction(owner, async (transaction) => {
            if (!isId(importId)) {
              return undefined;
            }

            const [row] = await transaction
              .select({ content: importFile.content })
              .from(importFile)
              .innerJoin(statementImport, eq(statementImport.id, importFile.importId))
              .where(and(eq(importFile.importId, importId), eq(statementImport.format, "csv")));

            return row?.content;
          });

          if (content === undefined) {
            return yield* new ImportNotFound({ importId });
          }

          // Detection reads the top of the file only (a mebibyte at most).
          return yield* detectCsvProfile(content).pipe(
            Effect.map((proposal) => ({
              profile: proposal.profile,
              header: proposal.header === null ? [] : proposal.header.split(";"),
              unsure: proposal.unsure,
            })),
            Effect.catchTags({
              NotAStatement: () => Effect.fail(new ImportNotFound({ importId })),
              MalformedFile: () => Effect.fail(new ImportNotFound({ importId })),
              MissingField: () => Effect.fail(new ImportNotFound({ importId })),
              InvalidField: () => Effect.fail(new ImportNotFound({ importId })),
              UnsupportedContent: () => Effect.fail(new ImportNotFound({ importId })),
              InvalidOption: () => Effect.fail(new ImportNotFound({ importId })),
            }),
          );
        }),

      csvPreview: (owner, importId, profile) =>
        Effect.gen(function* () {
          const found = yield* inTransaction(owner, async (transaction) => {
            if (!isId(importId)) {
              return undefined;
            }

            const [row] = await transaction
              .select({ content: importFile.content, currency: account.currency })
              .from(importFile)
              .innerJoin(statementImport, eq(statementImport.id, importFile.importId))
              .leftJoin(account, eq(account.id, statementImport.accountId))
              .where(and(eq(importFile.importId, importId), eq(statementImport.format, "csv")));

            return row;
          });

          if (found === undefined) {
            return yield* new ImportNotFound({ importId });
          }

          // Decoded once for the three reads, each bounded to the file's top, as `forImport` reads.
          const file = csvFile(found.content);

          const rows = yield* previewCsvRows(file, profile).pipe(
            Effect.match({ onFailure: () => [], onSuccess: (read) => read }),
          );

          const header = yield* readCsvHeader(file, profile).pipe(
            Effect.match({ onFailure: () => null, onSuccess: (read) => read }),
          );

          return {
            rows,
            header,
            currency: found.currency,
            read: yield* testRead(file, profile, found.currency),
          };
        }),
    };
  }),
);
