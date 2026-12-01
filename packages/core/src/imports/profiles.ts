import { account, importFile, importProfile, statementImport } from "@gousset/db/schema/ledger";
import { UserData } from "@gousset/db/user-data";
import type { QueryFailed, UserTransaction } from "@gousset/db/user-data";
import {
  CsvDefinition,
  csvFile,
  headerMatches,
  matchCsvHeader,
  readCsvHeader,
  readsOperations,
  recognisesFiles,
  testReadCsv,
  testReadOperations,
} from "@gousset/import";
import type { CsvFile, LibraryProfile } from "@gousset/import";
import { and, asc, count, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { Cause, Context, Effect, Exit, Layer, Option, Schema } from "effect";

import { investmentAccountIn } from "../investments/rows";
import {
  ImportNotFound,
  InvalidProfileFile,
  ProfileNameMissing,
  ProfileNotFound,
  ProfileTooLong,
  ProfileUnreadable,
  TooManyProfiles,
} from "./errors";
import { ProfileLibrary } from "./library";
import { isId } from "./rows";
import {
  MAX_PROFILE_FILE,
  MAX_PROFILE_HEADER,
  MAX_PROFILE_NAME,
  MAX_PROFILES,
  MAX_PROFILES_TRIED,
} from "./summary";
import type {
  ImportProfileEntry,
  LibraryEntry,
  LibraryLink,
  LibraryNotices,
  ProfileChoice,
  ProfileDraft,
  ProfileFile,
  ProfileFit,
  ProfilesForImport,
} from "./summary";

// Import profiles (#19, docs/data-model.md, "Import profiles"): the user's own, kept in
// `import_profile`, for the import screen and the MCP door; and the library's (#258,
// `ProfileLibrary`), which read no file until the user takes one, copying it into his own. A stored
// definition is decoded by `CsvDefinition` on its way out (a statement's `CsvProfile` or a broker's
// `OperationsProfile`): one that no longer reads is listed as such, never thrown.
//
// A copy of a library profile keeps its key, the version it was copied from and the definition as
// copied. At a write (an import's job choosing a profile, or the import screen showing what to
// say, `refresh`), a copy he never changed (its definition the one copied, compared in the shape
// its schema writes, never by a date) whose library profile has a newer version takes it, and keeps
// the version it came from until that is said (`acknowledge`); a changed copy is never overwritten:
// the user takes the newer version or keeps his own. A read writes nothing: it says what a copy
// will take.

type StoredEntry = Extract<ImportProfileEntry, { source: "stored" }>;

type Library = ReadonlyArray<LibraryProfile>;

const decodeDefinition = Schema.decodeUnknownOption(CsvDefinition);

const encodeDefinition = Schema.encodeSync(CsvDefinition);

const ProfileJson = Schema.fromJsonString(CsvDefinition);

const decodeFile = Schema.decodeUnknownExit(ProfileJson);

const storedColumns = {
  id: importProfile.id,
  name: importProfile.name,
  institution: importProfile.institution,
  kind: importProfile.kind,
  header: importProfile.header,
  definition: importProfile.definition,
  libraryKey: importProfile.libraryKey,
  libraryVersion: importProfile.libraryVersion,
  libraryDefinition: importProfile.libraryDefinition,
  libraryUpdatedFrom: importProfile.libraryUpdatedFrom,
  libraryKeptVersion: importProfile.libraryKeptVersion,
};

type StoredRow = Pick<typeof importProfile.$inferSelect, keyof typeof storedColumns>;

/** A definition as its schema writes it: two definitions that read alike give the same text. */
const written = (definition: CsvDefinition) => JSON.stringify(encodeDefinition(definition));

/**
 * Whether a copy's definition is no longer the one it was copied with. One that no longer decodes,
 * on either side, counts as changed: it is never overwritten.
 */
function changedSinceCopied(row: Pick<StoredRow, "definition" | "libraryDefinition">): boolean {
  const now = decodeDefinition(row.definition);
  const copied = decodeDefinition(row.libraryDefinition);

  if (Option.isNone(now) || Option.isNone(copied)) {
    return true;
  }

  return written(now.value) !== written(copied.value);
}

/** What a copy knows of the library profile it was copied from; `null` for one not copied. */
function linkOf(row: StoredRow, library: Library): LibraryLink | null {
  const { libraryKey: key, libraryVersion: version, libraryKeptVersion: kept } = row;

  if (key === null || version === null) {
    return null;
  }

  const found = library.find((each) => each.key === key);
  const changed = changedSinceCopied(row);

  // A changed copy is told until the user chooses; an unchanged one takes it at the next write.
  const newer =
    found !== undefined &&
    found.version > version &&
    (!changed || (kept ?? 0) < found.version)
      ? found.version
      : null;

  return {
    key,
    name: found?.name ?? null,
    version,
    changed,
    newer,
    updatedFrom: row.libraryUpdatedFrom,
  };
}

function storedEntry(row: StoredRow, library: Library): StoredEntry {
  return {
    source: "stored",
    id: row.id,
    name: row.name,
    institution: row.institution,
    kind: row.kind,
    header: row.header,
    definition: Option.getOrNull(decodeDefinition(row.definition)),
    library: linkOf(row, library),
  };
}

function libraryEntry(profile: LibraryProfile, copies: number): LibraryEntry {
  return {
    source: "library",
    key: profile.key,
    name: profile.name,
    institution: null,
    kind: profile.reads,
    header: profile.header,
    definition: profile.profile,
    version: profile.version,
    checked: profile.checked,
    description: profile.description,
    copies,
  };
}

/**
 * Brings the user's copies of library profiles he never changed up to date with the library's
 * newer versions, at a write: the definition, the version, the definition copied, and the version
 * it came from, kept until said. Their header stays: it is the one of the files the user took it
 * for (the library's, or his own file's when saved from a preview), which the newer version reads
 * too. Their `updated_at` stays, so that they are tried in the same order.
 */
async function refreshCopies(transaction: UserTransaction, library: Library): Promise<void> {
  const copies = await transaction
    .select(storedColumns)
    .from(importProfile)
    .where(isNotNull(importProfile.libraryKey));

  const stale = copies.flatMap((row) => {
    const found = library.find((each) => each.key === row.libraryKey);

    return found === undefined ||
      row.libraryVersion === null ||
      found.version <= row.libraryVersion ||
      changedSinceCopied(row)
      ? []
      : [{ row, found }];
  });

  // A user has a handful of copies, and none is stale but after an update: one at a time.
  for (const { row, found } of stale) {
    await transaction
      .update(importProfile)
      .set({
        definition: found.profile,
        libraryDefinition: found.profile,
        libraryVersion: found.version,
        header: row.header ?? found.header,
        libraryUpdatedFrom: row.libraryUpdatedFrom ?? row.libraryVersion,
        libraryKeptVersion: null,
        updatedAt: sql`${importProfile.updatedAt}`,
      })
      .where(eq(importProfile.id, row.id));
  }
}

/** A profile that may read a file, and what an import records of it once it does. */
export type ProfileCandidate = {
  readonly header: string | null;
  readonly profile: CsvDefinition;
  readonly profileId: string | null;
  /** A library profile read without being taken: `import.shipped_profile` keeps its key. */
  readonly libraryKey: string | null;
};

/**
 * The user's profiles, statements' and brokers' operations' alike, in the order a CSV file is
 * matched against them: the most recently updated first. At most `MAX_PROFILES_TRIED`: saving keeps
 * them under `MAX_PROFILES`, and the update's copies (#258) under five more; the limit here bounds
 * the profiles tried on a file even past two saves made at once.
 */
const storedProfiles = (transaction: UserTransaction): Promise<ReadonlyArray<StoredRow>> =>
  transaction
    .select(storedColumns)
    .from(importProfile)
    .orderBy(desc(importProfile.updatedAt), desc(importProfile.id))
    .limit(MAX_PROFILES_TRIED);

/**
 * The profiles a CSV file is matched against, in order: the user's that still decode, the most
 * recently updated first, his unchanged copies of library profiles brought up to date first. No
 * profile of the library is tried until he takes it (#258).
 */
export async function profileCandidates(
  transaction: UserTransaction,
  library: Library,
): Promise<ReadonlyArray<ProfileCandidate>> {
  await refreshCopies(transaction, library);

  const rows = await storedProfiles(transaction);

  return rows.flatMap((row): Array<ProfileCandidate> => {
    const definition = decodeDefinition(row.definition);

    return Option.isSome(definition)
      ? [{ header: row.header, profile: definition.value, profileId: row.id, libraryKey: null }]
      : [];
  });
}

/**
 * Where an import's file goes, as far as which profiles may read it (#250): an investment account
 * kept by its lines, the only one a broker's operations go into; another account; or none known
 * yet (chosen by the user or found by the import).
 */
export type FileDestination = "investment" | "other" | "unknown";

/** Where a file whose account is `accountId`, or none yet, goes. */
export async function fileDestination(
  transaction: UserTransaction,
  accountId: string | null,
): Promise<FileDestination> {
  if (accountId === null) {
    return "unknown";
  }

  const found = await investmentAccountIn(transaction, accountId);

  if ("account" in found) {
    return "investment";
  }

  return "missing" in found ? "unknown" : "other";
}

/**
 * The profiles that may read a file going to `destination`, in the order they are tried. An
 * operations profile finding its columns by names ("Date", "Amount") recognises a bank statement's
 * header too: on an account that takes no operations, none is tried; with no account known, the
 * statements' come first, so that a statement profile wins a file both recognise; on an investment
 * account, all are, in their order.
 */
function forDestination<T>(
  profiles: ReadonlyArray<T>,
  readsOperationsOf: (profile: T) => boolean,
  destination: FileDestination,
): ReadonlyArray<T> {
  switch (destination) {
    case "investment": {
      return profiles;
    }

    case "other": {
      return profiles.filter((profile) => !readsOperationsOf(profile));
    }

    case "unknown": {
      return [
        ...profiles.filter((profile) => !readsOperationsOf(profile)),
        ...profiles.filter(readsOperationsOf),
      ];
    }
  }
}

/** The candidates tried on a file going to `destination` (`forDestination`). */
export const candidatesFor = (
  candidates: ReadonlyArray<ProfileCandidate>,
  destination: FileDestination,
): ReadonlyArray<ProfileCandidate> =>
  forDestination(candidates, (candidate) => readsOperations(candidate.profile), destination);

/**
 * The first candidate whose header the file has (`matchCsvHeader`), or `undefined`. The file is
 * decoded once, and each candidate reads its top only.
 */
export const matchProfile = (
  bytes: Uint8Array,
  candidates: ReadonlyArray<ProfileCandidate>,
): Effect.Effect<ProfileCandidate | undefined> => matchCsvHeader(csvFile(bytes), candidates);

/** A text no longer than `limit` characters, or `ProfileTooLong` for `field`. */
function withinLength(
  field: ProfileTooLong["field"],
  text: string,
  limit: number,
): Effect.Effect<string, ProfileTooLong> {
  return text.length > limit
    ? Effect.fail(new ProfileTooLong({ field, limit }))
    : Effect.succeed(text);
}

/** A name as kept: trimmed; a blank one is refused, and one too long. */
function nameOf(name: string): Effect.Effect<string, ProfileNameMissing | ProfileTooLong> {
  const trimmed = name.trim();

  return trimmed === ""
    ? Effect.fail(new ProfileNameMissing())
    : withinLength("name", trimmed, MAX_PROFILE_NAME);
}

function institutionOf(institution: string | null): Effect.Effect<string | null, ProfileTooLong> {
  const trimmed = institution?.trim() ?? "";

  return trimmed === ""
    ? Effect.succeed(null)
    : withinLength("institution", trimmed, MAX_PROFILE_NAME);
}

/** A file name from the profile's name: letters and digits, the rest a dash. */
function fileNameOf(name: string): string {
  const base = name
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 60);

  return `${base === "" ? "profile" : base}.gousset-profile.json`;
}

