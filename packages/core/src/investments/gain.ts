import type { AccountMode } from "../account-values";
import type { Money } from "../month";
import type { Position, PositionOperation } from "./positions";
import type { Annualised, Flow } from "./returns";
import type { AccountTotal, TotalMissing } from "./total";
import type { PositionValue } from "./value";

// The net contributions, the gain and the annualised return (#252; docs/data-model.md, v0.6, "Gain
// and return"), computed on read and never stored, in the account's currency. An account's net
// contributions are what came in from the user's pocket, less what went back: its opening balance
// and its counted lines that are no purchase's, sale's, dividend's nor fee's cash. Its gain is its
// value with its cash less them, the realised (sales beyond the cost they took off, dividends, fees)
// and the latent (what the units held are worth beyond their cost) adding up to it. A position's
// net invested is what the account's cash put into it less what came back, and its gain its value
// less that. What is not sure is not told, and the reader says why: an account kept by a noted
// balance, whose movements mix gains and contributions; a history that misses its start; a value
// missing or in another currency.

/** An amount on a day, in minor units of the account's currency: money in positive. */
export type DayAmount = { readonly day: string; readonly minor: number };

/** A gain, in the account's currency. */
export type Gain = {
  /** The value less what was put in: the realised and the latent together. */
  readonly total: Money;
  /** The total over what was put in, as a fraction (0.1 is 10 %); null when nothing net was. */
  readonly percent: number | null;
  /** What sales gave beyond the cost they took off, with the dividends, less the fees. */
  readonly realised: Money;
  /** What the units held are worth beyond what they cost. */
  readonly latent: Money;
};

/**
 * Why a position's gain and return are not told:
 * - `incomplete`: more was sold than held, its earlier operations are missing;
 * - `noPrice`: it holds units and has no price;
 * - `otherCurrency`: it is valued in `currency`, not in the account's.
 */
export type NoPositionGain =
  | { readonly none: "incomplete" | "noPrice" }
  | { readonly none: "otherCurrency"; readonly currency: string };

/** A position's net invested, gain and annualised return. */
export type PositionReturns = {
  /**
   * What the account's cash put into it, less what came back: its purchases and fees, less its
   * sales and dividends.
   */
  readonly invested: Money;
  readonly gain: Gain | NoPositionGain;
  readonly annualised: Annualised | NoPositionGain;
};

/** What a position's returns are read from. */
export type PositionReturnsFacts = {
  /** Its operations on the account, counted, up to the day read. */
  readonly operations: ReadonlyArray<PositionOperation>;
  readonly position: Position;
  readonly value: PositionValue;
  /** The account's currency, every amount of its operations'. */
  readonly currency: string;
  /** The day read, its value's. */
  readonly day: string;
};

/** A position's net invested, gain and annualised return on the day read. */
export function positionReturns(facts: PositionReturnsFacts): PositionReturns {
  const none: NoPositionGain = { none: facts.position.incomplete ? "incomplete" : "noPrice" };

  return { invested: { minor: 0, currency: facts.currency }, gain: none, annualised: none };
}

/**
 * Why an account's gain and return are not told:
 * - `keptByBalance`: it is kept by a noted balance, whose movements mix gains and contributions;
 * - `incomplete`: some of its `positions` miss their earlier operations;
 * - `noValue`: it has no total value, for what `missing` says.
 */
export type NoAccountGain<Held> =
  | { readonly none: "keptByBalance" }
  | { readonly none: "incomplete"; readonly positions: ReadonlyArray<Held> }
  | { readonly none: "noValue"; readonly missing: ReadonlyArray<TotalMissing<Held>> };

/** What came in, less what went back, in one calendar year. */
export type YearContributions = { readonly year: string; readonly amount: Money };

/** An account's net contributions, gain and annualised return. */
export type AccountReturns<Held> = {
  /** What came in from the user's pocket, less what went back, up to the day read. */
  readonly contributed: Money;
  /** The same by calendar year, oldest first, each year with any. */
  readonly byYear: ReadonlyArray<YearContributions>;
  readonly gain: Gain | NoAccountGain<Held>;
  readonly annualised: Annualised | NoAccountGain<Held>;
  /** The flows its return is read from, its value on the day read last; none without a gain. */
  readonly flows: ReadonlyArray<Flow>;
};

/** A position as an account's returns read it. */
export type HeldReturns = {
  readonly incomplete: boolean;
  readonly open: boolean;
  readonly returns: PositionReturns;
};

/** What an account's returns are read from. */
export type AccountReturnsFacts<Held extends HeldReturns> = {
  readonly currency: string;
  readonly mode: AccountMode;
  /** The day read. */
  readonly day: string;
  /** Its opening balance, counted as money in on its day. */
  readonly opening: DayAmount;
  /**
   * Its counted lines up to the day read that are no operation's cash or a deposit's or a
   * withdrawal's, summed by day.
   */
  readonly contributions: ReadonlyArray<DayAmount>;
  /** Its fees that name no security (a custody fee), summed: below zero. */
  readonly looseFeesMinor: number;
  /** Every position of the account, open and closed. */
  readonly positions: ReadonlyArray<Held>;
  /** Its total value on the day read (`accountTotal`). */
  readonly total: AccountTotal<Held>;
};

/** An account's net contributions, gain and annualised return on the day read. */
export function accountReturns<Held extends HeldReturns>(
  facts: AccountReturnsFacts<Held>,
): AccountReturns<Held> {
  const none: NoAccountGain<Held> = { none: "keptByBalance" };

  return {
    contributed: { minor: 0, currency: facts.currency },
    byYear: [],
    gain: none,
    annualised: none,
    flows: [],
  };
}

/** An account as the returns over all accounts read it. */
export type OverallAccount = {
  readonly currency: string;
  readonly returns: {
    readonly contributed: Money;
    readonly gain: Gain | { readonly none: string };
    readonly flows: ReadonlyArray<Flow>;
  };
};

/** The returns over every account of one currency whose gain is told. */
export type OverallReturns<Account> = {
  readonly currency: string;
  /** The accounts it covers. */
  readonly accounts: ReadonlyArray<Account>;
  /** The accounts of the currency it leaves out: their gain is not told, each says why. */
  readonly leftOut: ReadonlyArray<Account>;
  readonly contributed: Money;
  readonly gain: Gain;
  readonly annualised: Annualised;
};

/**
 * The returns over all accounts, one per currency (never converted), by code: over the accounts
 * whose gain is told, naming the others. A currency none of whose accounts has a gain has none.
 */
export function overallReturns<Account extends OverallAccount>(
  accounts: ReadonlyArray<Account>,
): ReadonlyArray<OverallReturns<Account>> {
  return accounts.length < 0 ? [] : [];
}
