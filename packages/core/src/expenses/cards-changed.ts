import type { UserTransaction } from "@gousset/db/user-data";

import { classifyByMerchants } from "../merchants/default-classification";
import { topUpsToBalanceCategories } from "./top-up-categories";
import type { FormerCard } from "./top-up-categories";
import { matchTopUpsIn } from "./top-ups";

// What a benefit card's issuer, days, cap or category shape is stored, not read (#28, #215): its
// top-ups sent to its category (`entry.category_id`) and the expenses matched of them. Whatever
// changes a card's settings or its issuer's name, an edit of the account or of its institution
// (#209), does this work again in its own transaction.

/**
 * Does again, in `owner`'s transaction, what benefit cards' settings and issuers shape: the
 * merchants' defaults first, then the top-ups sent to a card's category or back from it, each card
 * of `formers` as it was before the change (its issuer renamed or its category cleared sends its
 * top-ups back too), then the top-ups matched. The caller has taken the user's turn among the
 * changes of the categories (`../category-turn`) before any row lock.
 */
export async function afterCardsChanged(
  transaction: UserTransaction,
  owner: string,
  formers: ReadonlyArray<FormerCard>,
): Promise<void> {
  await classifyByMerchants(transaction, { every: true });

  for (const former of formers) {
    await topUpsToBalanceCategories(transaction, { every: true }, former);
  }

  await matchTopUpsIn(transaction, owner);
}
