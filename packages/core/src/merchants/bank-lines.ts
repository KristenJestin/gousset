import { account, institution, loanInstalment } from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import { eq, inArray } from "drizzle-orm";

import { isId } from "../imports/rows";
import { institutionLogoShaOf } from "../institutions/columns";
import { lookOf } from "../look";
import type { Look } from "../look";
import { operationOf } from "./labels";
import type { Operation } from "./operations";

// A line that names no one (#194: a loan's instalment, a bank fee, interest) is the bank's own doing,
// so it is read as the bank's, never as a merchant's (#418): who it went to is the account's bank,
// shown with the look the user gave it (#209), and a line paying a loan's instalment (#286) says
// which loan. It is read, never stored, and it is no merchant: it counts in no merchant's figures.

/** The operations whose label names no one and which the account's own bank does. */
const BANK_OPERATIONS: ReadonlySet<Operation> = new Set(["loan", "fee", "interest"]);

/** Whether the label's operation prefix says the bank itself did it: an instalment, a fee, interest. */
export function namesTheBank(label: string): boolean {
  const operation = operationOf(label);

  return operation !== null && BANK_OPERATIONS.has(operation);
}

/** A bank as a line names it, with how it is shown (#209). */
export type NamedInstitution = {
  readonly id: string;
  readonly name: string;
  readonly look: Look;
};

/** Who a line that names no one went to (#418). */
export type LineBank = {
  /** The account's bank; for an instalment, the loan's. Null when the account has none. */
  readonly institution: NamedInstitution | null;
  /** The loan whose instalment the line pays (#286); null for a fee or interest. */
  readonly loan: string | null;
};

/** A line as `banksOfLines` reads it. */
type BankLine = {
  readonly id: string;
  readonly label: string;
  readonly accountId: string;
};

const institutionColumns = {
  id: institution.id,
  name: institution.name,
  color: institution.color,
  logoSha: institutionLogoShaOf(institution.id),
};

/**
 * The bank each line among `lines` went to, by line, for those that name no one: no merchant is
 * `named` for them, and their label says the bank's own doing (`namesTheBank`) or they pay a loan's
 * instalment, whatever their label says. Other lines are left out. A few queries whatever the number
 * of lines.
 */
export async function banksOfLines(
  transaction: UserTransaction,
  lines: ReadonlyArray<BankLine>,
  named: ReadonlySet<string>,
): Promise<ReadonlyMap<string, LineBank>> {
  const unnamed = lines.filter((line) => isId(line.id) && !named.has(line.id));

  if (unnamed.length === 0) {
    return new Map();
  }

  const instalments = await transaction
    .select({
      lineId: loanInstalment.lineId,
      loan: account.name,
      ...institutionColumns,
    })
    .from(loanInstalment)
    .innerJoin(account, eq(account.id, loanInstalment.accountId))
    .leftJoin(institution, eq(institution.id, account.institutionId))
    .where(
      inArray(
        loanInstalment.lineId,
        unnamed.map((line) => line.id),
      ),
    );

  const banks = new Map<string, LineBank>();

  for (const row of instalments) {
    if (row.lineId !== null) {
      banks.set(row.lineId, {
        institution:
          row.id === null || row.name === null
            ? null
            : { id: row.id, name: row.name, look: lookOf(row.color, row.logoSha) },
        loan: row.loan,
      });
    }
  }

  const ofTheBank = unnamed.filter((line) => !banks.has(line.id) && namesTheBank(line.label));

  if (ofTheBank.length === 0) {
    return banks;
  }

  const accounts = await transaction
    .select({ accountId: account.id, ...institutionColumns })
    .from(account)
    .innerJoin(institution, eq(institution.id, account.institutionId))
    .where(inArray(account.id, [...new Set(ofTheBank.map((line) => line.accountId))]));

  const bankOf = new Map(accounts.map((row) => [row.accountId, row]));

  for (const line of ofTheBank) {
    const row = bankOf.get(line.accountId);

    if (row !== undefined) {
      banks.set(line.id, {
        institution: { id: row.id, name: row.name, look: lookOf(row.color, row.logoSha) },
        loan: null,
      });
    }
  }

  return banks;
}
