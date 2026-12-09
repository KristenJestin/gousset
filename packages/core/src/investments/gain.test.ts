import { Result } from "effect";
import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";

import { addDays } from "../balances";
import { parseDecimal } from "./decimal";
import { accountReturns, overallReturns, positionReturns } from "./gain";
import type { AccountReturnsFacts, DayAmount, HeldReturns, PositionReturns } from "./gain";
import { isOpen, positionOf } from "./positions";
import type { OperationKind, PositionOperation } from "./positions";
import type { Annualised } from "./returns";
import { accountTotal } from "./total";
import type { PositionValue } from "./value";

// The net contributions, the gain and the annualised return (#252; docs/data-model.md, v0.6, "Gain
// and return"), each case computed by hand: a single deposit, regular deposits, a withdrawal, a
// dividend, fees, a loss, and what keeps a figure from being told. Every amount and ISIN is
// invented.

const DAY = "2026-01-01";
const WORLD = "XX0000000002";
const BONDS = "XX0000000010";
const TECH = "XX0000000028";

/** An operation of the account, naming its security's ISIN or none. */
type Operation = PositionOperation & {
  readonly isin: string | null;
  /** A deposit the employer paid (#530). */
  readonly employer?: boolean;
};

let made = 0;

function operation(
  kind: OperationKind,
  bookedOn: string,
  amountMinor: number,
  isin: string | null = null,
  quantity: string | null = null,
): Operation {
  made += 1;

  return {
    kind,
    bookedOn,
    lineId: `line-${String(made).padStart(6, "0")}`,
    amountMinor,
    quantity: quantity === null ? null : Result.getOrThrow(parseDecimal(quantity)),
    isin,
  };
}

const deposit = (day: string, minor: number) => operation("deposit", day, minor);

/** A deposit the employer paid (#530): money in, none of it from the user's pocket. */
const employerDeposit = (day: string, minor: number) => ({
  ...operation("deposit", day, minor),
  employer: true,
});

const withdrawal = (day: string, minor: number) => operation("withdrawal", day, -minor);

const dividend = (day: string, isin: string, minor: number) =>
  operation("dividend", day, minor, isin);

const fee = (day: string, minor: number, isin: string | null = null) =>
  operation("fee", day, -minor, isin);

const purchase = (day: string, isin: string, units: string, minor: number) =>
  operation("purchase", day, -minor, isin, units);

const sale = (day: string, isin: string, units: string, minor: number) =>
  operation("sale", day, minor, isin, units);

/** A value of `minor`, at a price fetched on the day read. */
const valued = (minor: number, currency = "EUR"): PositionValue => ({
  value: { minor, currency },
  price: { value: "1", currency },
  day: DAY,
  origin: "fetched",
  stale: false,
});

const NO_PRICE = { none: "noPriceYet" } satisfies PositionValue;

const eur = (minor: number) => ({ minor, currency: "EUR" });

/** A position of the account, as the read gives it. */
type Held = HeldReturns & { readonly isin: string; readonly value: PositionValue };

/** What an account holds, and what the day read says of it. */
type Book = {
  readonly operations: ReadonlyArray<Operation>;
  /** Each security's value on the day read, by ISIN; one left out has no price. */
  readonly values?: ReadonlyArray<readonly [string, PositionValue]>;
  readonly day?: string;
  readonly currency?: string;
  readonly mode?: "lines" | "balance";
  readonly opening?: DayAmount;
  /** Its lines that are no operation nor transfer: interest, a bank's charge. */
  readonly lines?: ReadonlyArray<DayAmount>;
};