/** How much of a decoding error a refusal quotes: enough to say what is wrong. */
const PROBLEM_LENGTH = 600;

type Failure = QueryFailed;

/** Why a profile is not kept: no name, a text too long, or as many profiles kept as allowed. */
type Refused = ProfileNameMissing | ProfileTooLong | TooManyProfiles;

/** The user's import profiles and the library's, for the user `owner` of each call. */
export class ImportProfiles extends Context.Service<
  ImportProfiles,
  {
    /** The user's profiles, by name; a read: a copy says the newer version it will take. */
    readonly list: (owner: string) => Effect.Effect<ReadonlyArray<ImportProfileEntry>, Failure>;
    /** The library's profiles, in its order, each with how many copies of it the user has. */
    readonly library: (owner: string) => Effect.Effect<ReadonlyArray<LibraryEntry>, Failure>;
    readonly show: (
      owner: string,
      choice: ProfileChoice,
    ) => Effect.Effect<ImportProfileEntry, ProfileNotFound | Failure>;
    /**
     * Saves a new profile of the user's: from the import screen's preview or the MCP door, with the
     * header of the file it was made on, so that the next file with that header is read with it.
     * Started from a library profile (`fromLibrary`), it is a copy of it, changed or not.
     */
    readonly save: (
      owner: string,
      draft: ProfileDraft,
    ) => Effect.Effect<ImportProfileEntry, ProfileNotFound | Refused | Failure>;
    /** Copies a profile of the library, as it is, into the user's: a copy he never changed. */
    readonly take: (
      owner: string,
      key: string,
    ) => Effect.Effect<ImportProfileEntry, ProfileNotFound | Refused | Failure>;
    /**
     * For a copy the user changed: takes the library's newer version in place of his changes, or
     * keeps his own and is not told of that version again. Either does nothing to a copy with no
     * newer version; a profile that is no copy is refused (`ProfileNotFound`).
     */
    readonly takeNewer: (
      owner: string,
      profileId: string,
    ) => Effect.Effect<ImportProfileEntry, ProfileNotFound | Failure>;
    readonly keepOwn: (
      owner: string,
      profileId: string,
    ) => Effect.Effect<ImportProfileEntry, ProfileNotFound | Failure>;
    /**
     * What to say of his copies, writing nothing: those brought up to date on their own, until
     * `acknowledge`d, and his changed ones whose library profile has a newer version, until he
     * takes it or keeps his own.
     */
    readonly notices: (owner: string) => Effect.Effect<LibraryNotices, Failure>;
    /** Brings his unchanged copies up to date with the library's newer versions: a write. */
    readonly refresh: (owner: string) => Effect.Effect<void, Failure>;
    /** Forgets that these copies were brought up to date, once said: a write. */
    readonly acknowledge: (
      owner: string,
      profileIds: ReadonlyArray<string>,
    ) => Effect.Effect<void, Failure>;
    readonly rename: (
      owner: string,
      profileId: string,
      name: string,
    ) => Effect.Effect<
      ImportProfileEntry,
      ProfileNotFound | ProfileNameMissing | ProfileTooLong | Failure
    >;
    /** Deletes one of the user's profiles; the imports it read forget it, and keep their lines. */
    readonly remove: (
      owner: string,
      profileId: string,
    ) => Effect.Effect<void, ProfileNotFound | Failure>;
    /** The profile's definition as a file to share: its JSON, `CsvProfile`'s. */
    readonly exportFile: (
      owner: string,
      choice: ProfileChoice,
    ) => Effect.Effect<ProfileFile, ProfileNotFound | ProfileUnreadable | Failure>;
    /**
     * Saves a profile shared as a file (`exportFile`'s) under the name the user gives it, with no
     * header: one that finds its columns by their names recognises any file whose header names
     * them (`recognisesFiles`), one of places none until saved again from a preview. A file longer
     * than `MAX_PROFILE_FILE` is refused before it is parsed.
     */
    readonly importFile: (
      owner: string,
      shared: {
        readonly name: string;
        readonly institution: string | null;
        readonly content: string;
      },
    ) => Effect.Effect<ImportProfileEntry, InvalidProfileFile | Refused | Failure>;
    /**
     * The definition of a chosen profile and what an import records of it: refused for a profile
     * the user does not have, or one that no longer reads.
     */
    readonly resolve: (
      owner: string,
      choice: ProfileChoice,
    ) => Effect.Effect<ProfileCandidate, ProfileNotFound | ProfileUnreadable | Failure>;
    /**
     * Which profiles read a CSV import's file: of the user's, those that recognise its header
     * (`headerMatches`), then those that recognise no file whose test read of the file's top
     * passes, each among those an upload tries for the import's account and in their order
     * (`candidatesFor`, `ProfilesForImport`); the library's that would, the same way; and the
     * profile the import used.
     */
    readonly forImport: (
      owner: string,
      importId: string,
    ) => Effect.Effect<ProfilesForImport, ImportNotFound | Failure>;
  }
