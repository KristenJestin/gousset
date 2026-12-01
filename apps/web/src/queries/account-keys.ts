import type { AccountView } from "@gousset/core";

/**
 * The accounts domain's query keys, from one factory (docs/architecture.md, "Data loading and
 * skeletons"). Every key starts with `accountKeys.all`, so that one call reaches the list and every
 * account's page; `accountKeys.of(id)` reaches all of one account's. The user's banks (#209) are
 * under it too: an account written may make one or move one's count, and a bank written changes
 * how the accounts show it, so either write reads both again. Kept apart from the queries,
 * which call the server, so that what only needs the keys can be tested alone.
 */
export const accountKeys = {
  all: ["accounts"] as const,
  list: () => [...accountKeys.all, "list"] as const,
  /** The user's banks, by name, with their looks and their counts of accounts. */
  banks: () => [...accountKeys.all, "banks"] as const,
  of: (accountId: string) => [...accountKeys.all, accountId] as const,
  detail: (accountId: string, view: AccountView = {}) =>
    [...accountKeys.of(accountId), "detail", view] as const,
};
