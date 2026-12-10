import { entryPart } from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import { inArray, isNotNull } from "drizzle-orm";

/**
 * The merchants among `ids` (left out, any) that paid back a refund linked into another line's
 * expense (#560), kept on its part: a line of theirs names them, as an entry's merchant does, so
 * that no recognition forgets, merges or reads them away.
 */
export async function refundMerchantsIn(
  transaction: UserTransaction,
  ids?: ReadonlyArray<string>,
): Promise<ReadonlyArray<string>> {
  const rows = await transaction
    .selectDistinct({ id: entryPart.merchantId })
    .from(entryPart)
    .where(
      ids === undefined ? isNotNull(entryPart.merchantId) : inArray(entryPart.merchantId, [...ids]),
    );

  return rows.flatMap((row) => (row.id === null ? [] : [row.id]));
}
