import { Schema } from "effect";

/** No institution of the user's has this id. */
export class InstitutionNotFound extends Schema.TaggedError<InstitutionNotFound>()(
  "InstitutionNotFound",
  { institutionId: Schema.String },
) {}

/** An institution's name cannot be empty, nor longer than `MAX_INSTITUTION_NAME` once trimmed. */
export class InstitutionNameRefused extends Schema.TaggedError<InstitutionNameRefused>()(
  "InstitutionNameRefused",
  { reason: Schema.Literals(["blank", "too_long"]) },
) {}

/**
 * Another institution of the user's has this name already, exactly: merge them instead. Names that
 * differ only by case are two institutions, as the database keeps them.
 */
export class InstitutionNameTaken extends Schema.TaggedError<InstitutionNameTaken>()(
  "InstitutionNameTaken",
  { name: Schema.String },
) {}

/**
 * A logo refused, as a merchant's is (#204): no byte (`empty`), more than 256 KiB (`too_large`), or
 * neither PNG, JPEG nor WebP by its bytes (`type`).
 */
export class InstitutionLogoRefused extends Schema.TaggedError<InstitutionLogoRefused>()(
  "InstitutionLogoRefused",
  { reason: Schema.Literals(["empty", "too_large", "type"]) },
) {}

/** The institution has no logo. */
export class InstitutionLogoNotFound extends Schema.TaggedError<InstitutionLogoNotFound>()(
  "InstitutionLogoNotFound",
  { institutionId: Schema.String },
) {}

/** An institution is merged into another one, never into itself. */
export class InstitutionMergeRefused extends Schema.TaggedError<InstitutionMergeRefused>()(
  "InstitutionMergeRefused",
  { institutionId: Schema.String },
) {}

/**
 * An institution is not deleted while an account is at it, open or closed (`accounts`, how many):
 * the user moves them to another bank, or merges it into one, first.
 */
export class InstitutionHasAccounts extends Schema.TaggedError<InstitutionHasAccounts>()(
  "InstitutionHasAccounts",
  { institutionId: Schema.String, name: Schema.String, accounts: Schema.Number },
) {}
