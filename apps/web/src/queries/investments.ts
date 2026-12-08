import { queryOptions } from "@tanstack/react-query";

import { getInvestmentOperations, getInvestments } from "@/functions/investments";
import { getSecurityNames } from "@/functions/security-names";

import { investmentKeys } from "./investment-keys";

/** The queries of the investments page and settings, for their loaders and blocks alike. */
export const investmentQueries = {
  /**
   * The investment accounts, each with its cash, its open positions at cost and at their latest
   * price, and its total value; and today.
   */
  list: () =>
    queryOptions({
      queryKey: investmentKeys.list(),
      queryFn: () => getInvestments(),
    }),
  /**
   * A page of one account's operations, newest first, with their count by month; `after` the
   * operation the page before ended on. An account the user does not have comes back as
   * `{ ok: false, code }`.
   */
  operations: (accountId: string, after: string | null = null) =>
    queryOptions({
      queryKey: investmentKeys.operations(accountId, after),
      queryFn: () => getInvestmentOperations({ data: { accountId, after } }),
    }),
  /** The ISINs the user gave for securities' names, by name (#472). */
  securityNames: () =>
    queryOptions({
      queryKey: investmentKeys.securityNames(),
      queryFn: () => getSecurityNames(),
    }),
};
