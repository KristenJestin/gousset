import { investmentOperation } from "@gousset/db/schema/investments";
import { statementLine } from "@gousset/db/schema/ledger";
import { transfer } from "@gousset/db/schema/transfers";
import { sql } from "drizzle-orm";

// Which lines of an investment account are money from the user's pocket or back to it
// (docs/data-model.md, v0.6, "Gain and return"): one predicate, which the net contributions and the
// room under an envelope's cap of an account kept by its balance both read (#397), so that the two
// count the same lines and cannot disagree.

/** The line is a side of a transfer. */
export const transferSide = sql<boolean>`exists (select 1 from ${transfer} where ${transfer.outLineId} = ${statementLine.id} or ${transfer.inLineId} = ${statementLine.id})`;

/** The line is a deposit's or a withdrawal's cash, or a side of a transfer. */
export const contributionLine = sql<boolean>`(exists (select 1 from ${investmentOperation} where ${investmentOperation.lineId} = ${statementLine.id} and ${investmentOperation.kind} in ('deposit', 'withdrawal')) or ${transferSide})`;
