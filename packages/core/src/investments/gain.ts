import type { AccountMode } from "../account-values";
import type { Money } from "../month";
import { isOpen } from "./positions";
import type { Position, PositionOperation } from "./positions";
import { annualisedReturn } from "./returns";
import type { Annualised, Flow } from "./returns";
import type { AccountTotal, TotalMissing } from "./total";
import type { PositionValue } from "./value";

// The net contributions, the gain and the annualised return (#252; docs/data-model.md, v0.6, "Gain
// and return"), computed on read and never stored, in the account's currency. An account's net
// contributions are what came in from the user's pocket, less what went back: its opening balance,
// its deposits and withdrawals, and the sides of transfers with its other accounts. Its gain is its
// value with its cash less them, the realised (sales beyond the cost they took off, dividends, fees,
// any other line such as interest) and the latent (what the units held are worth beyond their
// cost) adding up to it. A position's net invested is what the account's cash put into it less what
// came back, and its gain its value less that. An account kept by its balance (#370) is worth its
// latest noted balance, and its figures are read on that balance's day: a transfer after it is not
// in it yet. Its gain has no parts, its balance mixing what is held at its value and its cash. What
// is not sure is not told, and the reader says why: no balance noted yet; a history that misses its
// start; a value missing or in another currency.

/** An amount on a day, in minor units of the account's currency: money in positive. */
export type DayAmount = { readonly day: string; readonly minor: number };

