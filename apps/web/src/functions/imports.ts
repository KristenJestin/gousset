import { Imports } from "@gousset/core";
import type { ImportSummary } from "@gousset/core/imports";
import { CsvDefinition } from "@gousset/import";
import { createServerFn } from "@tanstack/react-start";
import { Effect, Schema } from "effect";

import { runCore } from "@/services";

import { ProfileChoiceInput } from "./import-profiles";
import { signedIn } from "./month";

// The import screen's calls (#20), on `@gousset/core`'s `Imports`, as the MCP door's `imports`
// tool makes them. A file is uploaded by `/api/imports`, which caps its size as it reads it.

const ImportInput = Schema.toStandardSchemaV1(Schema.Struct({ importId: Schema.String }));

/** A refusal, as a code the screen translates. */
type Refused = { readonly refused: string };

/** The import, or `null` when the user has none with this id. */
export const getImport = createServerFn({ method: "GET" })
  .middleware([signedIn])
  .validator(ImportInput)
  .handler(({ data, context }) =>
    runCore(
      Imports.use((imports) => imports.show(context.owner, data.importId)).pipe(
        Effect.catchTag("ImportNotFound", () => Effect.succeed(null)),
      ),
    ),
  );

/**
 * What the import screen shows first (#510): the files waiting, the months of those imported, how
 * far each account is imported.
 */
export const getImportHistory = createServerFn({ method: "GET" })
  .middleware([signedIn])
  .handler(({ context }) => runCore(Imports.use((imports) => imports.history(context.owner))));

/** A month's imported files (#510), newest first, a page at a time. */
export const listImportMonth = createServerFn({ method: "GET" })
  .middleware([signedIn])
  .validator(
    Schema.toStandardSchemaV1(
      Schema.Struct({
        month: Schema.String.check(Schema.isPattern(/^\d{4}-(?:0[1-9]|1[0-2])$/)),
        before: Schema.NullOr(Schema.String),
      }),
    ),
  )
  .handler(({ data, context }) =>
    runCore(Imports.use((imports) => imports.month(context.owner, data.month, data.before))),
  );

/** The accounts a file may go to. */
export const getImportAccounts = createServerFn({ method: "GET" })
  .middleware([signedIn])
  .handler(({ context }) => runCore(Imports.use((imports) => imports.accounts(context.owner))));

/** What detection proposes for a waiting CSV import, and what it left open; `null` for none. */
export const getCsvQuestions = createServerFn({ method: "GET" })
  .middleware([signedIn])
  .validator(ImportInput)
  .handler(({ data, context }) =>
    runCore(
      Imports.use((imports) => imports.csvQuestions(context.owner, data.importId)).pipe(
        Effect.catchTag("ImportNotFound", () => Effect.succeed(null)),
      ),
    ),
  );

/**
 * A waiting CSV import's file read with a profile made or chosen on the screen: its first rows, its
 * header, and a test read; `null` for no such import.
 */
export const getCsvPreview = createServerFn({ method: "GET" })
  .middleware([signedIn])
  .validator(
    Schema.toStandardSchemaV1(Schema.Struct({ importId: Schema.String, profile: CsvDefinition })),
  )
  .handler(({ data, context }) =>
    runCore(
      Imports.use((imports) => imports.csvPreview(context.owner, data.importId, data.profile)).pipe(
        Effect.catchTag("ImportNotFound", () => Effect.succeed(null)),
      ),
    ),
  );

/**
 * Runs a waiting or failed import again with the user's answers: its account, how to read it (a
 * definition made on the screen, or a profile chosen by id or key).
 */
