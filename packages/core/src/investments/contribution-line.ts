import { investmentOperation } from "@gousset/db/schema/investments";
import { statementLine } from "@gousset/db/schema/ledger";
import { transfer } from "@gousset/db/schema/transfers";
import { sql } from "drizzle-orm";

// Which lines of an investment account are money from the user's pocket or back to it
// (docs/data-model.md, v0.6, "Gain and return"): one predicate, which the net contributions and the
// room under an envelope's cap both read, whatever the account's mode (#397, #404), so that the two
// count the same lines and cannot disagree.

/** The line is a side of a transfer. */
export const transferSide = sql<boolean>`exists (select 1 from ${transfer} where ${transfer.outLineId} = ${statementLine.id} or ${transfer.inLineId} = ${statementLine.id})`;

/**
 * The line is money in that nothing else explains (#404): no operation's cash, no side of a
 * transfer, no noted value's movement. Only the user puts money into an investment account
 * otherwise (a PEA statement's deposit, paired to nothing); a charge paired to nothing stays one.
 */
const unpairedMoneyIn = sql<boolean>`(${statementLine.amountMinor} > 0 and ${statementLine.source} <> 'balance' and not exists (select 1 from ${investmentOperation} where ${investmentOperation.lineId} = ${statementLine.id}) and not ${transferSide})`;

/** The line is a deposit's or a withdrawal's cash, a side of a transfer, or unpaired money in. */
export const contributionLine = sql<boolean>`(exists (select 1 from ${investmentOperation} where ${investmentOperation.lineId} = ${statementLine.id} and ${investmentOperation.kind} in ('deposit', 'withdrawal')) or ${transferSide} or ${unpairedMoneyIn})`;

/** The line is a deposit's cash that the employer paid (#530): put in, none of the user's own. */
export const employerDeposit = sql<boolean>`exists (select 1 from ${investmentOperation} where ${investmentOperation.lineId} = ${statementLine.id} and ${investmentOperation.paidByEmployer})`;

/**
 * The line is money from the user's pocket or back to it: a contribution the employer did not pay,
 * which the net contributions count; the room under a cap counts every contribution.
 */
export const ownContributionLine = sql<boolean>`(${contributionLine} and not ${employerDeposit})`;
