import type { AccountMode } from "../account-values";
import type { Money } from "../month";
import type { Position, PositionOperation } from "./positions";
import type { Annualised, Flow } from "./returns";
import type { AccountTotal, TotalMissing } from "./total";
import type { PositionValue } from "./value";

// The net contributions, the gain and the annualised return (#252; docs/data-model.md, v0.6, "Gain
// and return"). Not written yet: their tests are seen to fail first.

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

/** Why a position's gain and return are not told. */
export type NoPositionGain =
  | { readonly none: "incomplete" | "noPrice" }
  | { readonly none: "otherCurrency"; readonly currency: string };

/** A position's gain and annualised return, when they are told. */
export type PositionFigures = { readonly gain: Gain; readonly annualised: Annualised };

/** A position's net invested, gain and annualised return. */
export type PositionReturns = {
  readonly invested: Money;
  readonly figures: PositionFigures | NoPositionGain;
};

/** What a position's returns are read from. */
export type PositionReturnsFacts = {
  readonly operations: ReadonlyArray<PositionOperation>;
  readonly position: Position;
  readonly value: PositionValue;
  readonly currency: string;
  readonly day: string;
};

/** A position's net invested, gain and annualised return on the day read. */
export function positionReturns(facts: PositionReturnsFacts): PositionReturns {
  return { invested: { minor: 0, currency: facts.currency }, figures: { none: "noPrice" } };
}

/** Why an account's gain and return are not told. */
export type NoAccountGain<Held> =
  | { readonly none: "keptByBalance" }
  | { readonly none: "incomplete"; readonly positions: ReadonlyArray<Held> }
  | { readonly none: "noValue"; readonly missing: ReadonlyArray<TotalMissing<Held>> };

/** What came in, less what went back, in one calendar year. */
export type YearContributions = { readonly year: string; readonly amount: Money };

/** An account's gain and annualised return, when they are told. */
export type AccountFigures = {
  readonly gain: Gain;
  readonly annualised: Annualised;
  readonly flows: ReadonlyArray<Flow>;
};

/** An account's net contributions, gain and annualised return. */
export type AccountReturns<Held> = {
  readonly contributed: Money;
  readonly byYear: ReadonlyArray<YearContributions>;
  readonly figures: AccountFigures | NoAccountGain<Held>;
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
  readonly day: string;
  readonly opening: DayAmount;
  readonly contributions: ReadonlyArray<DayAmount>;
  readonly otherMinor: number;
  readonly positions: ReadonlyArray<Held>;
  readonly total: AccountTotal<Held>;
};

/** An account's net contributions, gain and annualised return on the day read. */
export function accountReturns<Held extends HeldReturns>(
  facts: AccountReturnsFacts<Held>,
): AccountReturns<Held> {
  return {
    contributed: { minor: 0, currency: facts.currency },
    byYear: [],
    figures: { none: "keptByBalance" },
  };
}

/** An account as the returns over all accounts read it. */
export type OverallAccount = {
  readonly currency: string;
  readonly returns: {
    readonly contributed: Money;
    readonly figures: AccountFigures | { readonly none: string };
  };
};

/** The returns over every account of one currency whose gain is told. */
export type OverallReturns<Account> = {
  readonly currency: string;
  readonly accounts: ReadonlyArray<Account>;
  readonly leftOut: ReadonlyArray<Account>;
  readonly contributed: Money;
  readonly gain: Gain;
  readonly annualised: Annualised;
};

/** The returns over all accounts, one per currency. */
export function overallReturns<Account extends OverallAccount>(
  accounts: ReadonlyArray<Account>,
): ReadonlyArray<OverallReturns<Account>> {
  return accounts.length < 0 ? [] : [];
}
