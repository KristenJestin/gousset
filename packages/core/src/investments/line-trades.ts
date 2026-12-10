import { investmentOperation, security } from "@gousset/db/schema/investments";
import { account, institution, statementLine } from "@gousset/db/schema/ledger";
import { transfer } from "@gousset/db/schema/transfers";
import type { UserTransaction } from "@gousset/db/user-data";
import { eq, inArray, or } from "drizzle-orm";
import { Result } from "effect";

import { isId } from "../imports/rows";
import { institutionLogoShaOf, institutionNameOf } from "../institutions/columns";
import { lookOf } from "../look";
import type { NamedInstitution } from "../merchants/bank-lines";
import { formatDecimal, parseDecimal } from "./decimal";

// What the lists of lines say of an operation's cash line: it reads as that operation, at its
// account's bank, the broker. A purchase's, a sale's, a dividend's and a fee's line (#455) is none
// of the month's (`./cash`). A deposit's and a withdrawal's (#482) counts as any line does until
// paired as a transfer, whose other account it says.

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

/** The deposit or the withdrawal a line is the cash of (#482). */
export type LineCashMove = {
  readonly kind: "deposit" | "withdrawal";
  /** The account's bank, with its look (#209); null when the account has none. */
  readonly broker: NamedInstitution | null;
  /** The account of its transfer's other side; null while it is paired with none. */
  readonly other: {
    readonly id: string;
    readonly name: string;
    readonly institution: string | null;
  } | null;
};

/**
 * A paired transfer's side on any account that is not an investment's cash line (#557): the other
 * account, and which way the money went. `to` is the side money left by, `from` the side it came in
 * by, as a deposit's and a withdrawal's words say it (#482).
 */
export type LineTransferSide = {
  readonly direction: "to" | "from";
  readonly other: NonNullable<LineCashMove["other"]>;
};

/** The other side of each line among `lineIds` that is a transfer's side, by line. */
export async function transferSidesOf(
  transaction: UserTransaction,
  lineIds: ReadonlyArray<string>,
): Promise<ReadonlyMap<string, LineTransferSide>> {
  const ids = lineIds.filter(isId);

  if (ids.length === 0) {
    return new Map<string, LineTransferSide>();
  }

  const pairs = await transaction
    .select({ outLineId: transfer.outLineId, inLineId: transfer.inLineId })
    .from(transfer)
    .where(or(inArray(transfer.outLineId, ids), inArray(transfer.inLineId, ids)));

  if (pairs.length === 0) {
    return new Map<string, LineTransferSide>();
  }

  const asked = new Set(ids);

  // Each asked line with the id of its other side, and the way the money went from the line. Both
  // lines of a pair may be asked at once: each gets its own side.
  const sides = pairs.flatMap((pair) => [
    ...(asked.has(pair.outLineId)
      ? [{ lineId: pair.outLineId, otherId: pair.inLineId, direction: "to" as const }]
      : []),
    ...(asked.has(pair.inLineId)
      ? [{ lineId: pair.inLineId, otherId: pair.outLineId, direction: "from" as const }]
      : []),
  ]);

  const rows = await transaction
    .select({
      lineId: statementLine.id,
      id: account.id,
      name: account.name,
      institution: institutionNameOf(account.institutionId),
    })
    .from(statementLine)
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .where(
      inArray(
        statementLine.id,
        sides.map((side) => side.otherId),
      ),
    );

  const accounts = new Map(rows.map(({ lineId, ...found }) => [lineId, found]));

  return new Map(
    sides.flatMap(({ lineId, otherId, direction }) => {
      const other = accounts.get(otherId);

      return other === undefined ? [] : [[lineId, { direction, other }] as const];
    }),
  );
}

/**
 * The operation each line among `lineIds` is the cash of, by line: `trades` for those that move
 * money inside the account, `cashMoves` for the deposits and withdrawals. Read once for them all.
 */
export async function operationsOfLines(
  transaction: UserTransaction,
  lineIds: ReadonlyArray<string>,
): Promise<{
  readonly trades: ReadonlyMap<string, LineTrade>;
  readonly cashMoves: ReadonlyMap<string, LineCashMove>;
}> {
  const ids = lineIds.filter(isId);
  const trades = new Map<string, LineTrade>();
  const cashMoves = new Map<string, LineCashMove>();

  if (ids.length === 0) {
    return { trades, cashMoves };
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
    .where(inArray(investmentOperation.lineId, ids));

  const others = await transferSidesOf(
    transaction,
    rows.flatMap((row) =>
      row.kind === "deposit" || row.kind === "withdrawal" ? [row.lineId] : [],
    ),
  );

  for (const row of rows) {
    const broker =
      row.brokerId === null || row.brokerName === null
        ? null
        : { id: row.brokerId, name: row.brokerName, look: lookOf(row.color, row.logoSha) };

    if (row.kind === "deposit" || row.kind === "withdrawal") {
      cashMoves.set(row.lineId, {
        kind: row.kind,
        broker,
        other: others.get(row.lineId)?.other ?? null,
      });

      continue;
    }

    trades.set(row.lineId, {
      kind: row.kind,
      // As Postgres wrote it, always one Gousset wrote, without its trailing zeros.
      quantity:
        row.quantity === null ? null : formatDecimal(Result.getOrThrow(parseDecimal(row.quantity))),
      security:
        row.securityId === null || row.securityName === null
          ? null
          : { id: row.securityId, name: row.securityName },
      broker,
    });
  }

  return { trades, cashMoves };
}