>()("@gousset/core/ImportProfiles") {}

/** How many copies of each library profile the user has, by key. */
async function copiesByKey(transaction: UserTransaction): Promise<ReadonlyMap<string, number>> {
  const rows = await transaction
    .select({ key: importProfile.libraryKey, copies: count() })
    .from(importProfile)
    .where(isNotNull(importProfile.libraryKey))
    .groupBy(importProfile.libraryKey);

  return new Map(
    rows.flatMap((row): Array<[string, number]> =>
      row.key === null ? [] : [[row.key, row.copies]],
    ),
  );
}

/** One of the user's profiles, by id. */
const findStored = (
  owner: string,
  profileId: string,
  library: Library,
): Effect.Effect<StoredEntry, ProfileNotFound | Failure, UserData> =>
  Effect.gen(function* () {
    const userData = yield* UserData;

    const found = isId(profileId)
      ? yield* userData.transaction(owner, async (transaction) => {
          const [row] = await transaction
            .select(storedColumns)
            .from(importProfile)
            .where(eq(importProfile.id, profileId));

          return row === undefined ? undefined : storedEntry(row, library);
        })
      : undefined;

    if (found === undefined) {
      return yield* new ProfileNotFound({ profile: profileId });
    }

    return found;
  });

/** A profile of the library, by key, with how many copies of it the user has. */
const findInLibrary = (
  owner: string,
  key: string,
  library: Library,
): Effect.Effect<LibraryEntry, ProfileNotFound | Failure, UserData> =>
  Effect.gen(function* () {
    const found = library.find((each) => each.key === key);

    if (found === undefined) {
      return yield* new ProfileNotFound({ profile: key });
    }

    const userData = yield* UserData;
    const copies = yield* userData.transaction(owner, copiesByKey);

    return libraryEntry(found, copies.get(key) ?? 0);
  });