export const resumeImport = createServerFn({ method: "POST" })
  .middleware([signedIn])
  .validator(
    Schema.toStandardSchemaV1(
      Schema.Struct({
        importId: Schema.String,
        accountId: Schema.NullOr(Schema.String),
        csvProfile: Schema.NullOr(CsvDefinition),
        profile: Schema.optional(Schema.NullOr(ProfileChoiceInput)),
      }),
    ),
  )
  .handler(({ data, context }) =>
    runCore(
      Imports.use((imports) =>
        imports.resume(context.owner, data.importId, {
          accountId: data.accountId,
          csvProfile: data.csvProfile,
          profile: data.profile ?? null,
        }),
      ).pipe(
        Effect.map((resumed): { resumed: ImportSummary } | Refused => ({ resumed })),
        Effect.catchTags({
          ImportNotFound: () => Effect.succeed({ refused: "IMPORT_NOT_FOUND" }),
          ImportBusy: () => Effect.succeed({ refused: "IMPORT_BUSY" }),
          AccountNotFound: () => Effect.succeed({ refused: "ACCOUNT_NOT_FOUND" }),
          ProfileNotFound: () => Effect.succeed({ refused: "PROFILE_NOT_FOUND" }),
          ProfileUnreadable: () => Effect.succeed({ refused: "PROFILE_UNREADABLE" }),
          ImportUnavailable: () => Effect.succeed({ refused: "IMPORT_UNAVAILABLE" }),
        }),
      ),
    ),
  );

/**
 * Gives the ISINs of the securities a waiting broker's file names without one (#453): kept for the
 * user, and the import runs again once every name it asked is answered, as do the others waiting on
 * them.
 */
export const nameImportSecurities = createServerFn({ method: "POST" })
  .middleware([signedIn])
  .validator(
    Schema.toStandardSchemaV1(
      Schema.Struct({
        importId: Schema.String,
        isins: Schema.Array(Schema.Struct({ name: Schema.String, isin: Schema.String })),
      }),
    ),
  )
  .handler(({ data, context }) =>
    runCore(
      Imports.use((imports) =>
        imports.nameSecurities(context.owner, data.importId, data.isins),
      ).pipe(
        Effect.map((named): { named: ImportSummary } | Refused => ({ named })),
        Effect.catchTags({
          ImportNotFound: () => Effect.succeed({ refused: "IMPORT_NOT_FOUND" }),
          ImportBusy: () => Effect.succeed({ refused: "IMPORT_BUSY" }),
          SecurityNameNotAsked: () => Effect.succeed({ refused: "SECURITY_NAME_NOT_ASKED" }),
          // The one refused, as sent, so that the screen says which field it is in.
          InvalidIsin: ({ isin }) => Effect.succeed({ refused: "INVALID_ISIN", isin }),
          ProfileNotFound: () => Effect.succeed({ refused: "PROFILE_NOT_FOUND" }),
          ProfileUnreadable: () => Effect.succeed({ refused: "PROFILE_UNREADABLE" }),
          ImportUnavailable: () => Effect.succeed({ refused: "IMPORT_UNAVAILABLE" }),
        }),
      ),
    ),
  );

/**
 * Undoes an import: removes exactly its lines and balances, and counts again the lines of other
 * imports held as near duplicates of them. Refused while it runs.
 */
export const undoImport = createServerFn({ method: "POST" })
  .middleware([signedIn])
  .validator(ImportInput)
  .handler(({ data, context }) =>
    runCore(
      Imports.use((imports) => imports.undo(context.owner, data.importId)).pipe(
        Effect.map((undone) => ({
          undone: undone.undone,
          linesRemoved: undone.linesRemoved,
          linesGivenBack: undone.linesGivenBack,
          transfersRemoved: undone.transfersRemoved,
          laterOverlapping: undone.laterOverlapping,
          months: [...undone.months],
          // Whether ISINs given with it stay (#472): the screen says where to change them.
          isinsKept: undone.answersKept.length > 0,
        })),
        Effect.catchTags({
          ImportNotFound: () => Effect.succeed({ refused: "IMPORT_NOT_FOUND" }),
          ImportBusy: () => Effect.succeed({ refused: "IMPORT_BUSY" }),
        }),
      ),
    ),
  );