/** An account's facts, as its read gathers them, from its operations and its values. */
function factsOf(book: Book): AccountReturnsFacts<Held> {
  const day = book.day ?? DAY;
  const currency = book.currency ?? "EUR";
  const values = new Map(book.values ?? []);
  const opening = book.opening ?? { day, minor: 0 };
  const isins = book.operations.flatMap((each) => (each.isin === null ? [] : [each.isin]));

  const positions = [...new Set(isins)].map((isin): Held => {
    const operations = book.operations.filter((each) => each.isin === isin);
    const position = positionOf(operations);
    const value = values.get(isin) ?? NO_PRICE;

    return {
      isin,
      value,
      incomplete: position.incomplete,
      open: isOpen(position),
      returns: positionReturns({ operations, position, value, currency, day }),
    };
  });

  const lines = book.lines ?? [];
  const linesMinor = lines.reduce((sum, each) => sum + each.minor, 0);
  const cash = book.operations.reduce((sum, each) => sum + each.amountMinor, opening.minor);

  const contributions = book.operations.flatMap((each) =>
    (each.kind === "deposit" || each.kind === "withdrawal") && each.employer !== true
      ? [{ day: each.bookedOn, minor: each.amountMinor }]
      : [],
  );

  const employer = book.operations.flatMap((each) =>
    each.employer === true ? [{ day: each.bookedOn, minor: each.amountMinor }] : [],
  );

  const otherMinor = book.operations.reduce(
    (sum, each) => (each.kind === "fee" && each.isin === null ? sum + each.amountMinor : sum),
    linesMinor,
  );

  return {
    currency,
    mode: book.mode ?? "lines",
    day,
    opening,
    contributions,
    employer,
    otherMinor,
    noted: null,
    positions,
    total: accountTotal({
      currency,
      cash: { minor: cash + linesMinor, currency },
      positions: positions.filter((each) => each.open),
    }),
  };
}

const returnsOf = (book: Book) => accountReturns(factsOf(book));

/** The returns of the account's position of `isin`. */
function heldOf(book: Book, isin: string): PositionReturns {
  const found = factsOf(book).positions.find((each) => each.isin === isin);

  if (found === undefined) {
    throw new Error(`No position of ${isin}`);
  }

  return found.returns;
}

/** The rate told, or a failure that names why none was. */
function rateOf(annualised: Annualised): number {
  if ("none" in annualised) {
    throw new Error(`No rate: ${annualised.none}`);
  }

  return annualised.rate;
}

/** Figures told, or why none are. */
type Told = { readonly annualised: Annualised } | { readonly none: string };

/** The rate the figures tell, or a failure that names why none is told. */
function rateIn(figures: Told): number {
  if ("none" in figures) {
    throw new Error(`No figures: ${figures.none}`);
  }

  return rateOf(figures.annualised);
}