/** A profile chosen by id or key, whether or not its definition still reads. */
const showProfile = (
  owner: string,
  choice: ProfileChoice,
  library: Library,
): Effect.Effect<ImportProfileEntry, ProfileNotFound | Failure, UserData> =>
  choice.kind === "stored"
    ? findStored(owner, choice.id, library)
    : findInLibrary(owner, choice.key, library);

/** A chosen profile and its definition, or why it has none. */
const chosenDefinition = (owner: string, choice: ProfileChoice, library: Library) =>
  Effect.flatMap(showProfile(owner, choice, library), (entry) =>
    entry.definition === null
      ? Effect.fail(
          new ProfileUnreadable({ profile: choice.kind === "stored" ? choice.id : choice.key }),
        )
      : Effect.succeed({ entry, definition: entry.definition }),
  );

/**
 * The definition of a profile chosen by id or key, and what an import records of it: refused for a
 * profile the user does not have, or one that no longer reads. `Imports.resume` reads with it; a
 * waiting import resumed with the key of a profile shipped until 0.6 reads with the library's.
 */
export const resolveProfile = (
  owner: string,
  choice: ProfileChoice,
): Effect.Effect<
  ProfileCandidate,
  ProfileNotFound | ProfileUnreadable | Failure,
  UserData | ProfileLibrary
