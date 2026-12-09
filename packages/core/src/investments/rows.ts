import { investmentOperation, security } from "@gousset/db/schema/investments";
import { account, accountBalance, statementLine } from "@gousset/db/schema/ledger";
import { securityManualPrice, securityPrice, securitySymbol } from "@gousset/db/schema/prices";
import { transfer } from "@gousset/db/schema/transfers";
import type { UserTransaction } from "@gousset/db/user-data";
import { minorDigits } from "@gousset/currency";
import { and, asc, desc, eq, inArray, lte, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { Result } from "effect";

import type { Money } from "../month";
import type { FetchingState } from "../prices/settings";
import {
  contributionLine,
  employerDeposit,
  ownContributionLine,
  transferSide,
} from "./contribution-line";
import { formatDecimal, parseDecimal } from "./decimal";
import type { Decimal } from "./decimal";
import { positionReturns } from "./gain";
import type { DayAmount, PositionReturns } from "./gain";
import type { HeldHistory, HistoryFacts } from "./history";
import { averageCost, isOpen, positionOf } from "./positions";
import type { OperationKind, Position, PositionOperation } from "./positions";
import { positionValue } from "./value";
import type { DayPrice, PositionValue, SymbolState } from "./value";

// The rows of the investments (docs/data-model.md, v0.6) as their reads and writes meet them, in a
// transaction of the user's (`UserData`). Every value goes in as a parameter.

/** A security, as every read names it. */
export type SecurityRead = {
  readonly id: string;
  /** Null only for a holding without one (#253). */
  readonly isin: string | null;
  readonly name: string;
  /** The currency it is quoted in. */
  readonly currency: string;
};

/** An exact amount for one unit, in a currency's units, to 10 decimals: `112.4519` EUR. */
export type UnitAmount = { readonly value: string; readonly currency: string };

/** One security held on one account, at cost (docs/data-model.md, v0.6, positions). */
export type PositionRead = {
  readonly security: SecurityRead;
  /** Exact, as Postgres writes it; below zero for an incomplete position. */
  readonly quantity: string;
  /** What one unit held cost, in the account's currency; null when nothing is held. */
  readonly averageCost: UnitAmount | null;
  /** What the quantity held cost, fees included, in the account's currency. */
  readonly cost: Money;
  /** More was sold than held: some earlier operations are missing. */
  readonly incomplete: boolean;
  /** False once its quantity reached zero: it is closed, its operations stay. */
  readonly open: boolean;
  /** Its value at its latest price on the day read, in the security's currency, or why none. */
  readonly value: PositionValue;
  /** What the account's cash put into it, its gain and its annualised return (#252). */
  readonly returns: PositionReturns;
};

/** An operation as the investments page and the MCP door read it, with its line's day and cash. */
export type OperationRead = {
  readonly id: string;
  /** Its cash line, which carries its day and amount. */
  readonly lineId: string;
  readonly accountId: string;
  readonly kind: OperationKind;
  /** The day of the trade. */
  readonly bookedOn: string;
  /** Its settlement day, when known. */
  readonly valueOn: string | null;
  /** The cash it moved, signed, in the account's currency. */
  readonly amount: Money;
  /** Its fees, or a dividend's withholding tax. */
  readonly fees: Money;
  readonly quantity: string | null;
  /** In the account's currency, as the broker wrote it. */
  readonly unitPrice: UnitAmount | null;
  readonly security: SecurityRead | null;
  /** The broker's text, else the security's name, else empty: the interface names it otherwise. */
  readonly label: string;
  /** `import` (read from a broker's file) or `manual` (entered by hand). */
  readonly source: "import" | "manual" | "balance" | "counterpart";
  readonly state: "counted" | "held" | "discarded";
  /** A deposit or a withdrawal paired with the other account's line as a transfer. */
  readonly paired: boolean;
  /** A deposit the employer paid (#530), none of the user's own. */
  readonly paidByEmployer: boolean;
};

const operationColumns = {
  id: investmentOperation.id,
  lineId: statementLine.id,
  accountId: statementLine.accountId,
  kind: investmentOperation.kind,
  bookedOn: statementLine.bookedOn,
  valueOn: statementLine.valueOn,
  amountMinor: statementLine.amountMinor,
  label: statementLine.label,
  source: statementLine.source,
  state: statementLine.state,
  quantity: investmentOperation.quantity,
  unitPrice: investmentOperation.unitPrice,
  feesMinor: investmentOperation.feesMinor,
  securityId: security.id,
  isin: security.isin,
  securityName: security.name,
  securityCurrency: security.currency,
  currency: account.currency,
  paired: transferSide,
  paidByEmployer: investmentOperation.paidByEmployer,
};

/** The operations `where` selects, each with its line, its account's currency and its security. */
export function selectOperations(transaction: UserTransaction) {
  return transaction
    .select(operationColumns)
    .from(investmentOperation)
    .innerJoin(statementLine, eq(statementLine.id, investmentOperation.lineId))
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .leftJoin(security, eq(security.id, investmentOperation.securityId));
}

type OperationRow = Awaited<ReturnType<typeof selectOperations>>[number];

/** A decimal Postgres wrote: always one Gousset wrote, within its limits. */
function decimalFrom(text: string): Decimal {
  return Result.getOrThrow(parseDecimal(text));
}

function securityFrom(row: {
  readonly securityId: string | null;
  readonly isin: string | null;
  readonly securityName: string | null;
  readonly securityCurrency: string | null;
}): SecurityRead | null {
  return row.securityId === null || row.securityName === null || row.securityCurrency === null
    ? null
    : {
        id: row.securityId,
        isin: row.isin,
        name: row.securityName,
        currency: row.securityCurrency,
      };
}

export function operationOf(row: OperationRow): OperationRead {
  return {
    id: row.id,
    lineId: row.lineId,
    accountId: row.accountId,
    kind: row.kind,
    bookedOn: row.bookedOn,
    valueOn: row.valueOn,
    amount: { minor: row.amountMinor, currency: row.currency },
    fees: { minor: row.feesMinor, currency: row.currency },
    quantity: row.quantity === null ? null : formatDecimal(decimalFrom(row.quantity)),
    unitPrice:
      row.unitPrice === null
        ? null
        : { value: formatDecimal(decimalFrom(row.unitPrice)), currency: row.currency },
    security: securityFrom(row),
    label: row.label,
    source: row.source,
    state: row.state,
    paired: row.paired,
    paidByEmployer: row.paidByEmployer,
  };
}

/** The operation with this id, or undefined. */
export async function readOperation(
  transaction: UserTransaction,
  operationId: string,
): Promise<OperationRead | undefined> {
  const [row] = await selectOperations(transaction).where(eq(investmentOperation.id, operationId));

  return row === undefined ? undefined : operationOf(row);
}

/** A position as it is read: its security, figures rounded only where they meet money. */
export function positionReadOf(
  read: SecurityRead,
  position: Position,
  currency: string,
  value: PositionValue,
  returns: PositionReturns,
): PositionRead {
  const minorUnits = minorDigits(currency);

  return {
    security: read,
    quantity: formatDecimal(position.quantity),
    averageCost:
      position.quantity.scaled > 0n
        ? { value: formatDecimal(averageCost(position, minorUnits)), currency }
        : null,
    cost: { minor: position.costMinor, currency },
    incomplete: position.incomplete,
    open: isOpen(position),
    value,
    returns,
  };
}

/** What values the positions of some securities on a day: their prices and their ISINs' mappings. */
type PriceFacts = {
  /** By ISIN: the latest fetched price on or before the day in each currency the source gave. */
  readonly fetched: ReadonlyMap<string, ReadonlyArray<DayPrice>>;
  /** By security: the latest price entered by hand on or before the day. */
  readonly entered: ReadonlyMap<string, { readonly day: string; readonly price: string }>;
  /** By ISIN, as the user may see it (`security_symbol`'s policy). */
  readonly symbols: ReadonlyMap<string, SymbolState>;
};

/**
 * The prices and mappings of these securities that the user's transaction sees: the fetched ones
 * only of an ISIN held, recorded since the user's security of it was made (the policies of
 * `security_price` and `security_symbol`).
 */
async function priceFactsIn(
  transaction: UserTransaction,
  securities: ReadonlyArray<SecurityRead>,
  day: string,
  fetching: FetchingState,
): Promise<PriceFacts> {
  const isins = [...new Set(securities.flatMap((each) => (each.isin === null ? [] : [each.isin])))];
  const ids = [...new Set(securities.map((each) => each.id))];

  const fetchedRows =
    isins.length === 0
      ? []
      : await transaction
          .selectDistinctOn([securityPrice.isin, securityPrice.currency], {
            isin: securityPrice.isin,
            day: securityPrice.day,
            price: securityPrice.price,
            currency: securityPrice.currency,
          })
          .from(securityPrice)
          .where(and(inArray(securityPrice.isin, isins), lte(securityPrice.day, day)))
          .orderBy(securityPrice.isin, securityPrice.currency, desc(securityPrice.day));

  const enteredRows =
    ids.length === 0
      ? []
      : await transaction
          .selectDistinctOn([securityManualPrice.securityId], {
            securityId: securityManualPrice.securityId,
            day: securityManualPrice.day,
            price: securityManualPrice.price,
          })
          .from(securityManualPrice)
          .where(
            and(inArray(securityManualPrice.securityId, ids), lte(securityManualPrice.day, day)),
          )
          .orderBy(securityManualPrice.securityId, desc(securityManualPrice.day));

  const symbolRows =
    isins.length === 0
      ? []
      : await transaction
          .select({
            isin: securitySymbol.isin,
            symbol: securitySymbol.symbol,
            failedAt: securitySymbol.failedAt,
          })
          .from(securitySymbol)
          .where(
            and(eq(securitySymbol.source, fetching.source), inArray(securitySymbol.isin, isins)),
          );

  const fetched = new Map<string, Array<DayPrice>>();

  for (const row of fetchedRows) {
    const prices = fetched.get(row.isin) ?? [];

    prices.push({ day: row.day, price: row.price, currency: row.currency });
    fetched.set(row.isin, prices);
  }

  const symbolOf = (row: (typeof symbolRows)[number]): SymbolState => {
    if (row.symbol === null) {
      return "none";
    }

    return row.failedAt === null ? "found" : "failed";
  };

  return {
    fetched,
    entered: new Map(
      enteredRows.map((row) => [row.securityId, { day: row.day, price: row.price }]),
    ),
    symbols: new Map(symbolRows.map((row) => [row.isin, symbolOf(row)])),
  };
}

/** A position's value from what `priceFactsIn` read. */
function valueIn(
  facts: PriceFacts,
  read: SecurityRead,
  position: Position,
  day: string,
  fetching: FetchingState,
): PositionValue {
  const entered = facts.entered.get(read.id);

  return positionValue({
    quantity: position.quantity,
    currency: read.currency,
    fetched: read.isin === null ? [] : (facts.fetched.get(read.isin) ?? []),
    entered: entered === undefined ? [] : [entered],
    day,
    fetching: fetching.enabled,
    // A holding without an ISIN has no symbol to look up.
    symbol: read.isin === null ? "none" : (facts.symbols.get(read.isin) ?? "unknown"),
  });
}

/** A security's operations on one account, as a position reads them. */
type Held = {
  readonly accountId: string;
  readonly security: SecurityRead;
  readonly currency: string;
  readonly operations: Array<PositionOperation>;
};

/**
 * The positions of the accounts `where` selects (open and closed), from the operations of their
 * counted lines booked on or before `day`, in their lines' order.
 */
export async function positionsIn(
  transaction: UserTransaction,
  day: string,
  where: SQL | undefined,
  fetching: FetchingState,
): Promise<ReadonlyArray<{ readonly accountId: string; readonly position: PositionRead }>> {
  const rows = await selectOperations(transaction).where(
    and(
      eq(statementLine.state, "counted"),
      sql`${statementLine.bookedOn} <= ${day}`,
      sql`${investmentOperation.securityId} is not null`,
      where,
    ),
  );

  const held = new Map<string, Held>();

  for (const row of rows) {
    const read = securityFrom(row);

    if (read === null) {
      continue;
    }

    const key = `${row.accountId} ${read.id}`;

    const each = held.get(key) ?? {
      accountId: row.accountId,
      security: read,
      currency: row.currency,
      operations: [],
    };

    each.operations.push({
      kind: row.kind,
      bookedOn: row.bookedOn,
      lineId: row.lineId,
      amountMinor: row.amountMinor,
      quantity: row.quantity === null ? null : decimalFrom(row.quantity),
    });
    held.set(key, each);
  }

  const facts = await priceFactsIn(
    transaction,
    [...held.values()].map((each) => each.security),
    day,
    fetching,
  );

  return [...held.values()]
    .map((each) => {
      const position = positionOf(each.operations);
      const value = valueIn(facts, each.security, position, day, fetching);
      const { currency, operations } = each;

      return {
        accountId: each.accountId,
        position: positionReadOf(
          each.security,
          position,
          currency,
          value,
          positionReturns({ operations, position, value, currency, day }),
        ),
      };
    })
    .toSorted(
      (a, b) =>
        a.position.security.name.localeCompare(b.position.security.name) ||
        a.position.security.id.localeCompare(b.position.security.id),
    );
}

/** What an investment account's returns read beside its positions (#252). */
export type AccountFlows = {
  readonly accountId: string;
  /** Its opening balance, on the day it was opened, else its first counted line's, else today. */
  readonly opening: DayAmount;
  /**
   * Its counted lines up to the day read that are a deposit's or a withdrawal's cash, a side of a
   * transfer or money in paired to nothing (#404), summed by day: money in from the user's pocket,
   * or back to it.
   */
  readonly contributions: ReadonlyArray<DayAmount>;
  /** Its counted deposits up to the day read that the employer paid (#530), summed by day. */
  readonly employer: ReadonlyArray<DayAmount>;
  /**
   * Its other counted lines up to the day read that are no position's, summed: a fee that names no
   * security, a line that is no operation nor contribution (a bank's charge, a noted value's move).
   */
  readonly otherMinor: number;
  /**
   * Its latest balance noted up to the day read (#370), the value of an account kept by its balance;
   * null before the first. The value of its cash alone (#253) is not one.
   */
  readonly noted: DayAmount | null;
};

/** The line is a fee's cash that names no security, or no operation's cash nor a contribution. */
const otherLine = sql`(exists (select 1 from ${investmentOperation} where ${investmentOperation.lineId} = ${statementLine.id} and ${investmentOperation.kind} = 'fee' and ${investmentOperation.securityId} is null) or (not exists (select 1 from ${investmentOperation} where ${investmentOperation.lineId} = ${statementLine.id}) and not ${contributionLine}))`;

/** The sum of the amounts of the lines `kept` keeps, 0 for none. */
function summedWhere(kept: SQL) {
  const total = sql`coalesce(sum(${statementLine.amountMinor}) filter (where ${kept}), 0)`;

  return sql<number>`${total}::bigint`.mapWith(Number);
}

/**
 * What the returns of every investment account read beside its positions, on `day`
 * (docs/data-model.md, v0.6, "Gain and return"): its opening balance and its day, its net
 * contributions by day, its other lines that are no position's; its counted lines by `day` only.
 * And its latest balance noted by `day`, which values an account kept by its balance (#370).
 */
export async function flowsIn(
  transaction: UserTransaction,
  day: string,
): Promise<ReadonlyArray<AccountFlows>> {
  const accounts = await transaction
    .select({
      id: account.id,
      openingMinor: account.openingBalanceMinor,
      openedOn: account.openedOn,
    })
    .from(account)
    .where(eq(account.kind, "investment"));

  const days = await transaction
    .select({
      accountId: statementLine.accountId,
      day: statementLine.bookedOn,
      contributed: summedWhere(ownContributionLine),
      employer: summedWhere(employerDeposit),
      other: summedWhere(otherLine),
    })
    .from(statementLine)
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .where(
      and(
        eq(account.kind, "investment"),
        eq(statementLine.state, "counted"),
        lte(statementLine.bookedOn, day),
      ),
    )
    .groupBy(statementLine.accountId, statementLine.bookedOn)
    .orderBy(statementLine.bookedOn);

  const balances = await notedIn(transaction, day);

  const notedOf = new Map<string, DayAmount>();

  for (const balance of balances) {
    notedOf.set(balance.accountId, { day: balance.day, minor: balance.minor });
  }

  return accounts.map((each) => {
    const own = days.filter((one) => one.accountId === each.id);

    return {
      accountId: each.id,
      opening: { day: each.openedOn ?? own[0]?.day ?? day, minor: each.openingMinor },
      contributions: own.flatMap((one) =>
        one.contributed === 0 ? [] : [{ day: one.day, minor: one.contributed }],
      ),
      employer: own.flatMap((one) =>
        one.employer === 0 ? [] : [{ day: one.day, minor: one.employer }],
      ),
      otherMinor: own.reduce((sum, one) => sum + one.other, 0),
      noted: notedOf.get(each.id) ?? null,
    };
  });
}

/**
 * The balances noted on the investment accounts up to `day` (#370), the value of an account kept by
 * its balance; the value of its cash alone (#253) is not one. Oldest first, by day then by id, as the
 * accounts' balances read them: of a day's, the last one wins.
 */
function notedIn(transaction: UserTransaction, day: string) {
  return transaction
    .select({
      accountId: accountBalance.accountId,
      day: accountBalance.day,
      minor: accountBalance.balanceMinor,
    })
    .from(accountBalance)
    .innerJoin(account, eq(account.id, accountBalance.accountId))
    .where(
      and(
        eq(account.kind, "investment"),
        eq(accountBalance.source, "noted"),
        eq(accountBalance.cashOnly, false),
        lte(accountBalance.day, day),
      ),
    )
    .orderBy(asc(accountBalance.day), asc(accountBalance.id));
}

/** What an investment account's value over time is read from (#399), beside its currency and mode. */
export type AccountHistoryRows = Pick<
  HistoryFacts,
  "opening" | "contributions" | "noted" | "cash" | "held"
> & { readonly accountId: string };

/** The amounts of one account, of rows of several. */
const amountsOf = (
  amounts: ReadonlyArray<{ readonly accountId: string } & DayAmount>,
  accountId: string,
): ReadonlyArray<DayAmount> =>
  amounts.flatMap((each) =>
    each.accountId === accountId ? [{ day: each.day, minor: each.minor }] : [],
  );

/**
 * What the value over time of every investment account is read from, up to `day` (#399): its flows
 * (`flowsIn`), every balance noted on it, its counted lines summed by day, and each security it held
 * with its operations and every price of it the user's transaction sees, fetched or entered by hand.
 */
export async function historyIn(
  transaction: UserTransaction,
  day: string,
): Promise<ReadonlyArray<AccountHistoryRows>> {
  const flows = await flowsIn(transaction, day);
  const balances = await notedIn(transaction, day);

  const cash = await transaction
    .select({
      accountId: statementLine.accountId,
      day: statementLine.bookedOn,
      minor: sql<number>`sum(${statementLine.amountMinor})::bigint`.mapWith(Number),
    })
    .from(statementLine)
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .where(
      and(
        eq(account.kind, "investment"),
        eq(statementLine.state, "counted"),
        lte(statementLine.bookedOn, day),
      ),
    )
    .groupBy(statementLine.accountId, statementLine.bookedOn)
    .orderBy(statementLine.bookedOn);

  const rows = await selectOperations(transaction).where(
    and(
      eq(account.kind, "investment"),
      eq(statementLine.state, "counted"),
      lte(statementLine.bookedOn, day),
      sql`${investmentOperation.securityId} is not null`,
    ),
  );

  const held = new Map<
    string,
    { accountId: string; security: SecurityRead; operations: Array<PositionOperation> }
  >();

  for (const row of rows) {
    const read = securityFrom(row);

    if (read === null) {
      continue;
    }

    const key = `${row.accountId} ${read.id}`;
    const each = held.get(key) ?? { accountId: row.accountId, security: read, operations: [] };

    each.operations.push({
      kind: row.kind,
      bookedOn: row.bookedOn,
      lineId: row.lineId,
      amountMinor: row.amountMinor,
      quantity: row.quantity === null ? null : decimalFrom(row.quantity),
    });
    held.set(key, each);
  }

  const securities = [...held.values()].map((each) => each.security);
  const isins = [...new Set(securities.flatMap((each) => (each.isin === null ? [] : [each.isin])))];
  const ids = [...new Set(securities.map((each) => each.id))];

  const fetched =
    isins.length === 0
      ? []
      : await transaction
          .select({
            isin: securityPrice.isin,
            day: securityPrice.day,
            price: securityPrice.price,
            currency: securityPrice.currency,
          })
          .from(securityPrice)
          .where(and(inArray(securityPrice.isin, isins), lte(securityPrice.day, day)));

  const entered =
    ids.length === 0
      ? []
      : await transaction
          .select({
            securityId: securityManualPrice.securityId,
            day: securityManualPrice.day,
            price: securityManualPrice.price,
          })
          .from(securityManualPrice)
          .where(
            and(inArray(securityManualPrice.securityId, ids), lte(securityManualPrice.day, day)),
          );

  const heldOf = (accountId: string): ReadonlyArray<HeldHistory> =>
    [...held.values()].flatMap((each) =>
      each.accountId === accountId
        ? [
            {
              currency: each.security.currency,
              operations: each.operations,
              fetched: fetched.flatMap(({ isin, ...price }) =>
                isin === each.security.isin ? [price] : [],
              ),
              entered: entered.flatMap(({ securityId, ...price }) =>
                securityId === each.security.id ? [price] : [],
              ),
            },
          ]
        : [],
    );

  return flows.map((each) => ({
    accountId: each.accountId,
    opening: each.opening,
    // What was put in beneath the value, the employer's deposits with the user's own (#530): the
    // gap between them is the gain, as the figures measure it.
    contributions: [...each.contributions, ...each.employer],
    noted: amountsOf(balances, each.accountId),
    cash: amountsOf(cash, each.accountId),
    held: heldOf(each.accountId),
  }));
}

/** Why an operation cannot go on an account: none of the user's, or no investment kept by lines. */
export type AccountRefusal = { readonly missing: string } | AccountRefused;

/** An account of the user's of another kind than `investment`, or kept by its balance. */
export type AccountRefused = { readonly refused: "kind" | "balance"; readonly accountId: string };

/**
 * The account an operation goes on, with its currency: an account of the user's of the kind
 * `investment`, kept by its lines (docs/data-model.md, v0.6). Otherwise why not.
 */
export async function investmentAccountIn(
  transaction: UserTransaction,
  accountId: string,
): Promise<
  { readonly account: { readonly id: string; readonly currency: string } } | AccountRefusal
> {
  const [found] = await transaction
    .select({ id: account.id, kind: account.kind, mode: account.mode, currency: account.currency })
    .from(account)
    .where(eq(account.id, accountId));

  if (found === undefined) {
    return { missing: accountId };
  }

  if (found.kind !== "investment") {
    return { refused: "kind", accountId: found.id };
  }

  return found.mode === "lines"
    ? { account: { id: found.id, currency: found.currency } }
    : { refused: "balance", accountId: found.id };
}

/** A security an operation names: its ISIN, and the name and currency it is made with if new. */
export type NamedSecurity = {
  readonly isin: string;
  readonly name: string | null;
  readonly currency: string | null;
};

/**
 * The user's securities of these ISINs, by ISIN, each made when none has it yet (docs/data-model.md,
 * v0.6: one per user and ISIN, made by the first operation that names it), named as given or by its
 * ISIN, quoted in the currency given or `currency`. One already there keeps its name and currency.
 * Two transactions making the same one at once: the second waits for the first, then finds it.
 */
export async function securitiesFor(
  transaction: UserTransaction,
  owner: string,
  named: ReadonlyArray<NamedSecurity>,
  currency: string,
): Promise<ReadonlyMap<string, SecurityRead>> {
  const first = new Map<string, NamedSecurity>();

  for (const each of named) {
    if (!first.has(each.isin)) {
      first.set(each.isin, each);
    }
  }

  if (first.size === 0) {
    return new Map();
  }

  await transaction
    .insert(security)
    .values(
      [...first.values()].map((each) => ({
        userId: owner,
        isin: each.isin,
        name: each.name ?? each.isin,
        currency: each.currency ?? currency,
      })),
    )
    .onConflictDoNothing({ target: [security.userId, security.isin] });

  const found = await transaction
    .select({
      securityId: security.id,
      isin: security.isin,
      securityName: security.name,
      securityCurrency: security.currency,
    })
    .from(security)
    .where(inArray(security.isin, [...first.keys()]));

  const byIsin = new Map<string, SecurityRead>();

  for (const row of found) {
    const read = securityFrom(row);

    if (read !== null && row.isin !== null) {
      byIsin.set(row.isin, read);
    }
  }

  return byIsin;
}

/** Whether the line is a side of a transfer. */
export async function pairedLine(transaction: UserTransaction, lineId: string): Promise<boolean> {
  const [found] = await transaction
    .select({ id: transfer.id })
    .from(transfer)
    .where(or(eq(transfer.outLineId, lineId), eq(transfer.inLineId, lineId)));

  return found !== undefined;
}
