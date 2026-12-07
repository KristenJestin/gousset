import { Schema } from "effect";

// Why an import refuses a call. Each names what the screen and the MCP door need to say what to do,
// and nothing of the file: no label, no amount, no file name.

/** The file is empty. */
export class EmptyFile extends Schema.TaggedError<EmptyFile>()("EmptyFile", {}) {}

/** The file is larger than an import takes (`MAX_FILE_BYTES`). */
export class FileTooLarge extends Schema.TaggedError<FileTooLarge>()("FileTooLarge", {
  bytes: Schema.Number,
  limit: Schema.Number,
}) {}

/** Nothing in the file says which format it is in, and none was named. */
export class UnknownFormat extends Schema.TaggedError<UnknownFormat>()("UnknownFormat", {}) {}

// No account of the user's has this id: the accounts' own error, one class for both.
export { AccountNotFound } from "../errors";

/** No import of the user's has this id. */
export class ImportNotFound extends Schema.TaggedError<ImportNotFound>()("ImportNotFound", {
  importId: Schema.String,
}) {}

/**
 * The import cannot do what was asked in its state: undo one that is still running, answer one
 * that waits for nothing, run again one that is done.
 */
export class ImportBusy extends Schema.TaggedError<ImportBusy>()("ImportBusy", {
  importId: Schema.String,
  status: Schema.String,
}) {}

/**
 * An answer names a security the waiting import did not ask the ISIN of (#453): `name` as given,
 * and the names it asks, as its file writes them.
 */
export class SecurityNameNotAsked extends Schema.TaggedError<SecurityNameNotAsked>()(
  "SecurityNameNotAsked",
  { name: Schema.String, asked: Schema.Array(Schema.String) },
) {}

/** The user gave no ISIN for this security's name (#472): `name` as given. */
export class SecurityNameNotAnswered extends Schema.TaggedError<SecurityNameNotAnswered>()(
  "SecurityNameNotAnswered",
  { name: Schema.String },
) {}

/** The job queue did not take the import: the database did not answer. Try again later. */
export class ImportUnavailable extends Schema.TaggedError<ImportUnavailable>()(
  "ImportUnavailable",
  {},
) {}

/**
 * No profile of the user's has this id, or the library has none under this key (`profile`); or, to
 * take a library profile's newer version or keep his own, his profile is no copy of one.
 */
export class ProfileNotFound extends Schema.TaggedError<ProfileNotFound>()("ProfileNotFound", {
  profile: Schema.String,
}) {}

/**
 * The user's profile (`profile`, its id) is stored with a definition Gousset can no longer read
 * (an older shape, a row changed by hand): it reads no file until it is saved again.
 */
export class ProfileUnreadable extends Schema.TaggedError<ProfileUnreadable>()(
  "ProfileUnreadable",
  { profile: Schema.String },
) {}

/** A profile is saved, renamed or imported without a name. */
export class ProfileNameMissing extends Schema.TaggedError<ProfileNameMissing>()(
  "ProfileNameMissing",
  {},
) {}

/**
 * A profile's name, institution or header, or a profile's file (`field`), is longer than `limit`
 * characters (`MAX_PROFILE_NAME`, `MAX_PROFILE_HEADER`, `MAX_PROFILE_FILE`).
 */
export class ProfileTooLong extends Schema.TaggedError<ProfileTooLong>()("ProfileTooLong", {
  field: Schema.Literals(["name", "institution", "header", "file"]),
  limit: Schema.Number,
}) {}

/** The user keeps `limit` profiles already (`MAX_PROFILES`): one is deleted before another is kept. */
export class TooManyProfiles extends Schema.TaggedError<TooManyProfiles>()("TooManyProfiles", {
  limit: Schema.Number,
}) {}

/**
 * A profile's file cannot be imported: it is no JSON, or no profile Gousset reads. `problem` says
 * what is wrong, in English, quoting the file: for the user, never for a log.
 */
export class InvalidProfileFile extends Schema.TaggedError<InvalidProfileFile>()(
  "InvalidProfileFile",
  { problem: Schema.String },
) {}

/**
 * No file upload of the user's has this id, or this secret, for this MCP grant: it was imported
 * already (a file upload is used once), it expired and was deleted, its grant was revoked, or it
 * never existed. Which one is never said: the address is a secret.
 */
export class FileUploadNotFound extends Schema.TaggedError<FileUploadNotFound>()(
  "FileUploadNotFound",
  {},
) {}

/** The file upload expired (at `expiresAt`, ISO 8601) before it was imported. */
export class FileUploadExpired extends Schema.TaggedError<FileUploadExpired>()(
  "FileUploadExpired",
  { expiresAt: Schema.String },
) {}

/** The file upload has not received all its parts yet: it cannot be imported. */
export class FileUploadIncomplete extends Schema.TaggedError<FileUploadIncomplete>()(
  "FileUploadIncomplete",
  {
    partsReceived: Schema.Number,
    parts: Schema.Number,
    bytesReceived: Schema.Number,
    size: Schema.Number,
  },
) {}

/**
 * A part sent to a file upload's address is refused (`partRefusal`), with the part expected next
 * and the bytes still expected.
 */
export class FileUploadPartRefused extends Schema.TaggedError<FileUploadPartRefused>()(
  "FileUploadPartRefused",
  {
    reason: Schema.Literals(["part_needed", "out_of_order", "complete", "empty", "size"]),
    expectedPart: Schema.Number,
    parts: Schema.Number,
    bytesLeft: Schema.Number,
  },
) {}

/** A file upload is declared in more parts than it may be (`limit`). */
export class TooManyParts extends Schema.TaggedError<TooManyParts>()("TooManyParts", {
  limit: Schema.Number,
}) {}

/** The user has `limit` file uploads waiting already (`MAX_PENDING_UPLOADS`). */
export class TooManyFileUploads extends Schema.TaggedError<TooManyFileUploads>()(
  "TooManyFileUploads",
  { limit: Schema.Number },
) {}

/**
 * An import's job failed: `code` says why (a reader's error, `CURRENCY_MISMATCH`, `QUERY_FAILED`),
 * and `retry` whether another attempt may do better.
 */
export class ImportFailed extends Schema.TaggedError<ImportFailed>()("ImportFailed", {
  code: Schema.String,
  retry: Schema.Boolean,
}) {}
