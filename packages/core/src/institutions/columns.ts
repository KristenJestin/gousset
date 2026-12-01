import { institution, institutionLogo } from "@gousset/db/schema/ledger";
import { sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

// An account's bank is its institution's name (#209), read wherever the account is named, and the
// institution's look (#204's, `../look`) wherever its avatar is drawn. `account.institution`, the
// text it replaces, is read by nothing: the next version drops it.

/**
 * The name of the institution whose id is the column `id` (an account's `institution_id`); null
 * for none, as the text it replaces was.
 */
export const institutionNameOf = (id: PgColumn) =>
  sql<
    string | null
  >`(select ${institution.name} from ${institution} where ${institution.id} = ${id})`;

/** The SHA-256 of the logo of the institution whose id is the column `id`; null for none. */
export const institutionLogoShaOf = (id: PgColumn) =>
  sql<
    string | null
  >`(select ${institutionLogo.sha256} from ${institutionLogo} where ${institutionLogo.institutionId} = ${id})`;