describe("an account's returns", () => {
  test("of a single deposit: its gain, and 10 % a year when it is worth 10 % more", () => {
    const returns = returnsOf({
      operations: [deposit("2025-01-01", 100_000), purchase("2025-01-01", WORLD, "10", 100_000)],
      values: [[WORLD, valued(110_000)]],
    });

    expect(returns).toMatchObject({
      contributed: eur(100_000),
      byYear: [{ year: "2025", amount: eur(100_000) }],
      figures: {
        gain: { total: eur(10_000), percent: 0.1, realised: eur(0), latent: eur(10_000) },
      },
    });

    expect(rateIn(returns.figures)).toBeCloseTo(0.1, 9);
  });

  test("of regular deposits: each in its year, weighed by the time it was in", () => {
    // 1,000 a year for two years at 10 %: 1,000 × 1.1² + 1,000 × 1.1 = 2,310.
    const returns = returnsOf({
      operations: [
        deposit("2025-01-01", 100_000),
        purchase("2025-01-01", WORLD, "10", 100_000),
        deposit("2026-01-01", 100_000),
        purchase("2026-01-01", WORLD, "10", 100_000),
      ],
      values: [[WORLD, valued(231_000)]],
      day: "2027-01-01",
    });

    expect(returns).toMatchObject({
      contributed: eur(200_000),
      byYear: [
        { year: "2025", amount: eur(100_000) },
        { year: "2026", amount: eur(100_000) },
      ],
      figures: {
        gain: { total: eur(31_000), percent: 0.155, realised: eur(0), latent: eur(31_000) },
      },
    });

    expect(rateIn(returns.figures)).toBeCloseTo(0.1, 9);
  });

  test("of a withdrawal: it comes off the contributions, the sale before it realises", () => {
    // 20 units for 2,000; 10 sold for 1,100 and taken back a year later; 1,210 left a year after.
    const returns = returnsOf({
      operations: [
        deposit("2025-01-01", 200_000),
        purchase("2025-01-01", WORLD, "20", 200_000),
        sale("2026-01-01", WORLD, "10", 110_000),
        withdrawal("2026-01-01", 110_000),
      ],
      values: [[WORLD, valued(121_000)]],
      day: "2027-01-01",
    });

    expect(returns).toMatchObject({
      contributed: eur(90_000),
      byYear: [
        { year: "2025", amount: eur(200_000) },
        { year: "2026", amount: eur(-110_000) },
      ],
      figures: { gain: { total: eur(31_000), realised: eur(10_000), latent: eur(21_000) } },
    });

    expect("none" in returns.figures ? null : returns.figures.gain.percent).toBeCloseTo(31 / 90);
    expect(rateIn(returns.figures)).toBeCloseTo(0.1, 9);
  });

  test("of a dividend: a realised gain of the account, and of its position", () => {
    const book: Book = {
      operations: [
        deposit("2025-01-01", 100_000),
        purchase("2025-01-01", WORLD, "10", 100_000),
        dividend("2026-01-01", WORLD, 10_000),
      ],
      values: [[WORLD, valued(100_000)]],
    };

    const returns = returnsOf(book);
    const position = heldOf(book, WORLD);

    expect(returns).toMatchObject({
      contributed: eur(100_000),
      figures: {
        gain: { total: eur(10_000), percent: 0.1, realised: eur(10_000), latent: eur(0) },
      },
    });

    expect(rateIn(returns.figures)).toBeCloseTo(0.1, 9);

    // What it paid in comes off what the position took from the cash.
    expect(position).toMatchObject({
      invested: eur(90_000),
      figures: { gain: { total: eur(10_000), realised: eur(10_000), latent: eur(0) } },
    });

    expect(rateIn(position.figures)).toBeCloseTo(0.1, 9);
  });

  test("of fees: those of a purchase are its cost, a custody fee is realised", () => {
    // 10 units at 99.00 with 10.00 of fees; a custody fee of 10.00; the units worth 1,120.00.
    const book: Book = {
      operations: [
        deposit("2025-01-01", 100_000),
        purchase("2025-01-01", WORLD, "10", 100_000),
        fee("2025-07-01", 1000),
      ],
      values: [[WORLD, valued(112_000)]],
    };

    const returns = returnsOf(book);
    const position = heldOf(book, WORLD);

    expect(returns).toMatchObject({
      contributed: eur(100_000),
      figures: {
        gain: { total: eur(11_000), percent: 0.11, realised: eur(-1000), latent: eur(12_000) },
      },
    });

    expect(rateIn(returns.figures)).toBeCloseTo(0.11, 9);

    expect(position).toMatchObject({
      invested: eur(100_000),
      figures: {
        gain: { total: eur(12_000), percent: 0.12, realised: eur(0), latent: eur(12_000) },
      },
    });

    expect(rateIn(position.figures)).toBeCloseTo(0.12, 9);
  });

  test("of interest: a line that is no operation nor transfer is a realised gain", () => {
    const returns = returnsOf({
      operations: [deposit("2025-01-01", 100_000), purchase("2025-01-01", WORLD, "10", 100_000)],
      lines: [{ day: "2025-12-31", minor: 1200 }],
      values: [[WORLD, valued(110_000)]],
    });

    expect(returns).toMatchObject({
      contributed: eur(100_000),
      figures: {
        gain: { total: eur(11_200), percent: 0.112, realised: eur(1200), latent: eur(10_000) },
      },
    });
  });

  test("of a loss: a gain and a return below zero", () => {
    const returns = returnsOf({
      operations: [deposit("2025-01-01", 100_000), purchase("2025-01-01", WORLD, "10", 100_000)],
      values: [[WORLD, valued(90_000)]],
    });

    expect(returns.figures).toMatchObject({
      gain: { total: eur(-10_000), percent: -0.1, realised: eur(0), latent: eur(-10_000) },
    });

    expect(rateIn(returns.figures)).toBeCloseTo(-0.1, 9);
  });

  test("count an employer's deposits apart, the gain and the return measured against both", () => {
    // #530's example: 126.00 a quarter from the employer, 100.00 of the user's own, all invested,
    // worth 630.00 a year after the first deposit.
    const returns = returnsOf({
      day: "2028-01-01",
      operations: [
        employerDeposit("2027-01-01", 12_600),
        deposit("2027-01-01", 10_000),
        purchase("2027-01-01", WORLD, "2", 22_600),
        employerDeposit("2027-04-01", 12_600),
        purchase("2027-04-01", WORLD, "1", 12_600),
        employerDeposit("2027-07-01", 12_600),
        purchase("2027-07-01", WORLD, "1", 12_600),
        employerDeposit("2027-10-01", 12_600),
        purchase("2027-10-01", WORLD, "1", 12_600),
      ],
      values: [[WORLD, valued(63_000)]],
    });

    expect(returns).toMatchObject({
      contributed: eur(10_000),
      employer: eur(50_400),
      byYear: [{ year: "2027", amount: eur(10_000) }],
      figures: {
        gain: { total: eur(2600), percent: 2600 / 60_400, realised: eur(0), latent: eur(2600) },
      },
    });

    // Every deposit is paid in, the employer's as the user's.
    expect("none" in returns.figures ? [] : returns.figures.flows).toEqual([
      { day: "2027-01-01", minor: -10_000 },
      { day: "2027-01-01", minor: -12_600 },
      { day: "2027-04-01", minor: -12_600 },
      { day: "2027-07-01", minor: -12_600 },
      { day: "2027-10-01", minor: -12_600 },
      { day: "2028-01-01", minor: 63_000 },
    ]);

    expect(overallReturns([{ currency: "EUR", returns }])).toMatchObject([
      { contributed: eur(10_000), employer: eur(50_400), gain: { percent: 2600 / 60_400 } },
    ]);
  });

  test("count the opening balance as money in on its day", () => {
    const returns = returnsOf({
      operations: [purchase("2025-01-01", WORLD, "10", 100_000)],
      values: [[WORLD, valued(110_000)]],
      opening: { day: "2025-01-01", minor: 100_000 },
    });

    expect(returns).toMatchObject({
      contributed: eur(100_000),
      byYear: [{ year: "2025", amount: eur(100_000) }],
      figures: { gain: { total: eur(10_000) } },
    });

    expect(rateIn(returns.figures)).toBeCloseTo(0.1, 9);
  });

  test("give no percent when nothing net was put in", () => {
    const returns = returnsOf({
      operations: [
        deposit("2025-01-01", 100_000),
        purchase("2025-01-01", WORLD, "10", 100_000),
        sale("2025-06-02", WORLD, "10", 150_000),
        withdrawal("2025-06-03", 150_000),
      ],
    });

    expect(returns).toMatchObject({
      contributed: eur(-50_000),
      figures: {
        gain: { total: eur(50_000), percent: null, realised: eur(50_000), latent: eur(0) },
        // Emptied after 153 days and read months later: its value of nothing is no flow.
        annualised: { none: "tooShort", from: "2025-01-01", to: "2025-06-03" },
      },
    });
  });

  test("of an account emptied after 153 days: not annualised, nor is its position", () => {
    const book: Book = {
      operations: [
        deposit("2025-01-01", 100_000),
        purchase("2025-01-01", WORLD, "10", 100_000),
        sale("2025-06-03", WORLD, "10", 110_000),
        withdrawal("2025-06-03", 110_000),
      ],
      day: "2026-06-01",
    };

    const short = { none: "tooShort", from: "2025-01-01", to: "2025-06-03" };

    expect(returnsOf(book).figures).toMatchObject({
      gain: { total: eur(10_000), realised: eur(10_000) },
      annualised: short,
    });

    expect(heldOf(book, WORLD).figures).toMatchObject({ annualised: short });
  });

  test("are not annualised over less than a year, and say from when", () => {
    const returns = returnsOf({
      operations: [deposit("2025-06-01", 100_000), purchase("2025-06-01", WORLD, "10", 100_000)],
      values: [[WORLD, valued(105_000)]],
    });

    expect(returns.figures).toMatchObject({
      gain: { total: eur(5000) },
      annualised: { none: "tooShort", from: "2025-06-01", to: DAY },
    });
  });

  test("are not told without a value, and say which position keeps them from one", () => {
    const book: Book = {
      operations: [
        deposit("2025-01-01", 100_000),
        purchase("2025-01-01", WORLD, "5", 50_000),
        purchase("2025-01-01", BONDS, "5", 25_000),
        purchase("2025-01-01", TECH, "5", 25_000),
      ],
      values: [
        [WORLD, valued(55_000)],
        [TECH, valued(30_000, "USD")],
      ],
    };

    const facts = factsOf(book);
    const returns = accountReturns(facts);
    const [bonds, tech] = facts.positions.filter((each) => each.isin !== WORLD);

    const none = {
      none: "noValue",
      missing: [
        { position: bonds, reason: "noPrice" },
        { position: tech, reason: "otherCurrency", currency: "USD" },
      ],
    };

    expect(returns).toMatchObject({ contributed: eur(100_000), figures: none });
    expect(heldOf(book, BONDS).figures).toEqual({ none: "noPrice" });
    expect(heldOf(book, TECH).figures).toEqual({ none: "otherCurrency", currency: "USD" });
  });

  test("are not told when a position misses its earlier operations", () => {
    const book: Book = {
      operations: [deposit("2025-01-01", 100_000), sale("2025-03-02", WORLD, "10", 120_000)],
      values: [[WORLD, valued(0)]],
    };

    const facts = factsOf(book);
    const none = { none: "incomplete", positions: facts.positions };

    expect(accountReturns(facts).figures).toEqual(none);
    expect(heldOf(book, WORLD).figures).toEqual({ none: "incomplete" });
  });
});

