import { ImportProfiles } from "@gousset/core";
import type { ProfileTooLong, TooManyProfiles } from "@gousset/core";
import { createServerFn } from "@tanstack/react-start";
import { Effect, Schema } from "effect";

import { runCore } from "@/services";

import { ImportProfileInput, RenameProfileInput, SaveProfileInput } from "./import-profile-inputs";
import { signedIn } from "./month";

// The import screen's calls for CSV profiles (#19) and their library (#258), on `@gousset/core`'s
// `ImportProfiles`, as the MCP door's `imports` tool reads them. A refusal comes back as a code the
// screen translates.

/** A profile chosen to read a file: one of the user's, by id, or one of the library, by key. */
export const ProfileChoiceInput = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("stored"), id: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("library"), key: Schema.String }),
]);

const ProfileIdInput = Schema.Struct({ profileId: Schema.String });

/** A text past its length: which, and the most it takes, for the screen to say. */
const tooLong = (refusal: ProfileTooLong) =>
  Effect.succeed({ refused: "PROFILE_TOO_LONG", field: refusal.field, limit: refusal.limit });

/** As many profiles kept as allowed: one is deleted before another is saved. */
const tooMany = (refusal: TooManyProfiles) =>
  Effect.succeed({ refused: "TOO_MANY_PROFILES", limit: refusal.limit });

/** The user's profiles, by name; a read: a copy says the newer version it will take. */
export const listImportProfiles = createServerFn({ method: "GET" })
  .middleware([signedIn])
  .handler(({ context }) =>
    runCore(ImportProfiles.use((profiles) => profiles.list(context.owner))),
  );

/** The library's profiles, none the user's until taken, each with how many copies he has. */
export const listLibraryProfiles = createServerFn({ method: "GET" })
  .middleware([signedIn])
  .handler(({ context }) =>
    runCore(ImportProfiles.use((profiles) => profiles.library(context.owner))),
  );

/**
 * What the import screen says of the user's copies of library profiles, as it shows it: a write.
 * His unchanged copies are brought up to date first; those brought up to date, by this call or an
 * import before, are said once (this call forgets them); his changed ones the library has a newer
 * version of are said until he chooses. A read, here or through the MCP door, writes nothing.
 */
export const readLibraryNotices = createServerFn({ method: "POST" })
  .middleware([signedIn])
  .handler(({ context }) =>
    runCore(
      ImportProfiles.use((profiles) =>
        Effect.gen(function* () {
          yield* profiles.refresh(context.owner);

          const notices = yield* profiles.notices(context.owner);

          yield* profiles.acknowledge(
            context.owner,
            notices.updated.map((each) => each.id),
          );

          return notices;
        }),
      ),
    ),
  );

/** For a copy the user changed: take the library's newer version, or keep his own. */
export const chooseLibraryVersion = createServerFn({ method: "POST" })
  .middleware([signedIn])
  .validator(
    Schema.toStandardSchemaV1(
      Schema.Struct({ profileId: Schema.String, choice: Schema.Literals(["take", "keep"]) }),
    ),
  )
  .handler(({ data, context }) =>
    runCore(
      ImportProfiles.use((profiles) =>
        data.choice === "take"
          ? profiles.takeNewer(context.owner, data.profileId)
          : profiles.keepOwn(context.owner, data.profileId),
      ).pipe(
        Effect.map((chosen) => ({ chosen })),
        Effect.catchTag("ProfileNotFound", () => Effect.succeed({ refused: "PROFILE_NOT_FOUND" })),
      ),
    ),
  );

/**
 * The profiles that read a CSV import's file (by its header, then by a test read) and the one it
 * used; `null` for no such import.
 */
export const getImportProfilesFor = createServerFn({ method: "GET" })
  .middleware([signedIn])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ importId: Schema.String })))
  .handler(({ data, context }) =>
    runCore(
      ImportProfiles.use((profiles) => profiles.forImport(context.owner, data.importId)).pipe(
        Effect.catchTag("ImportNotFound", () => Effect.succeed(null)),
      ),
    ),
  );

