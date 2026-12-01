import { queryOptions } from "@tanstack/react-query";

import { getLoanSchedule } from "@/functions/loans";

import { accountKeys } from "./account-keys";

/**
 * A loan's schedule on its page (#286), under its account's keys: a write to the account, or what
 * an import touched, reads it again with the rest of the page (`invalidateAccounts`).
 */
export const loanQueries = {
  schedule: (accountId: string) =>
    queryOptions({
      queryKey: [...accountKeys.of(accountId), "schedule"] as const,
      queryFn: () => getLoanSchedule({ data: { accountId } }),
    }),
};