/** What an account kept by its balance holds: its transfers, its noted balance, its opening. */
type Kept = {
  /** Its transfers' sides, money in positive, by day. */
  readonly transfers: ReadonlyArray<DayAmount>;
  /** Its latest balance noted by the day read, or none yet. */
  readonly noted: DayAmount | null;
  readonly opening?: DayAmount;
  readonly day?: string;
};

/**
 * An account kept by its balance, as its read gathers it: no position, and each noted balance's
 * movement among its other lines (the noted balance less the one before and the transfers between).
 */
function keptFacts(kept: Kept): AccountReturnsFacts<Held> {
  const day = kept.day ?? "2026-11-15";
  const opening = kept.opening ?? { day, minor: 0 };
  const balance = kept.noted?.minor ?? opening.minor;
  const cash = { minor: balance, currency: "EUR" };
  const transferred = kept.transfers.reduce((sum, each) => sum + each.minor, opening.minor);

  return {
    currency: "EUR",
    mode: "balance",
    day,
    opening,
    contributions: kept.transfers,
    employer: [],
    otherMinor: kept.noted === null ? 0 : kept.noted.minor - transferred,
    noted: kept.noted,
    positions: [],
    total: accountTotal({ currency: "EUR", cash, positions: [] }),
  };
}

/** A transfer of `minor` in on the first of each month, `months` of them from `from`'s month. */
function monthly(from: string, months: number, minor: number): ReadonlyArray<DayAmount> {
  const [year = 0, month = 1] = from.split("-").map(Number);

  return Array.from({ length: months }, (_, index) => {
    const at = year * 12 + (month - 1) + index;
    const shown = String((at % 12) + 1).padStart(2, "0");

    return { day: `${Math.floor(at / 12)}-${shown}-01`, minor };
  });
}

