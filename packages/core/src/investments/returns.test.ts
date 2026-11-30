import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";

import { addDays } from "../balances";
import { MIN_ANNUALISED_DAYS, annualisedReturn } from "./returns";
import type { Flow } from "./returns";

// The annualised money-weighted return (#252; docs/data-model.md, v0.6, "Gain and return"): the
// yearly rate that makes every flow, each on its day, worth nothing together (an XIRR, Actual/365).
// Each case below is computed by hand; every amount is invented.

const flow = (day: string, minor: number): Flow => ({ day, minor });

/** The rate the flows give, or a failure that names why none was found. */
function rateOf(flows: ReadonlyArray<Flow>): number {
  const annualised = annualisedReturn(flows);

  if ("none" in annualised) {
    throw new Error(`No rate: ${annualised.none}`);
  }

  return annualised.rate;
}

describe("the annualised return", () => {
  test("of a single deposit worth 10 % more a year later is 10 %", () => {
    const rate = rateOf([flow("2025-01-01", -100_000), flow("2026-01-01", 110_000)]);

    expect(rate).toBeCloseTo(0.1, 9);
  });

  test("of regular deposits weighs each by the time it was invested", () => {
    // 1,000 a year for two years at 10 %: 1,000 × 1.1² + 1,000 × 1.1 = 2,310.
    const rate = rateOf([
      flow("2025-01-01", -100_000),
      flow("2026-01-01", -100_000),
      flow("2027-01-01", 231_000),
    ]);

    expect(rate).toBeCloseTo(0.1, 9);
  });

  test("counts a withdrawal as money taken back on its day", () => {
    // 2,000 in, 1,100 back a year later, 1,210 left a year after: 2,000 × 1.1² − 1,100 × 1.1.
    const rate = rateOf([
      flow("2025-01-01", -200_000),
      flow("2026-01-01", 110_000),
      flow("2027-01-01", 121_000),
    ]);

    expect(rate).toBeCloseTo(0.1, 9);
  });

  test("of a loss is below zero", () => {
    const rate = rateOf([flow("2025-01-01", -100_000), flow("2026-01-01", 90_000)]);

    expect(rate).toBeCloseTo(-0.1, 9);
  });

  test("is nothing when the value is what was paid in", () => {
    const rate = rateOf([flow("2025-01-01", -100_000), flow("2026-01-01", 100_000)]);

    expect(rate).toBeCloseTo(0, 9);
  });

  test("is -100 % when nothing is left of what was paid in", () => {
    const lost = annualisedReturn([flow("2025-01-01", -100_000), flow("2026-01-01", 0)]);

    expect(lost).toEqual({ rate: -1 });
  });

  test("adds up the flows of one day, given in any order", () => {
    const rate = rateOf([
      flow("2026-01-01", 110_000),
      flow("2025-01-01", -60_000),
      flow("2025-01-01", -40_000),
    ]);

    expect(rate).toBeCloseTo(0.1, 9);
  });

  test("is not annualised over less than a year, and says from when to when", () => {
    const short = annualisedReturn([flow("2026-06-01", -100_000), flow("2026-11-30", 105_000)]);

    expect(MIN_ANNUALISED_DAYS).toBe(365);
    expect(short).toEqual({ none: "tooShort", from: "2026-06-01", to: "2026-11-30" });

    // 364 days are not a year; 365 are.
    const almost = annualisedReturn([flow("2025-01-01", -100_000), flow("2025-12-31", 110_000)]);

    expect(almost).toEqual({ none: "tooShort", from: "2025-01-01", to: "2025-12-31" });
    expect(rateOf([flow("2025-01-01", -100_000), flow("2026-01-01", 110_000)])).toBeGreaterThan(0);
  });

  test("spans the days money was held: a value of nothing on the day read is no flow", () => {
    // Emptied after 153 days, read a year later: still 153 days.
    const emptied = annualisedReturn([
      flow("2025-01-01", -100_000),
      flow("2025-06-03", 110_000),
      flow("2026-06-01", 0),
    ]);

    expect(emptied).toEqual({ none: "tooShort", from: "2025-01-01", to: "2025-06-03" });
  });

  test("needs something paid in", () => {
    const none = annualisedReturn([flow("2025-01-01", 0), flow("2026-01-01", 110_000)]);

    expect(annualisedReturn([])).toEqual({ none: "nothingPaidIn" });
    expect(none).toEqual({ none: "nothingPaidIn" });
  });

  test("is not told when the flows have two rates", () => {
    // −100, +230, −132 a year apart are worth nothing at 10 % and at 20 % alike.
    const two = annualisedReturn([
      flow("2025-01-01", -10_000),
      flow("2026-01-01", 23_000),
      flow("2027-01-01", -13_200),
    ]);

    expect(two).toEqual({ none: "noSingleRate" });
  });

  test("is not told when two rates lie close together", () => {
    // Worth nothing at about 10.6 % and at about 11.4 %: closer than the coarse grid's step.
    const close = annualisedReturn([
      flow("2025-01-01", -8117),
      flow("2026-01-01", 18_019),
      flow("2027-01-01", -10_000),
    ]);

    expect(close).toEqual({ none: "noSingleRate" });
  });

  test("is not told when two rates hide between two steps of a coarse grid", () => {
    // Worth nothing at 0 %, about 10.99 % and about 15.01 %: the review's case.
    const three = annualisedReturn([
      flow("2025-01-01", -78_342),
      flow("2026-01-01", 255_392),
      flow("2027-01-01", -277_050),
      flow("2028-01-01", 100_000),
    ]);

    expect(three).toEqual({ none: "noSingleRate" });
  });
});

