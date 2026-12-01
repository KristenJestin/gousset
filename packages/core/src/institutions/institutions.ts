import { createHash } from "node:crypto";

import { account, institution, institutionLogo } from "@gousset/db/schema/ledger";
import { UserData } from "@gousset/db/user-data";
import type { QueryFailed, UserTransaction } from "@gousset/db/user-data";
import { and, asc, count, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { Context, Effect, Layer, Result, Schema } from "effect";

import type { AccountInstitution } from "../account-store";
import { takeCategoryTurn } from "../category-turn";
import { afterCardsChanged } from "../expenses/cards-changed";
import type { FormerCard } from "../expenses/top-up-categories";
import { isId } from "../imports/rows";
import { LogoMediaType, checkLogo, logoVersion, lookOf } from "../look";
import type { Look, LookColor } from "../look";
import { institutionLogoShaOf } from "./columns";
import {
  InstitutionHasAccounts,
  InstitutionLogoNotFound,
  InstitutionLogoRefused,
  InstitutionMergeRefused,
  InstitutionNameTaken,
  InstitutionNotFound,
} from "./errors";
import type { InstitutionNameRefused } from "./errors";
import { institutionName, mergedLook } from "./names";

// The institutions (#209; docs/data-model.md, "Accounts"): the banks, brokers and issuers the
// user's accounts are at, each user's own, with a look as a merchant's (#204). An account names its
// bank by name (`../account-store`), which links it to the institution of that exact name, made
// when the user has none (`institutionIdIn`); names that only look alike stay apart until the user
// merges them. The accounts page and `accounts` read an account's institution with it.

/** How many of the user's accounts are at an institution, open and closed. */
export type InstitutionAccounts = { readonly open: number; readonly closed: number };

/** An institution as a list gives it. */
export type InstitutionSummary = {
  readonly id: string;
  readonly name: string;
  /** How it is shown: its logo, or its initials on a colour, as a merchant (#204). */
  readonly look: Look;
  readonly accounts: InstitutionAccounts;
};

/** An institution the user makes by hand, in the settings. */
export type InstitutionInput = {
  readonly name: string;
  /** A colour of the palette; null for the automatic one. */
  readonly color: LookColor | null;
};

/** What an edit of an institution changes; a field left out stays as it is. */
export type InstitutionEdit = {
  readonly name?: string;
  /** Null gives back the automatic one. */
  readonly color?: LookColor | null;
};

/** An institution's logo, as served (`/api/institutions/<id>/logo?v=<version>`). */
export type InstitutionLogo = {
  readonly mediaType: LogoMediaType;
  readonly content: Uint8Array<ArrayBuffer>;
  /** What `Look.logo` says of it. */
  readonly version: string;
};

/** A merge done: the institution kept, with the accounts it took over. */
export type InstitutionsMerged = {
  readonly into: InstitutionSummary;
  /** The name of the institution merged into it, which is gone. */
  readonly merged: string;
  /** How many accounts moved to the one kept. */
  readonly accountsMoved: number;
};

/** An institution deleted: it had no account. */
export type InstitutionDeleted = { readonly name: string };

type Failure = QueryFailed;

/** The institutions of the user `owner` of each call. */
export class Institutions extends Context.Service<
  Institutions,
  {
    /** Every institution, by name, with its look and how many accounts are at it. */
    readonly list: (owner: string) => Effect.Effect<ReadonlyArray<InstitutionSummary>, Failure>;
    /** Makes one, with its colour; refused for a name blank, too long, or another's exactly. */
    readonly create: (
      owner: string,
      input: InstitutionInput,
    ) => Effect.Effect<InstitutionSummary, InstitutionNameRefused | InstitutionNameTaken | Failure>;
    /** Renames it, or changes its colour; refused as `create` is. */
    readonly edit: (
      owner: string,
      institutionId: string,
      edit: InstitutionEdit,
    ) => Effect.Effect<
      InstitutionSummary,
      InstitutionNotFound | InstitutionNameRefused | InstitutionNameTaken | Failure
    >;
    /** Sets its logo, replacing the one it had; refused for no byte, too many, or a type. */
    readonly setLogo: (
      owner: string,
      institutionId: string,
      content: Uint8Array,
    ) => Effect.Effect<Look, InstitutionNotFound | InstitutionLogoRefused | Failure>;
    /** Removes its logo, when it has one: its avatar is shown again. */
    readonly removeLogo: (
      owner: string,
      institutionId: string,
    ) => Effect.Effect<Look, InstitutionNotFound | Failure>;
    /** Its logo, to serve. */
    readonly logo: (
      owner: string,
      institutionId: string,
    ) => Effect.Effect<InstitutionLogo, InstitutionNotFound | InstitutionLogoNotFound | Failure>;
    /**
     * Merges `institutionId` into `intoId`: its accounts move to the one kept, which keeps its
     * colour and logo and takes the merged one's when it has none; then the merged one is deleted.
     */
    readonly merge: (
      owner: string,
      institutionId: string,
      intoId: string,
    ) => Effect.Effect<InstitutionsMerged, InstitutionNotFound | InstitutionMergeRefused | Failure>;
    /** Deletes one no account is at, open or closed, with its logo; refused otherwise. */
    readonly delete: (
      owner: string,
      institutionId: string,
    ) => Effect.Effect<InstitutionDeleted, InstitutionNotFound | InstitutionHasAccounts | Failure>;
  }
>()("@gousset/core/Institutions") {}

/** An institution's row, its look as stored. */
type InstitutionRow = {
  readonly id: string;
  readonly name: string;
  readonly color: string | null;
  readonly logoSha: string | null;
};

const rowColumns = {
  id: institution.id,
  name: institution.name,
  color: institution.color,
  logoSha: institutionLogoShaOf(institution.id),
};

const NO_ACCOUNT: InstitutionAccounts = { open: 0, closed: 0 };

const summaryOf = (row: InstitutionRow, accounts: InstitutionAccounts): InstitutionSummary => ({
  id: row.id,
  name: row.name,
  look: lookOf(row.color, row.logoSha),
  accounts,
});

/** How many accounts are at each institution that has some, open and closed. */
async function accountCounts(
  transaction: UserTransaction,
): Promise<ReadonlyMap<string, InstitutionAccounts>> {
  const rows = await transaction
    .select({
      institutionId: account.institutionId,
      open: sql<number>`(count(*) filter (where ${account.closedOn} is null))::int`,
      closed: sql<number>`(count(*) filter (where ${account.closedOn} is not null))::int`,
    })
    .from(account)
    .where(isNotNull(account.institutionId))
    .groupBy(account.institutionId);

  const counts = new Map<string, InstitutionAccounts>();

  for (const row of rows) {
    if (row.institutionId !== null) {
      counts.set(row.institutionId, { open: row.open, closed: row.closed });
    }
  }

  return counts;
}

async function rowById(
  transaction: UserTransaction,
  institutionId: string,
): Promise<InstitutionRow | undefined> {
  if (!isId(institutionId)) {
    return undefined;
  }

  const [row] = await transaction
    .select(rowColumns)
    .from(institution)
    .where(eq(institution.id, institutionId));

  return row;
}

/** The user's institution named `name` exactly, but `except`. */
async function rowByName(
  transaction: UserTransaction,
  name: string,
  except?: string,
): Promise<InstitutionRow | undefined> {
  const [row] = await transaction
    .select(rowColumns)
    .from(institution)
    .where(
      and(
        eq(institution.name, name),
        except === undefined ? undefined : ne(institution.id, except),
      ),
    )
    .limit(1);

  return row;
}

/**
 * The benefit cards at the institution `institutionId`, named `name`, as they are before a change
 * of their issuer: its rename, or its merge into another (#215). Their top-ups are sorted again
 * after it, as an edit of the account sorts them (`../expenses/cards-changed`).
 */
async function cardsAt(
  transaction: UserTransaction,
  institutionId: string,
  name: string,
): Promise<ReadonlyArray<FormerCard>> {
  const rows = await transaction
    .select({
      issuerAliases: account.issuerAliases,
      currency: account.currency,
      balanceCategoryId: account.balanceCategoryId,
    })
    .from(account)
    .where(and(eq(account.kind, "benefit"), eq(account.institutionId, institutionId)));

  return rows.map((row) => ({ ...row, institution: name }));
}

async function summaryById(
  transaction: UserTransaction,
  institutionId: string,
): Promise<InstitutionSummary | undefined> {
  const row = await rowById(transaction, institutionId);

  if (row === undefined) {
    return undefined;
  }

  const counts = await accountCounts(transaction);

  return summaryOf(row, counts.get(row.id) ?? NO_ACCOUNT);
}

/**
 * The user's institutions by id, each with its name and look, in `owner`'s transaction: what an
 * account's bank is read from (`../account-store-database`).
 */
export async function institutionsIn(
  transaction: UserTransaction,
): Promise<ReadonlyMap<string, AccountInstitution>> {
  const rows = await transaction.select(rowColumns).from(institution);

  const institutions = rows.map((row): AccountInstitution => ({
    id: row.id,
    name: row.name,
    look: lookOf(row.color, row.logoSha),
  }));

  return new Map(institutions.map((each) => [each.id, each]));
}

/**
 * The id of the user's institution named `name` exactly, made when they have none, in `owner`'s
 * transaction: how an account written with its bank's name is linked to it. Null for no bank. Safe
 * at once in two transactions: the second to make it finds the first's.
 */
export async function institutionIdIn(
  transaction: UserTransaction,
  owner: string,
  name: string | null,
): Promise<string | null> {
  if (name === null) {
    return null;
  }

  const found = await rowByName(transaction, name);

  if (found !== undefined) {
    return found.id;
  }

  const [made] = await transaction
    .insert(institution)
    .values({ userId: owner, name })
    .onConflictDoNothing({ target: [institution.userId, institution.name] })
    .returning({ id: institution.id });

  if (made !== undefined) {
    return made.id;
  }

  // Made meanwhile by another transaction, which committed it first.
  const other = await rowByName(transaction, name);

  if (other === undefined) {
    throw new Error("The institution was neither found nor made.");
  }

  return other.id;
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const isLogoMediaType = Schema.is(LogoMediaType);

/** `Institutions` on the database, through `UserData`. */
export const institutionsLayer = Layer.effect(
  Institutions,
  Effect.gen(function* () {
    const userData = yield* UserData;

    const inTransaction = <A>(owner: string, work: (transaction: UserTransaction) => Promise<A>) =>
      userData.transaction(owner, work);

    return {
      list: (owner) =>
        inTransaction(owner, async (transaction) => {
          const rows = await transaction
            .select(rowColumns)
            .from(institution)
            .orderBy(asc(institution.name), asc(institution.id));

          const counts = await accountCounts(transaction);

          return rows.map((row) => summaryOf(row, counts.get(row.id) ?? NO_ACCOUNT));
        }),

      create: (owner, input) =>
        Effect.gen(function* () {
          const name = yield* Effect.fromResult(institutionName(input.name));

          const made = yield* inTransaction(
            owner,
            async (
              transaction,
            ): Promise<Result.Result<InstitutionSummary, InstitutionNameTaken>> => {
              const [row] = await transaction
                .insert(institution)
                .values({ userId: owner, name, color: input.color })
                .onConflictDoNothing({ target: [institution.userId, institution.name] })
                .returning({ id: institution.id });

              if (row === undefined) {
                return Result.fail(new InstitutionNameTaken({ name }));
              }

              return Result.succeed(
                summaryOf({ id: row.id, name, color: input.color, logoSha: null }, NO_ACCOUNT),
              );
            },
          );

          return yield* Effect.fromResult(made);
        }),

      edit: (owner, institutionId, edit) =>
        Effect.gen(function* () {
          const name =
            edit.name === undefined
              ? undefined
              : yield* Effect.fromResult(institutionName(edit.name));

          const edited = yield* inTransaction(
            owner,
            async (
              transaction,
            ): Promise<
              Result.Result<InstitutionSummary, InstitutionNotFound | InstitutionNameTaken>
            > => {
              // A rename renames the issuer of its benefit cards, whose top-ups are sorted again
              // below: the user's turn first, before any row lock (`../category-turn`).
              if (name !== undefined) {
                await takeCategoryTurn(transaction, owner);
              }

              const found = await rowById(transaction, institutionId);

              if (found === undefined) {
                return Result.fail(new InstitutionNotFound({ institutionId }));
              }

              const other =
                name === undefined ? undefined : await rowByName(transaction, name, found.id);

              if (other !== undefined) {
                return Result.fail(new InstitutionNameTaken({ name: other.name }));
              }

              const renamed = name !== undefined && name !== found.name;
              const cards = renamed ? await cardsAt(transaction, found.id, found.name) : [];

              // Drizzle leaves out what is undefined: an edit of nothing updates no column.
              if (name !== undefined || edit.color !== undefined) {
                await transaction
                  .update(institution)
                  .set({ name, color: edit.color })
                  .where(eq(institution.id, found.id));
              }

              // Its cards' top-ups, as an edit of each card's account sorts them (#215).
              if (cards.length > 0) {
                await afterCardsChanged(transaction, owner, cards);
              }

              const written = await summaryById(transaction, found.id);

              return written === undefined
                ? Result.fail(new InstitutionNotFound({ institutionId }))
                : Result.succeed(written);
            },
          );

          return yield* Effect.fromResult(edited);
        }),

      setLogo: (owner, institutionId, content) =>
        Effect.gen(function* () {
          const mediaType = yield* Effect.fromResult(checkLogo(content)).pipe(
            Effect.mapError((reason) => new InstitutionLogoRefused({ reason })),
          );

          const hash = sha256(content);

          const set = yield* inTransaction(owner, async (transaction) => {
            const found = await rowById(transaction, institutionId);

            if (found === undefined) {
              return undefined;
            }

            const row = { mediaType, content: Buffer.from(content), sha256: hash };

            // A new logo replaces the one it had: one per institution.
            await transaction
              .insert(institutionLogo)
              .values({ ...row, institutionId: found.id, userId: owner })
              .onConflictDoUpdate({
                target: institutionLogo.institutionId,
                set: { ...row, createdAt: sql`now()` },
              });

            return lookOf(found.color, hash);
          });

          return set === undefined ? yield* new InstitutionNotFound({ institutionId }) : set;
        }),

      removeLogo: (owner, institutionId) =>
        inTransaction(owner, async (transaction) => {
          const found = await rowById(transaction, institutionId);

          if (found === undefined) {
            return undefined;
          }

          await transaction
            .delete(institutionLogo)
            .where(eq(institutionLogo.institutionId, found.id));

          return lookOf(found.color, null);
        }).pipe(
          Effect.flatMap((look) =>
            look === undefined
              ? Effect.fail(new InstitutionNotFound({ institutionId }))
              : Effect.succeed(look),
          ),
        ),

      logo: (owner, institutionId) =>
        inTransaction(
          owner,
          async (
            transaction,
          ): Promise<
            Result.Result<InstitutionLogo, InstitutionNotFound | InstitutionLogoNotFound>
          > => {
            const found = await rowById(transaction, institutionId);

            if (found === undefined) {
              return Result.fail(new InstitutionNotFound({ institutionId }));
            }

            const [row] = await transaction
              .select({
                mediaType: institutionLogo.mediaType,
                content: institutionLogo.content,
                sha256: institutionLogo.sha256,
              })
              .from(institutionLogo)
              .where(eq(institutionLogo.institutionId, found.id));

            // The database checks the type is one of the three; one it does not is no logo served.
            if (row === undefined || !isLogoMediaType(row.mediaType)) {
              return Result.fail(new InstitutionLogoNotFound({ institutionId }));
            }

            return Result.succeed({
              mediaType: row.mediaType,
              content: new Uint8Array(row.content),
              version: logoVersion(row.sha256),
            });
          },
        ).pipe(Effect.flatMap(Effect.fromResult)),

      merge: (owner, institutionId, intoId) =>
        inTransaction(
          owner,
          async (
            transaction,
          ): Promise<
            Result.Result<InstitutionsMerged, InstitutionNotFound | InstitutionMergeRefused>
          > => {
            const ids = [institutionId, intoId].filter(isId);

            // The merged one's benefit cards take the kept one's name as their issuer's, and their
            // top-ups are sorted again below: the user's turn first, before any row lock.
            await takeCategoryTurn(transaction, owner);

            // Both rows locked, in one order, before they are read: an account linked to the one
            // merged meanwhile waits, then finds it gone, rather than losing its bank unseen.
            if (ids.length > 0) {
              await transaction
                .select({ id: institution.id })
                .from(institution)
                .where(inArray(institution.id, ids))
                .orderBy(asc(institution.id))
                .for("update");
            }

            const from = await rowById(transaction, institutionId);
            const into = await rowById(transaction, intoId);

            if (from === undefined) {
              return Result.fail(new InstitutionNotFound({ institutionId }));
            }

            if (into === undefined) {
              return Result.fail(new InstitutionNotFound({ institutionId: intoId }));
            }

            if (from.id === into.id) {
              return Result.fail(new InstitutionMergeRefused({ institutionId }));
            }

            const cards = await cardsAt(transaction, from.id, from.name);

            const moved = await transaction
              .update(account)
              .set({ institutionId: into.id })
              .where(eq(account.institutionId, from.id))
              .returning({ id: account.id });

            // Its cards' top-ups, as an edit of each card's account to the kept bank sorts them.
            if (cards.length > 0) {
              await afterCardsChanged(transaction, owner, cards);
            }

            const look = mergedLook(into, from);

            if (look.color !== into.color) {
              await transaction
                .update(institution)
                .set({ color: look.color })
                .where(eq(institution.id, into.id));
            }

            // Copied before the merged one's deletion takes it away. A logo set on the kept one
            // meanwhile (an upload takes no lock of the institution) is kept: one per institution.
            if (look.takesLogo) {
              await transaction
                .insert(institutionLogo)
                .select(
                  transaction
                    .select({
                      institutionId: sql<string>`${into.id}::uuid`.as("institution_id"),
                      userId: institutionLogo.userId,
                      mediaType: institutionLogo.mediaType,
                      content: institutionLogo.content,
                      sha256: institutionLogo.sha256,
                      createdAt: institutionLogo.createdAt,
                    })
                    .from(institutionLogo)
                    .where(eq(institutionLogo.institutionId, from.id)),
                )
                .onConflictDoNothing({ target: institutionLogo.institutionId });
            }

            await transaction.delete(institution).where(eq(institution.id, from.id));

            const kept = await summaryById(transaction, into.id);

            return Result.succeed({
              into: kept ?? summaryOf(into, NO_ACCOUNT),
              merged: from.name,
              accountsMoved: moved.length,
            });
          },
        ).pipe(Effect.flatMap(Effect.fromResult)),

      delete: (owner, institutionId) =>
        inTransaction(
          owner,
          async (
            transaction,
          ): Promise<
            Result.Result<InstitutionDeleted, InstitutionNotFound | InstitutionHasAccounts>
          > => {
            if (!isId(institutionId)) {
              return Result.fail(new InstitutionNotFound({ institutionId }));
            }

            // Locked before its accounts are counted: one linked to it meanwhile waits, then finds
            // it gone, rather than losing its bank unseen.
            const [found] = await transaction
              .select({ id: institution.id, name: institution.name })
              .from(institution)
              .where(eq(institution.id, institutionId))
              .for("update");

            if (found === undefined) {
              return Result.fail(new InstitutionNotFound({ institutionId }));
            }

            const [held] = await transaction
              .select({ accounts: count() })
              .from(account)
              .where(eq(account.institutionId, found.id));

            const accounts = held?.accounts ?? 0;

            if (accounts > 0) {
              return Result.fail(
                new InstitutionHasAccounts({ institutionId: found.id, name: found.name, accounts }),
              );
            }

            // Its logo goes with it (`on delete cascade`).
            await transaction.delete(institution).where(eq(institution.id, found.id));

            return Result.succeed({ name: found.name });
          },
        ).pipe(Effect.flatMap(Effect.fromResult)),
    };
  }),
);

/** The user's institutions by name, with their looks and how many accounts each has. */
export const listInstitutions = (owner: string) =>
  Effect.gen(function* () {
    const institutions = yield* Institutions;

    return yield* institutions.list(owner);
  });

/**
 * Makes an institution in the settings. Fails with `InstitutionNameRefused` (blank, or over 100
 * characters once trimmed) or `InstitutionNameTaken` (another has the name exactly).
 */
export const createInstitution = (owner: string, input: InstitutionInput) =>
  Effect.gen(function* () {
    const institutions = yield* Institutions;

    return yield* institutions.create(owner, input);
  });

/**
 * Renames an institution, or changes its colour (null: the automatic one). Fails with
 * `InstitutionNotFound`, `InstitutionNameRefused` or `InstitutionNameTaken`.
 */
export const editInstitution = (owner: string, institutionId: string, edit: InstitutionEdit) =>
  Effect.gen(function* () {
    const institutions = yield* Institutions;

    return yield* institutions.edit(owner, institutionId, edit);
  });

/**
 * Sets an institution's logo, checked as a merchant's (`checkLogo`: PNG, JPEG or WebP by its bytes,
 * 256 KiB at most), replacing the one it had. Fails with `InstitutionNotFound` or
 * `InstitutionLogoRefused`.
 */
export const setInstitutionLogo = (owner: string, institutionId: string, content: Uint8Array) =>
  Effect.gen(function* () {
    const institutions = yield* Institutions;

    return yield* institutions.setLogo(owner, institutionId, content);
  });

/** Removes an institution's logo: its avatar is shown again. Fails with `InstitutionNotFound`. */
export const removeInstitutionLogo = (owner: string, institutionId: string) =>
  Effect.gen(function* () {
    const institutions = yield* Institutions;

    return yield* institutions.removeLogo(owner, institutionId);
  });

/**
 * An institution's logo, as its route serves it. Fails with `InstitutionNotFound` or
 * `InstitutionLogoNotFound`.
 */
export const institutionLogoOf = (owner: string, institutionId: string) =>
  Effect.gen(function* () {
    const institutions = yield* Institutions;

    return yield* institutions.logo(owner, institutionId);
  });

/**
 * Merges an institution into another: its accounts move to the one kept, which keeps its colour
 * and logo and takes the merged one's when it has none. Fails with `InstitutionNotFound` or
 * `InstitutionMergeRefused` (into itself).
 */
export const mergeInstitutions = (owner: string, institutionId: string, intoId: string) =>
  Effect.gen(function* () {
    const institutions = yield* Institutions;

    return yield* institutions.merge(owner, institutionId, intoId);
  });

/**
 * Deletes an institution no account is at. Fails with `InstitutionNotFound`, or
 * `InstitutionHasAccounts` with how many accounts are at it, open or closed.
 */
export const deleteInstitution = (owner: string, institutionId: string) =>
  Effect.gen(function* () {
    const institutions = yield* Institutions;

    return yield* institutions.delete(owner, institutionId);
  });