describe("an account kept by its balance", () => {
  test("#370's example: its transfers in, its last noted balance, 9.42 % a year", () => {
    // 24 transfers of 100.00 EUR from 1 January 2024, 2,640.00 EUR noted on 1 January 2026: 2,400.00
    // EUR put in, 240.00 EUR of gain, 10 % of it. The rate solves Σ −100 × (1 + r)^(−tᵢ) + 2,640 ×
    // (1 + r)^(−731 / 365) = 0, an XIRR computed apart: 9.4170 %.
    const returns = accountReturns(
      keptFacts({
        transfers: monthly("2024-01", 24, 10_000),
        noted: { day: "2026-01-01", minor: 264_000 },
        opening: { day: "2024-01-01", minor: 0 },
      }),
    );

    expect(returns).toMatchObject({
      contributed: eur(240_000),
      byYear: [
        { year: "2024", amount: eur(120_000) },
        { year: "2025", amount: eur(120_000) },
      ],
      figures: {
        gain: { total: eur(24_000), percent: 0.1, realised: null, latent: null },
        valuedOn: "2026-01-01",
      },
    });

    expect(rateIn(returns.figures)).toBeCloseTo(0.0942, 4);
  });

  test("of one transfer, worth 10 % more a year later: 10 % a year", () => {
    const returns = accountReturns(
      keptFacts({
        transfers: [{ day: "2025-01-01", minor: 100_000 }],
        noted: { day: "2026-01-01", minor: 110_000 },
      }),
    );

    expect(returns).toMatchObject({
      contributed: eur(100_000),
      figures: { gain: { total: eur(10_000), percent: 0.1 } },
    });

    expect(rateIn(returns.figures)).toBeCloseTo(0.1, 10);
  });

  test("counts its opening balance as put in on its day", () => {
    const returns = accountReturns(
      keptFacts({
        transfers: [],
        opening: { day: "2025-01-01", minor: 50_000 },
        noted: { day: "2026-01-01", minor: 55_000 },
      }),
    );

    expect(returns).toMatchObject({
      contributed: eur(50_000),
      figures: { gain: { total: eur(5000), percent: 0.1 } },
    });

    expect(rateIn(returns.figures)).toBeCloseTo(0.1, 10);
  });

  test("counts an opening dated after its noted balance on that balance's day", () => {
    // Opened on 2026-03-01 by its settings, 10,500.00 EUR noted on 2025-11-30: the 10,000.00 EUR it
    // opened with were in that balance, so they count on its day, in its year.
    const returns = accountReturns(
      keptFacts({
        transfers: [],
        opening: { day: "2026-03-01", minor: 1_000_000 },
        noted: { day: "2025-11-30", minor: 1_050_000 },
      }),
    );

    expect(returns).toMatchObject({
      contributed: eur(1_000_000),
      byYear: [{ year: "2025", amount: eur(1_000_000) }],
      figures: { gain: { total: eur(50_000), percent: 0.05 }, valuedOn: "2025-11-30" },
    });
  });

  test("takes a transfer out off what was put in", () => {
    // 1,000.00 EUR in, 200.00 EUR out half a year later, 880.00 EUR noted a year after the first:
    // 800.00 EUR put in, 80.00 EUR of gain, 10 % of it, and 8.8706 % a year (an XIRR computed apart).
    const returns = accountReturns(
      keptFacts({
        transfers: [
          { day: "2025-01-01", minor: 100_000 },
          { day: "2025-07-02", minor: -20_000 },
        ],
        noted: { day: "2026-01-01", minor: 88_000 },
      }),
    );

    expect(returns).toMatchObject({
      contributed: eur(80_000),
      figures: { gain: { total: eur(8000), percent: 0.1 } },
    });

    expect(rateIn(returns.figures)).toBeCloseTo(0.0887, 4);
  });

  test("tells a loss", () => {
    const returns = accountReturns(
      keptFacts({
        transfers: [{ day: "2025-01-01", minor: 100_000 }],
        noted: { day: "2026-01-01", minor: 90_000 },
      }),
    );

    expect(returns).toMatchObject({ figures: { gain: { total: eur(-10_000), percent: -0.1 } } });
    expect(rateIn(returns.figures)).toBeCloseTo(-0.1, 10);
  });

  test("reads its figures on the day of its last noted balance, a later transfer not yet in it", () => {
    // 100.00 EUR in on 1 February 2026, after the balance noted on 1 January: the balance does not
    // hold it yet, so neither what was put in nor the gain counts it until the next balance.
    const returns = accountReturns(
      keptFacts({
        transfers: [
          { day: "2025-01-01", minor: 100_000 },
          { day: "2026-02-01", minor: 10_000 },
        ],
        noted: { day: "2026-01-01", minor: 110_000 },
      }),
    );

    expect(returns).toMatchObject({
      contributed: eur(100_000),
      byYear: [{ year: "2025", amount: eur(100_000) }],
      figures: { gain: { total: eur(10_000), percent: 0.1 }, valuedOn: "2026-01-01" },
    });

    expect(rateIn(returns.figures)).toBeCloseTo(0.1, 10);
  });

  test("tells no gain nor return before a balance is noted, and gives what was put in", () => {
    const returns = accountReturns(
      keptFacts({ transfers: monthly("2026-01", 3, 10_000), noted: null }),
    );

    expect(returns).toEqual({
      contributed: eur(30_000),
      employer: eur(0),
      byYear: [{ year: "2026", amount: eur(30_000) }],
      figures: { none: "noBalance" },
    });
  });

  test("tells its gain over less than a year, and no annualised return", () => {
    const returns = accountReturns(
      keptFacts({
        transfers: [{ day: "2025-06-01", minor: 100_000 }],
        noted: { day: "2025-12-01", minor: 105_000 },
      }),
    );

    expect(returns.figures).toMatchObject({
      gain: { total: eur(5000), percent: 0.05 },
      annualised: { none: "tooShort", from: "2025-06-01", to: "2025-12-01" },
    });
  });

  test("leaves the parts of the gain of all accounts untold when one cannot split its own", () => {
    // A PEA kept by its lines (100.00 EUR of latent gain) beside one kept by its balance (50.00 EUR
    // of gain, its parts unknown): 150.00 EUR of gain over both, its parts unknown.
    const lines = factsOf({
      operations: [deposit("2025-01-01", 100_000), purchase("2025-01-01", WORLD, "10", 100_000)],
      values: [[WORLD, valued(110_000)]],
    });

    const kept = keptFacts({
      transfers: [{ day: "2025-01-01", minor: 50_000 }],
      noted: { day: "2026-01-01", minor: 55_000 },
    });

    const [overall] = overallReturns(
      [lines, kept].map((facts) => ({ currency: "EUR", returns: accountReturns(facts) })),
    );

    expect(overall).toMatchObject({
      contributed: eur(150_000),
      gain: { total: eur(15_000), percent: 0.1, realised: null, latent: null },
    });
  });
});