/** Deposits of 1.00 to 100,000.00, each on one of the 400 days after the first. */
const deposits = fc.array(
  fc.tuple(fc.integer({ min: 0, max: 400 }), fc.integer({ min: 100, max: 10_000_000 })),
  { minLength: 1, maxLength: 30 },
);

/** What the flows are worth on their first day at `rate`, over what went through them. */
function discounted(flows: ReadonlyArray<Flow>, rate: number): number {
  const [first] = flows.toSorted((a, b) => a.day.localeCompare(b.day));
  const start = Date.parse(`${first?.day ?? ""}T00:00:00Z`);

  const worth = flows.reduce((sum, each) => {
    const years = (Date.parse(`${each.day}T00:00:00Z`) - start) / 86_400_000 / 365;

    return sum + each.minor * (1 + rate) ** -years;
  }, 0);

  return worth / flows.reduce((sum, each) => sum + Math.abs(each.minor), 0);
}

describe("the annualised return, whatever the deposits", () => {
  test("of one deposit is its growth raised to a year", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 100, max: 10_000_000 }),
        fc.integer({ min: 365, max: 3650 }),
        fc.double({ min: 0.5, max: 2, noNaN: true }),
        (paid, days, growth) => {
          const worth = Math.round(paid * growth);
          const end = addDays("2020-01-01", days);
          const rate = rateOf([flow("2020-01-01", -paid), flow(end, worth)]);

          expect(rate).toBeCloseTo((worth / paid) ** (365 / days) - 1, 6);
        },
      ),
    );
  });

  test("makes the flows worth nothing together, and is above zero only on a gain", () => {
    fc.assert(
      fc.property(deposits, fc.double({ min: 0.5, max: 2, noNaN: true }), (each, growth) => {
        const paid = each.map(([day, minor]) => flow(addDays("2020-01-01", day), -minor));
        const total = each.reduce((sum, [, minor]) => sum + minor, 100);
        const worth = Math.round(total * growth);
        const flows = [flow("2020-01-01", -100), ...paid, flow("2021-06-01", worth)];
        const rate = rateOf(flows);
        const gain = worth - total;

        expect(Math.abs(discounted(flows, rate))).toBeLessThan(1e-9);
        // A gain or a loss of a thousandth or more: the rate has its sign.
        expect(Math.abs(gain) * 1000 < total || Math.sign(rate) === Math.sign(gain)).toBe(true);
      }),
    );
  });
});
