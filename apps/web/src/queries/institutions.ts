import { queryOptions } from "@tanstack/react-query";

import { getInstitutions } from "@/functions/institutions";

import { accountKeys } from "./account-keys";

/**
 * The user's banks (#209), for the account's form and Settings, Banks alike. Under the accounts'
 * keys: `invalidateAccounts` reads them again after a write of either.
 */
export const institutionQueries = {
  list: () =>
    queryOptions({
      queryKey: accountKeys.banks(),
      queryFn: () => getInstitutions(),
    }),
};