/**
 * Saves a profile made from a preview: its name, the institution or `null`, how it reads, and the
 * header of the file it was made on (normalised, as the CSV questions give it), or `null`.
 */
export const saveImportProfile = createServerFn({ method: "POST" })
  .middleware([signedIn])
  .validator(Schema.toStandardSchemaV1(SaveProfileInput))
  .handler(({ data, context }) =>
    runCore(
      ImportProfiles.use((profiles) => profiles.save(context.owner, data)).pipe(
        Effect.map((saved) => ({ saved })),
        Effect.catchTags({
          ProfileNameMissing: () => Effect.succeed({ refused: "PROFILE_NAME_MISSING" }),
          ProfileNotFound: () => Effect.succeed({ refused: "PROFILE_NOT_FOUND" }),
          ProfileTooLong: tooLong,
          TooManyProfiles: tooMany,
        }),
      ),
    ),
  );

export const renameImportProfile = createServerFn({ method: "POST" })
  .middleware([signedIn])
  .validator(Schema.toStandardSchemaV1(RenameProfileInput))
  .handler(({ data, context }) =>
    runCore(
      ImportProfiles.use((profiles) =>
        profiles.rename(context.owner, data.profileId, data.name),
      ).pipe(
        Effect.map((renamed) => ({ renamed })),
        Effect.catchTags({
          ProfileNotFound: () => Effect.succeed({ refused: "PROFILE_NOT_FOUND" }),
          ProfileNameMissing: () => Effect.succeed({ refused: "PROFILE_NAME_MISSING" }),
          ProfileTooLong: tooLong,
        }),
      ),
    ),
  );

/** Deletes one of the user's profiles; the imports it read keep their lines. */
export const deleteImportProfile = createServerFn({ method: "POST" })
  .middleware([signedIn])
  .validator(Schema.toStandardSchemaV1(ProfileIdInput))
  .handler(({ data, context }) =>
    runCore(
      ImportProfiles.use((profiles) => profiles.remove(context.owner, data.profileId)).pipe(
        Effect.as({ deleted: true }),
        Effect.catchTag("ProfileNotFound", () => Effect.succeed({ refused: "PROFILE_NOT_FOUND" })),
      ),
    ),
  );

/** A profile as a file to share: its name and its JSON. */
export const exportImportProfile = createServerFn({ method: "GET" })
  .middleware([signedIn])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ profile: ProfileChoiceInput })))
  .handler(({ data, context }) =>
    runCore(
      ImportProfiles.use((profiles) => profiles.exportFile(context.owner, data.profile)).pipe(
        Effect.map((file) => ({ file })),
        Effect.catchTags({
          ProfileNotFound: () => Effect.succeed({ refused: "PROFILE_NOT_FOUND" }),
          ProfileUnreadable: () => Effect.succeed({ refused: "PROFILE_UNREADABLE" }),
        }),
      ),
    ),
  );

/**
 * Saves a profile shared as a file, under the name the user gives it; a file of more than 64 KiB is
 * refused before its JSON is parsed.
 */
export const importImportProfile = createServerFn({ method: "POST" })
  .middleware([signedIn])
  .validator(Schema.toStandardSchemaV1(ImportProfileInput))
  .handler(({ data, context }) =>
    runCore(
      ImportProfiles.use((profiles) => profiles.importFile(context.owner, data)).pipe(
        Effect.map((saved) => ({ saved })),
        Effect.catchTags({
          InvalidProfileFile: (invalid) =>
            Effect.succeed({ refused: "INVALID_PROFILE_FILE", problem: invalid.problem }),
          ProfileNameMissing: () => Effect.succeed({ refused: "PROFILE_NAME_MISSING" }),
          ProfileTooLong: tooLong,
          TooManyProfiles: tooMany,
        }),
      ),
    ),
  );