describe("a position's returns", () => {
  test("once it is closed, are what it realised, whatever its price", () => {
    const position = heldOf(
      {
        operations: [
          deposit("2025-01-01", 100_000),
          purchase("2025-01-01", WORLD, "10", 100_000),
          sale("2026-01-01", WORLD, "10", 110_000),
        ],
      },
      WORLD,
    );

    expect(position).toMatchObject({
      invested: eur(-10_000),
      figures: {
        gain: { total: eur(10_000), percent: null, realised: eur(10_000), latent: eur(0) },
      },
    });

    expect(rateIn(position.figures)).toBeCloseTo(0.1, 9);
  });
});

/** An account named for the returns over all accounts. */
const named = (name: string, book: Book) => ({
  name,
  currency: book.currency ?? "EUR",
  returns: returnsOf(book),
});

describe("the returns over all accounts", () => {
  test("add up each currency's accounts, weigh their flows, name those left out", () => {
    const pea = named("PEA", {
      operations: [deposit("2025-01-01", 100_000), purchase("2025-01-01", WORLD, "10", 100_000)],
      values: [[WORLD, valued(110_000)]],
    });

    const securities = named("Securities account", {
      operations: [deposit("2025-01-01", 50_000), purchase("2025-01-01", BONDS, "10", 50_000)],
      values: [[BONDS, valued(55_000)]],
    });

    const unpriced = named("Life insurance", {
      operations: [deposit("2025-01-01", 50_000), purchase("2025-01-01", TECH, "10", 50_000)],
    });

    const dollars = named("Broker in dollars", {
      operations: [deposit("2025-01-01", 20_000), purchase("2025-01-01", TECH, "10", 20_000)],
      values: [[TECH, valued(18_000, "USD")]],
      currency: "USD",
    });

    const overall = overallReturns([pea, unpriced, dollars, securities]);

    expect(overall).toMatchObject([
      {
        currency: "EUR",
        accounts: [pea, securities],
        leftOut: [unpriced],
        contributed: eur(150_000),
        gain: { total: eur(15_000), percent: 0.1, realised: eur(0), latent: eur(15_000) },
      },
      {
        currency: "USD",
        accounts: [dollars],
        leftOut: [],
        contributed: { minor: 20_000, currency: "USD" },
        gain: { total: { minor: -2000, currency: "USD" }, percent: -0.1 },
      },
    ]);

    expect(rateOf(overall[0]?.annualised ?? { none: "nothingPaidIn" })).toBeCloseTo(0.1, 9);
    expect(rateOf(overall[1]?.annualised ?? { none: "nothingPaidIn" })).toBeCloseTo(-0.1, 9);
  });

  test("tell nothing of a currency none of whose accounts has a gain", () => {
    const unpriced = {
      currency: "EUR",
      returns: returnsOf({ operations: [purchase("2025-01-01", TECH, "10", 50_000)] }),
    };

    expect(overallReturns([unpriced])).toEqual([]);
  });
});