> =>
  Effect.gen(function* () {
    const { profiles: library } = yield* ProfileLibrary;
    const { entry, definition } = yield* chosenDefinition(owner, choice, library);

    return {
      header: entry.header,
      profile: definition,
      profileId: entry.source === "stored" ? entry.id : null,
      libraryKey: entry.source === "library" ? entry.key : null,
    };
  });

/** Where a profile saved comes from: a library profile's version, or nothing. */
type Origin = { readonly key: string; readonly version: number; readonly copied: CsvDefinition };

/** `ImportProfiles` on the database (`UserData`) and the library (`ProfileLibrary`). */
export const importProfilesLayer = Layer.effect(
  ImportProfiles,
  Effect.gen(function* () {
    const userData = yield* UserData;
    const { profiles: library } = yield* ProfileLibrary;

    const inTransaction = <A>(owner: string, work: (transaction: UserTransaction) => Promise<A>) =>
      userData.transaction(owner, work);

    const withUserData = <A, E>(effect: Effect.Effect<A, E, UserData>) =>
      Effect.provideService(effect, UserData, userData);

    const definitionOf = (owner: string, choice: ProfileChoice) =>
      withUserData(chosenDefinition(owner, choice, library));

    /** The library's profile under `key`, as the version a copy is linked to. */
    const originOf = (key: string): Effect.Effect<Origin, ProfileNotFound> => {
      const found = library.find((each) => each.key === key);

      return found === undefined
        ? Effect.fail(new ProfileNotFound({ profile: key }))
        : Effect.succeed({ key: found.key, version: found.version, copied: found.profile });
    };

    const insert = (owner: string, draft: ProfileDraft, origin: Origin | null) =>
      Effect.gen(function* () {
        const name = yield* nameOf(draft.name);
        const institution = yield* institutionOf(draft.institution);

        const header =
          draft.header === null
            ? null
            : yield* withinLength("header", draft.header, MAX_PROFILE_HEADER);

        const inserted = yield* inTransaction(owner, async (transaction) => {
          const [kept] = await transaction.select({ total: count() }).from(importProfile);

          if ((kept?.total ?? 0) >= MAX_PROFILES) {
            return { full: true, row: undefined };
          }

          const [row] = await transaction
            .insert(importProfile)
            .values({
              userId: owner,
              name,
              institution,
              kind: readsOperations(draft.definition) ? "operations" : "statement",
              definition: draft.definition,
              header,
              libraryKey: origin?.key ?? null,
              libraryVersion: origin?.version ?? null,
              libraryDefinition: origin?.copied ?? null,
            })
            .returning(storedColumns);

          return { full: false, row };
        });

        if (inserted.full) {
          return yield* new TooManyProfiles({ limit: MAX_PROFILES });
        }

        if (inserted.row === undefined) {
          return yield* Effect.die(new Error("The insert returned no row."));
        }

        return storedEntry(inserted.row, library);
      });

    /** One of the user's copies of a library profile, with its link, or `ProfileNotFound`. */
    const findCopy = (owner: string, profileId: string) =>
      Effect.flatMap(withUserData(findStored(owner, profileId, library)), (entry) =>
        entry.library === null
          ? Effect.fail(new ProfileNotFound({ profile: profileId }))
          : Effect.succeed({ entry, link: entry.library }),
      );

    /** A copy as an update of it returned it, or `ProfileNotFound` when it went meanwhile. */
    const updatedCopy = (
      owner: string,
      profileId: string,
      update: (transaction: UserTransaction) => Promise<ReadonlyArray<StoredRow>>,
    ) =>
      Effect.flatMap(inTransaction(owner, update), ([row]) =>
        row === undefined
          ? Effect.fail(new ProfileNotFound({ profile: profileId }))
          : Effect.succeed(storedEntry(row, library)),
      );

    return {
      list: (owner) =>
        inTransaction(owner, (transaction) =>
          transaction
            .select(storedColumns)
            .from(importProfile)
            .orderBy(asc(importProfile.name), asc(importProfile.id)),
        ).pipe(
          Effect.map((rows): ReadonlyArray<ImportProfileEntry> =>
            rows.map((row) => storedEntry(row, library)),
          ),
        ),

      library: (owner) =>
        Effect.map(inTransaction(owner, copiesByKey), (copies) =>
          library.map((profile) => libraryEntry(profile, copies.get(profile.key) ?? 0)),
        ),

      show: (owner, choice) => withUserData(showProfile(owner, choice, library)),

      save: (owner, draft) =>
        Effect.gen(function* () {
          const origin = draft.fromLibrary === null ? null : yield* originOf(draft.fromLibrary);

          return yield* insert(owner, draft, origin);
        }),

      take: (owner, key) =>
        Effect.gen(function* () {
          const origin = yield* originOf(key);
          const found = library.find((each) => each.key === key);

          return yield* insert(
            owner,
            {
              name: found?.name ?? key,
              institution: null,
              definition: origin.copied,
              header: found?.header ?? null,
              fromLibrary: key,
            },
            origin,
          );
        }),

      takeNewer: (owner, profileId) =>
        Effect.gen(function* () {
          const { entry, link } = yield* findCopy(owner, profileId);
          const found = library.find((each) => each.key === link.key);

          if (found === undefined || found.version <= link.version) {
            return entry;
          }

          // The user's choice: tried first among his profiles from now on, as one saved is.
          return yield* updatedCopy(owner, profileId, (transaction) =>
            transaction
              .update(importProfile)
              .set({
                definition: found.profile,
                libraryDefinition: found.profile,
                libraryVersion: found.version,
                header: entry.header ?? found.header,
                libraryUpdatedFrom: null,
                libraryKeptVersion: null,
              })
              .where(eq(importProfile.id, profileId))
              .returning(storedColumns),
          );
        }),

      keepOwn: (owner, profileId) =>
        Effect.gen(function* () {
          const { entry, link } = yield* findCopy(owner, profileId);

          // An unchanged copy takes the newer version on its own: there is nothing to keep.
          if (link.newer === null || !link.changed) {
            return entry;
          }

          // Nothing of how it reads changes: it is tried where it was.
          return yield* updatedCopy(owner, profileId, (transaction) =>
            transaction
              .update(importProfile)
              .set({
                libraryKeptVersion: link.newer,
                updatedAt: sql`${importProfile.updatedAt}`,
              })
              .where(eq(importProfile.id, profileId))
              .returning(storedColumns),
          );
        }),

      notices: (owner) =>
        inTransaction(owner, async (transaction): Promise<LibraryNotices> => {
          const copies = await transaction
            .select(storedColumns)
            .from(importProfile)
            .where(isNotNull(importProfile.libraryKey))
            .orderBy(asc(importProfile.name), asc(importProfile.id));

          const updated = copies.flatMap(({ id, name, libraryUpdatedFrom, libraryVersion }) =>
            libraryUpdatedFrom === null || libraryVersion === null
              ? []
              : [{ id, name, from: libraryUpdatedFrom, to: libraryVersion }],
          );

          // A changed copy's newer version only: an unchanged one takes it at the next write.
          const newer = copies.flatMap((row) => {
            const link = linkOf(row, library);

            return link === null || link.newer === null || !link.changed
              ? []
              : [{ id: row.id, name: row.name, version: link.version, newer: link.newer }];
          });

          return { updated, newer };
        }),

      refresh: (owner) =>
        inTransaction(owner, (transaction) => refreshCopies(transaction, library)),

      acknowledge: (owner, profileIds) => {
        // The copies said, by their ids: one brought up to date meanwhile is said next time.
        const said = profileIds.filter(isId);

        return said.length === 0
          ? Effect.void
          : Effect.asVoid(
              inTransaction(owner, (transaction) =>
                transaction
                  .update(importProfile)
                  .set({ libraryUpdatedFrom: null, updatedAt: sql`${importProfile.updatedAt}` })
                  .where(inArray(importProfile.id, said)),
              ),
            );
      },

      rename: (owner, profileId, name) =>
        Effect.gen(function* () {
          const renamed = yield* nameOf(name);

          if (!isId(profileId)) {
            return yield* new ProfileNotFound({ profile: profileId });
          }

          const [row] = yield* inTransaction(owner, (transaction) =>
            transaction
              .update(importProfile)
              .set({ name: renamed })
              .where(eq(importProfile.id, profileId))
              .returning(storedColumns),
          );

          if (row === undefined) {
            return yield* new ProfileNotFound({ profile: profileId });
          }

          return storedEntry(row, library);
        }),

      remove: (owner, profileId) =>
        Effect.gen(function* () {
          if (!isId(profileId)) {
            return yield* new ProfileNotFound({ profile: profileId });
          }

          const removed = yield* inTransaction(owner, (transaction) =>
            transaction
              .delete(importProfile)
              .where(eq(importProfile.id, profileId))
              .returning({ id: importProfile.id }),
          );

          if (removed.length === 0) {
            return yield* new ProfileNotFound({ profile: profileId });
          }
        }),

      exportFile: (owner, choice) =>
        Effect.map(definitionOf(owner, choice), ({ entry, definition }) => ({
          fileName: fileNameOf(entry.name),
          content: `${JSON.stringify(encodeDefinition(definition), null, 2)}\n`,
        })),

      importFile: (owner, shared) =>
        Effect.gen(function* () {
          const content = yield* withinLength("file", shared.content, MAX_PROFILE_FILE);
          const decoded = decodeFile(content);

          if (Exit.isFailure(decoded)) {
            const issue = Cause.squash(decoded.cause);

            const problem =
              issue instanceof Error ? issue.message : "It holds no profile Gousset reads.";

            return yield* new InvalidProfileFile({ problem: problem.slice(0, PROBLEM_LENGTH) });
          }

          return yield* insert(
            owner,
            {
              name: shared.name,
              institution: shared.institution,
              definition: decoded.value,
              header: null,
              fromLibrary: null,
            },
            null,
          );
        }),

      resolve: (owner, choice) =>
        resolveProfile(owner, choice).pipe(
          Effect.provideService(UserData, userData),
          Effect.provideService(ProfileLibrary, { profiles: library }),
        ),

      forImport: (owner, importId) =>
        Effect.gen(function* () {
          const found = yield* inTransaction(owner, async (transaction) => {
            if (!isId(importId)) {
              return undefined;
            }

            const [row] = await transaction
              .select({
                fileName: statementImport.fileName,
                status: statementImport.status,
                accountId: statementImport.accountId,
                profileId: statementImport.profileId,
                shippedProfile: statementImport.shippedProfile,
                currency: account.currency,
                content: importFile.content,
              })
              .from(statementImport)
              .innerJoin(importFile, eq(importFile.importId, statementImport.id))
              .leftJoin(account, eq(account.id, statementImport.accountId))
              .where(and(eq(statementImport.id, importId), eq(statementImport.format, "csv")));

            if (row === undefined) {
              return undefined;
            }

            const stored = await storedProfiles(transaction);
            const copies = await copiesByKey(transaction);
            const destination = await fileDestination(transaction, row.accountId);

            return {
              row,
              stored: stored.map((each) => storedEntry(each, library)),
              offered: library.map((profile) =>
                libraryEntry(profile, copies.get(profile.key) ?? 0),
              ),
              destination,
            };
          });

          if (found === undefined) {
            return yield* new ImportNotFound({ importId });
          }

          const { row, stored, offered, destination } = found;

          // In the order an upload tries them (`profileCandidates`, `candidatesFor`): at most
          // fifty-five of the user's, then the library's apart, on a file decoded once, each reading
          // its top only.
          const file = csvFile(row.content);

          const tryEach = (entries: ReadonlyArray<ImportProfileEntry>) =>
            Effect.map(
              Effect.forEach(
                forDestination(
                  entries,
                  (entry) => entry.definition !== null && readsOperations(entry.definition),
                  destination,
                ),
                (entry) => fits(file, entry, row.currency),
              ),
              (tried) => {
                const fitting = tried.flatMap((fit) => (fit === undefined ? [] : [fit]));

                // A header match before a test read, as an upload reads a file by its header only.
                return [
                  ...fitting.filter((fit) => fit.by === "header"),
                  ...fitting.filter((fit) => fit.by === "test-read"),
                ];
              },
            );

          const fitting = yield* tryEach(stored);
          const fromLibrary = yield* tryEach(offered);

          const used =
            stored.find((entry) => entry.id === row.profileId) ??
            offered.find((entry) => entry.key === row.shippedProfile) ??
            null;

          return {
            fileName: row.fileName,
            status: row.status,
            used,
            fitting,
            library: fromLibrary,
          };
        }),
    };
  }),
);

/**
 * How a profile reads a file: by its header, as an upload recognises it; by a test read when it
 * recognises no file (`recognisesFiles`); or not at all.
 */
const fits = (
  file: CsvFile,
  entry: ImportProfileEntry,
  currency: string | null,
): Effect.Effect<ProfileFit | undefined> => {
  const { definition } = entry;

  if (definition === null) {
    return Effect.succeed(undefined);
  }

  if (recognisesFiles({ header: entry.header, profile: definition })) {
    return readCsvHeader(file, definition).pipe(
      Effect.match({
        onFailure: () => undefined,
        onSuccess: (header) =>
          headerMatches({ header: entry.header, profile: definition }, header)
            ? { profile: entry, by: "header" }
            : undefined,
      }),
    );
  }

  const tried = readsOperations(definition)
    ? Effect.asVoid(testReadOperations(file, definition, currency))
    : Effect.asVoid(testReadCsv(file, definition, currency));

  return tried.pipe(
    Effect.match({
      onFailure: () => undefined,
      onSuccess: () => ({ profile: entry, by: "test-read" }),
    }),
  );
};
