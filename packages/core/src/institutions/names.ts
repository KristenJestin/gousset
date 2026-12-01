import { Result } from "effect";

import { InstitutionNameRefused } from "./errors";

// The institutions' names and looks (#209; docs/data-model.md, "Accounts"), as the database's
// writes and the memory store both decide them. Pure: no database, no Effect service.

/** The longest name an institution may have, once trimmed. */
export const MAX_INSTITUTION_NAME = 100;

/** An institution's name as stored: trimmed, 1 to `MAX_INSTITUTION_NAME` characters. */
export function institutionName(name: string): Result.Result<string, InstitutionNameRefused> {
  const trimmed = name.trim();

  if (trimmed === "") {
    return Result.fail(new InstitutionNameRefused({ reason: "blank" }));
  }

  return trimmed.length > MAX_INSTITUTION_NAME
    ? Result.fail(new InstitutionNameRefused({ reason: "too_long" }))
    : Result.succeed(trimmed);
}

/** The bank an account names, trimmed: none for `null`, left out, or a blank text. */
export function bankNamed(name: string | null | undefined): string | null {
  const trimmed = name?.trim() ?? "";

  return trimmed === "" ? null : trimmed;
}

/**
 * The institution an account naming its bank `name` is at: the one of that very name, reused;
 * none, when it must be made. Names are compared exactly, as the database's unique key compares
 * them: "NorthBank" is not "Northbank", which the user merges by hand, never Gousset.
 */
export function institutionNamed<Institution extends { readonly name: string }>(
  name: string,
  institutions: ReadonlyArray<Institution>,
): Institution | undefined {
  return institutions.find((each) => each.name === name);
}

/** A look as stored: a colour's key, and the logo's SHA-256; null for none. */
export type StoredLook = { readonly color: string | null; readonly logoSha: string | null };

/** What the institution kept in a merge ends with: its colour, and whether it takes the logo. */
export type MergedLook = { readonly color: string | null; readonly takesLogo: boolean };

/**
 * What the institution kept takes from the one merged into it, as a merchant does (#204): it keeps
 * its colour and its logo, and takes the merged one's colour, or logo, when it has none.
 */
export function mergedLook(kept: StoredLook, merged: StoredLook): MergedLook {
  return {
    color: kept.color ?? merged.color,
    takesLogo: kept.logoSha === null && merged.logoSha !== null,
  };
}