const KINDS = ["deposit", "withdrawal", "purchase", "sale", "dividend", "fee"] as const;
const ISINS = [WORLD, BONDS, TECH];

/** What happens on each day: a kind, one of three securities, units and an amount. */
const steps = fc.array(
  fc.tuple(
    fc.constantFrom(...KINDS),
    fc.integer({ min: 0, max: 2 }),
    fc.integer({ min: 1, max: 100 }),
    fc.integer({ min: 1, max: 1_000_000 }),
  ),
  { maxLength: 40 },
);

/** The operations the steps make, one a day, never selling more than is held. */
function operationsOf(
  each: ReadonlyArray<readonly [OperationKind, number, number, number]>,
): ReadonlyArray<Operation> {
  const held = new Map<string, number>();

  return each.flatMap(([kind, which, units, minor], index): ReadonlyArray<Operation> => {
    const day = addDays("2024-01-01", index);
    const isin = ISINS[which] ?? WORLD;
    const before = held.get(isin) ?? 0;

    if (kind === "purchase") {
      held.set(isin, before + units);

      return [purchase(day, isin, String(units), minor)];
    }

    if (kind === "sale") {
      const sold = Math.min(units, before);

      held.set(isin, before - sold);

      return sold === 0 ? [] : [sale(day, isin, String(sold), minor)];
    }

    if (kind === "deposit" || kind === "withdrawal") {
      return [kind === "deposit" ? deposit(day, minor) : withdrawal(day, minor)];
    }

    if (kind === "dividend") {
      return [dividend(day, isin, minor)];
    }

    return [fee(day, minor, which === 0 ? null : isin)];
  });
}

