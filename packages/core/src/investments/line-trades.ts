import { investmentOperation, security } from "@gousset/db/schema/investments";
import { account, institution, statementLine } from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, eq, inArray } from "drizzle-orm";
import { Result } from "effect";

import { isId } from "../imports/rows";
import { institutionLogoShaOf } from "../institutions/columns";
import { lookOf } from "../look";
import type { NamedInstitution } from "../merchants/bank-lines";
import { INSIDE_KINDS } from "./cash";
import { formatDecimal, parseDecimal } from "./decimal";

// What the lists of lines say of a trade's cash line (#455): the line of a purchase, a sale, a
// dividend or a fee, which is none of the month's (`./cash`), reads as that operation, at its
// account's bank, the broker. A deposit's and a withdrawal's lines are ordinary lines.

/** The operation a line is the cash of, when it moves money inside the account. */
export type LineTrade = {
  readonly kind: "purchase" | "sale" | "dividend" | "fee";
  /** A purchase's and a sale's, exact ("20", "0.0347"); null for a dividend and a fee. */
  readonly quantity: string | null;
  /** Null only for a fee that names none (a custody fee). */
  readonly security: { readonly id: string; readonly name: string } | null;
  /** The account's bank, with its look (#209); null when the account has none. */
  readonly broker: NamedInstitution | null;
};

/** The trade each line among `lineIds` is the cash of, by line: one read for them all. */
export async function tradesOfLines(
  transaction: UserTransaction,
  lineIds: ReadonlyArray<string>,
): Promise<ReadonlyMap<string, LineTrade>> {
  const ids = lineIds.filter(isId);

  if (ids.length === 0) {
    return new Map();
  }

  const rows = await transaction
    .select({
      lineId: investmentOperation.lineId,
      kind: investmentOperation.kind,
      quantity: investmentOperation.quantity,
      securityId: security.id,
      securityName: security.name,
      brokerId: institution.id,
      brokerName: institution.name,
      color: institution.color,
      logoSha: institutionLogoShaOf(institution.id),
    })
    .from(investmentOperation)
    .innerJoin(statementLine, eq(statementLine.id, investmentOperation.lineId))
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .leftJoin(security, eq(security.id, investmentOperation.securityId))
    .leftJoin(institution, eq(institution.id, account.institutionId))
    .where(
      and(
        inArray(investmentOperation.lineId, ids),
        inArray(investmentOperation.kind, [...INSIDE_KINDS]),
      ),
    );

  return new Map(
    rows.flatMap((row) => {
      // The query keeps the kinds that move inside; this tells the compiler so.
      if (row.kind === "deposit" || row.kind === "withdrawal") {
        return [];
      }

      const trade: LineTrade = {
        kind: row.kind,
        // As Postgres wrote it, always one Gousset wrote, without its trailing zeros.
        quantity:
          row.quantity === null
            ? null
            : formatDecimal(Result.getOrThrow(parseDecimal(row.quantity))),
        security:
          row.securityId === null || row.securityName === null
            ? null
            : { id: row.securityId, name: row.securityName },
        broker:
          row.brokerId === null || row.brokerName === null
            ? null
            : { id: row.brokerId, name: row.brokerName, look: lookOf(row.color, row.logoSha) },
      };

      return [[row.lineId, trade] as const];
    }),
  );
}