/** A gain, in the account's currency. */
export type Gain = {
  /** The value less what was put in: the realised and the latent together. */
  readonly total: Money;
  /** The total over what was put in, as a fraction (0.1 is 10 %); null when nothing net was. */
  readonly percent: number | null;
  /**
   * What sales gave beyond the cost they took off, with the dividends, less the fees; null when
   * the parts are not known (an account kept by its balance, or all accounts with one among them).
   */
  readonly realised: Money | null;
  /** What the units held are worth beyond what they cost; null as `realised` is. */
  readonly latent: Money | null;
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

/** A position's gain and annualised return, when they are told. */
export type PositionFigures = { readonly gain: Gain; readonly annualised: Annualised };

/** A position's net invested, gain and annualised return. */
export type PositionReturns = {
  /**
   * What the account's cash put into it, less what came back: its purchases and fees, less its
   * sales and dividends.
   */
  readonly invested: Money;
  readonly figures: PositionFigures | NoPositionGain;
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

/** The gain over what was put in, as a fraction; null when nothing net was put in. */
const percentOf = (gain: number, put: number): number | null => (put > 0 ? gain / put : null);

/** What its value is, in the account's currency, or why it cannot be read. */
function worthOf(
  position: Position,
  value: PositionValue,
  currency: string,
): { readonly worth: number } | NoPositionGain {
  if (position.incomplete) {
    return { none: "incomplete" };
  }

  // A closed position holds nothing: its gain is what it realised, whatever its price.
  if (!isOpen(position)) {
    return { worth: 0 };
  }

  if ("none" in value) {
    return { none: "noPrice" };
  }

  return value.value.currency === currency
    ? { worth: value.value.minor }
    : { none: "otherCurrency", currency: value.value.currency };
}

/** A position's net invested, gain and annualised return on the day read. */
export function positionReturns(facts: PositionReturnsFacts): PositionReturns {
  const { currency, position } = facts;
  const money = (minor: number): Money => ({ minor, currency });
  const invested = facts.operations.reduce((sum, each) => sum - each.amountMinor, 0);
  const read = worthOf(position, facts.value, currency);

  if ("none" in read) {
    return { invested: money(invested), figures: read };
  }

  const total = read.worth - invested;
  const flows = facts.operations.map((each) => ({ day: each.bookedOn, minor: each.amountMinor }));

  return {
    invested: money(invested),
    figures: {
      gain: {
        total: money(total),
        percent: percentOf(total, invested),
        realised: money(position.realisedMinor),
        latent: money(isOpen(position) ? read.worth - position.costMinor : 0),
      },
      // An open position's value closes its flows on the day read; a closed one's last sale does.
      annualised: annualisedReturn(
        isOpen(position) ? [...flows, { day: facts.day, minor: read.worth }] : flows,
      ),
    },
  };
}

/**
 * Why an account's gain and return are not told:
 * - `noBalance`: it is kept by its balance and none is noted yet;
 * - `incomplete`: some of its `positions` miss their earlier operations;
 * - `noValue`: it has no total value, for what `missing` says.
 */
export type NoAccountGain<Held> =
  | { readonly none: "noBalance" }
  | { readonly none: "incomplete"; readonly positions: ReadonlyArray<Held> }
  | { readonly none: "noValue"; readonly missing: ReadonlyArray<TotalMissing<Held>> };

/** What came in, less what went back, in one calendar year. */
export type YearContributions = { readonly year: string; readonly amount: Money };

/** An account's gain and annualised return, when they are told. */
export type AccountFigures = {
  readonly gain: Gain;
  readonly annualised: Annualised;
  /** The flows its return is read from, its value on `valuedOn` last. */
  readonly flows: ReadonlyArray<Flow>;
  /**
   * The day its value is read on, the last of its figures: the day read, or the day of the balance
   * noted last for an account kept by its balance.
   */
  readonly valuedOn: string;
};

/** An account's net contributions, gain and annualised return. */
export type AccountReturns<Held> = {
  /** What came in from the user's pocket, less what went back, up to the day read. */
  readonly contributed: Money;
  /**
   * What the employer paid in (#530), up to the day read: none of the user's own, but put in all
   * the same, so the gain and the return are measured against both.
   */
  readonly employer: Money;
  /** The same by calendar year, oldest first, each year with any. */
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
  /** The day read. */
  readonly day: string;
  /** Its opening balance, counted as money in on its day. */
  readonly opening: DayAmount;
  /**
   * Its counted lines up to the day read that are a deposit's or a withdrawal's cash, or a side of
   * a transfer, summed by day.
   */
  readonly contributions: ReadonlyArray<DayAmount>;
  /** Its counted deposits up to the day read that the employer paid (#530), summed by day. */
  readonly employer: ReadonlyArray<DayAmount>;
  /**
   * Its other counted lines up to the day read that are no position's operation, summed: a fee that
   * names no security, interest, a bank's charge. They are realised.
   */
  readonly otherMinor: number;
  /** Kept by its balance: its latest balance noted up to the day read, null before the first. */
  readonly noted: DayAmount | null;
  /** Every position of the account, open and closed. */
  readonly positions: ReadonlyArray<Held>;
  /** Its total value on the day read (`accountTotal`). */
  readonly total: AccountTotal<Held>;
};

/** The contributions summed by calendar year, oldest first. */
function byYearOf(
  contributions: ReadonlyArray<DayAmount>,
  currency: string,
): ReadonlyArray<YearContributions> {
  const years = new Map<string, number>();

  for (const each of contributions) {
    const year = each.day.slice(0, 4);

    years.set(year, (years.get(year) ?? 0) + each.minor);
  }

  return [...years]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([year, minor]) => ({ year, amount: { minor, currency } }));
}

/** What an account is worth, on which day, and whether its gain splits into parts. */
type Worth = { readonly worth: number; readonly on: string; readonly parts: boolean };

/** The account's value with its cash and its day, or why its gain cannot be told. */
function accountWorth<Held extends HeldReturns>(
  facts: AccountReturnsFacts<Held>,
): Worth | NoAccountGain<Held> {
  if (facts.mode === "balance") {
    return facts.noted === null
      ? { none: "noBalance" }
      : { worth: facts.noted.minor, on: facts.noted.day, parts: false };
  }

  const incomplete = facts.positions.filter((each) => each.incomplete);

  if (incomplete.length > 0) {
    return { none: "incomplete", positions: incomplete };
  }

  return "missing" in facts.total
    ? { none: "noValue", missing: facts.total.missing }
    : { worth: facts.total.withCash.minor, on: facts.day, parts: true };
}

/** One part of a position's gain; nothing when its gain is not told. */
const partOf = (position: HeldReturns, part: "realised" | "latent"): number =>
  "none" in position.returns.figures ? 0 : (position.returns.figures.gain[part]?.minor ?? 0);

/** An account's net contributions, gain and annualised return on the day read. */
export function accountReturns<Held extends HeldReturns>(
  facts: AccountReturnsFacts<Held>,
): AccountReturns<Held> {
  const { currency } = facts;
  const money = (minor: number): Money => ({ minor, currency });

  const read = accountWorth(facts);
  // What came in after the day it is worth what it is worth is not in that value yet.
  const until = "none" in read ? facts.day : read.on;
  const counted = facts.contributions.filter((each) => each.day <= until);
  // An opening dated after that day (opened after a balance it noted) was in it all the same.
  const opening = facts.opening.day <= until ? facts.opening : { ...facts.opening, day: until };
  const contributions = opening.minor === 0 ? counted : [opening, ...counted];
  const contributed = contributions.reduce((sum, each) => sum + each.minor, 0);
  const byYear = byYearOf(contributions, currency);
  const employerDeposits = facts.employer.filter((each) => each.day <= until);
  const employer = employerDeposits.reduce((sum, each) => sum + each.minor, 0);

  if ("none" in read) {
    return { contributed: money(contributed), employer: money(employer), byYear, figures: read };
  }

  // What was put in: the user's own and the employer's (#530).
  const putIn = contributed + employer;
  const total = read.worth - putIn;

  const realised = facts.positions.reduce(
    (sum, each) => sum + partOf(each, "realised"),
    facts.otherMinor,
  );

  const latent = facts.positions.reduce((sum, each) => sum + partOf(each, "latent"), 0);

  // Money in is paid in, by the user or the employer, money out taken back; the value is held on
  // its day.
  const flows = [
    ...[...contributions, ...employerDeposits].map((each) => ({
      day: each.day,
      minor: 0 - each.minor,
    })),
    { day: read.on, minor: read.worth },
  ];

  return {
    contributed: money(contributed),
    employer: money(employer),
    byYear,
    figures: {
      gain: {
        total: money(total),
        percent: percentOf(total, putIn),
        realised: read.parts ? money(realised) : null,
        latent: read.parts ? money(latent) : null,
      },
      annualised: annualisedReturn(flows),
      flows,
      valuedOn: read.on,
    },
  };
}

/** An account as the returns over all accounts read it. */
export type OverallAccount = {
  readonly currency: string;
  readonly returns: {
    readonly contributed: Money;
    readonly employer: Money;
    readonly figures: AccountFigures | { readonly none: string };
  };
};

/** An account's gain and flows, when they are told. */
const toldFigures = (account: OverallAccount): AccountFigures | undefined =>
  "none" in account.returns.figures ? undefined : account.returns.figures;

/** The returns over every account of one currency whose gain is told. */
export type OverallReturns<Account> = {
  readonly currency: string;
  /** The accounts it covers. */
  readonly accounts: ReadonlyArray<Account>;
  /** The accounts of the currency it leaves out: their gain is not told, each says why. */
  readonly leftOut: ReadonlyArray<Account>;
  readonly contributed: Money;
  /** What the employers paid in (#530). */
  readonly employer: Money;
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
  const codes = new Set(accounts.map((each) => each.currency));
  const currencies = [...codes].toSorted((a, b) => a.localeCompare(b));

  return currencies.flatMap((currency): ReadonlyArray<OverallReturns<Account>> => {
    const money = (minor: number): Money => ({ minor, currency });
    const same = accounts.filter((each) => each.currency === currency);

    const told = same.flatMap((account) => {
      const figures = toldFigures(account);

      return figures === undefined ? [] : [{ account, figures }];
    });

    if (told.length === 0) {
      return [];
    }

    const sum = (part: (each: (typeof told)[number]) => number) =>
      told.reduce((added, each) => added + part(each), 0);

    const contributed = sum((each) => each.account.returns.contributed.minor);
    const employer = sum((each) => each.account.returns.employer.minor);
    const total = sum((each) => each.figures.gain.total.minor);

    // Its parts are known only when every account's are.
    const part = (name: "realised" | "latent") =>
      told.every((each) => each.figures.gain[name] !== null)
        ? money(sum((each) => each.figures.gain[name]?.minor ?? 0))
        : null;

    return [
      {
        currency,
        accounts: told.map((each) => each.account),
        leftOut: same.filter((each) => toldFigures(each) === undefined),
        contributed: money(contributed),
        employer: money(employer),
        gain: {
          total: money(total),
          percent: percentOf(total, contributed + employer),
          realised: part("realised"),
          latent: part("latent"),
        },
        annualised: annualisedReturn(told.flatMap((each) => each.figures.flows)),
      },
    ];
  });
}