describe("an account's returns, whatever its operations", () => {
  test("add up: the value less the net contributions, its realised and latent parts", () => {
    const worths = fc.array(fc.integer({ min: 0, max: 100_000_000 }), {
      minLength: 3,
      maxLength: 3,
    });

    const openings = fc.integer({ min: 0, max: 1_000_000 });
    const interests = fc.array(fc.integer({ min: -100_000, max: 100_000 }), { maxLength: 5 });

    fc.assert(
      fc.property(steps, worths, openings, interests, (each, worth, opening, interest) => {
        const facts = factsOf({
          operations: operationsOf(each),
          values: ISINS.map((isin, index) => [isin, valued(worth[index] ?? 0)] as const),
          opening: { day: "2024-01-01", minor: opening },
          lines: interest.map((minor) => ({ day: "2024-06-01", minor })),
        });

        const { contributed, figures } = accountReturns(facts);

        if ("none" in figures || "missing" in facts.total) {
          throw new Error("Every position is valued and complete: the gain is told.");
        }

        const { gain } = figures;

        if (gain.realised === null || gain.latent === null) {
          throw new Error("An account kept by its lines splits its gain into parts.");
        }

        expect(gain.total.minor).toBe(facts.total.withCash.minor - contributed.minor);
        expect(gain.realised.minor + gain.latent.minor).toBe(gain.total.minor);
      }),
    );
  });
});
