import {
  LookColor,
  createInstitution as createCoreInstitution,
  deleteInstitution as deleteCoreInstitution,
  editInstitution as editCoreInstitution,
  listInstitutions,
  mergeInstitutions,
} from "@gousset/core";
import { createServerFn } from "@tanstack/react-start";
import { Effect, Schema } from "effect";

import { runCore } from "@/services";

import { signedIn, slowedInDevelopment } from "./month";

/**
 * Why a write of the banks (#209) was refused, as a code for the interface to translate. A failure
 * of the server itself is thrown, not answered with a code.
 */
export type InstitutionRefusalCode =
  | "INSTITUTION_NOT_FOUND"
  | "NAME_BLANK"
  | "NAME_TOO_LONG"
  | "NAME_TAKEN"
  | "MERGE_INTO_ITSELF"
  | "HAS_ACCOUNTS";

/** A refusal, with the bank's name it is about when there is one (the one that has the name). */
const refused = (code: InstitutionRefusalCode, name?: string) =>
  Effect.succeed({ ok: false as const, code, name });

const NAME_CODES = { blank: "NAME_BLANK", too_long: "NAME_TOO_LONG" } as const;

/**
 * Room for anything a person types, and no more: the server never reads a page of text. A name
 * longer than a bank's may be is the core's to refuse, with a reason the sheet shows.
 */
const Typed = Schema.String.check(Schema.isMaxLength(1000));

/** A bank's id as the page gives it; one that names none is not found. */
const InstitutionId = Schema.String.check(Schema.isMaxLength(100));

/** The refusals of a bank's name, as codes. */
const nameRefusals = {
  InstitutionNameRefused: (refusal: { readonly reason: "blank" | "too_long" }) =>
    refused(NAME_CODES[refusal.reason]),
  InstitutionNameTaken: (refusal: { readonly name: string }) => refused("NAME_TAKEN", refusal.name),
};

/**
 * The user's banks by name, each with its look and how many accounts are at it, open and closed:
 * what the account's form offers and Settings, Banks lists.
 */
export const getInstitutions = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .handler(({ context }) => runCore(listInstitutions(context.owner)));

/**
 * Makes a bank in Settings, Banks, with its colour (null for the automatic one); its logo is the
 * logo route's (`/api/institutions/$institutionId/logo`). Refused with a code: a name blank, too
 * long, or another bank's exactly (with that name).
 */
export const createInstitution = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(
    Schema.toStandardSchemaV1(Schema.Struct({ name: Typed, color: Schema.NullOr(LookColor) })),
  )
  .handler(({ data, context }) =>
    runCore(
      createCoreInstitution(context.owner, { name: data.name, color: data.color }).pipe(
        Effect.map((institution) => ({ ok: true as const, institution })),
        Effect.catchTags(nameRefusals),
      ),
    ),
  );

/**
 * Renames a bank or changes its colour: a field left out stays as it is, a colour null is the
 * automatic one. Refused as `createInstitution` is, and for a bank the user does not have.
 */
export const editInstitution = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(
    Schema.toStandardSchemaV1(
      Schema.Struct({
        institutionId: InstitutionId,
        name: Schema.optional(Typed),
        color: Schema.optional(Schema.NullOr(LookColor)),
      }),
    ),
  )
  .handler(({ data, context }) =>
    runCore(
      editCoreInstitution(context.owner, data.institutionId, {
        name: data.name,
        color: data.color,
      }).pipe(
        Effect.map((institution) => ({ ok: true as const, institution })),
        Effect.catchTags({
          ...nameRefusals,
          InstitutionNotFound: () => refused("INSTITUTION_NOT_FOUND"),
        }),
      ),
    ),
  );

/**
 * Merges a bank into another, `intoId`: its accounts move to the one kept, which keeps its colour
 * and logo, then it is deleted. Refused with a code: a bank the user does not have (either), or the
 * bank itself.
 */
export const mergeInstitution = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(
    Schema.toStandardSchemaV1(
      Schema.Struct({ institutionId: InstitutionId, intoId: InstitutionId }),
    ),
  )
  .handler(({ data, context }) =>
    runCore(
      mergeInstitutions(context.owner, data.institutionId, data.intoId).pipe(
        Effect.map((merged) => ({ ok: true as const, merged })),
        Effect.catchTags({
          InstitutionNotFound: () => refused("INSTITUTION_NOT_FOUND"),
          InstitutionMergeRefused: () => refused("MERGE_INTO_ITSELF"),
        }),
      ),
    ),
  );

/**
 * Deletes a bank no account is at, open or closed, with its logo. Refused with a code: a bank the
 * user does not have, or one that holds accounts (`HAS_ACCOUNTS`, with its name).
 */
export const deleteInstitution = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ institutionId: InstitutionId })))
  .handler(({ data, context }) =>
    runCore(
      deleteCoreInstitution(context.owner, data.institutionId).pipe(
        Effect.map((deleted) => ({ ok: true as const, deleted })),
        Effect.catchTags({
          InstitutionNotFound: () => refused("INSTITUTION_NOT_FOUND"),
          InstitutionHasAccounts: (refusal) => refused("HAS_ACCOUNTS", refusal.name),
        }),
      ),
    ),
  );
