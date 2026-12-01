import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";

import { debtOf } from "./subjects";

const eur = (minor: number) => ({ minor, currency: "EUR" });
const usd = (minor: number) => ({ minor, currency: "USD" });
const loan = (balance: { minor: number; currency: string }) => ({ balance });

describe("what is owed on a subject and what its owner owns in it (#295)", () => {
  test("adds what every loan owes: a home loan and a zero-rate loan for one flat", () => {
    expect(debtOf(eur(15_000_000), [loan(eur(-9_800_000)), loan(eur(-1_200_000))])).toEqual({
      owed: [eur(11_000_000)],
      owned: [eur(4_000_000)],
    });
  });

  test("is its value less what its one loan still owes (#286)", () => {
    expect(debtOf(eur(25_000_000), [loan(eur(-11_959_200))])).toEqual({
      owed: [eur(11_959_200)],
      owned: [eur(13_040_800)],
    });
  });

  test("owns its value whole without a loan, and owns nothing without a value", () => {
    expect(debtOf(eur(25_000_000), [])).toEqual({ owed: [], owned: [eur(25_000_000)] });
    expect(debtOf(null, [loan(eur(-11_959_200))])).toEqual({
      owed: [eur(11_959_200)],
      owned: [],
    });
    expect(debtOf(null, [])).toEqual({ owed: [], owned: [] });
  });

  test("gives a loan in another currency apart, never converted, the value's currency first", () => {
    const loans = [loan(usd(-500_000)), loan(eur(-9_800_000)), loan(eur(-1_200_000))];

    expect(debtOf(eur(15_000_000), loans)).toEqual({
      owed: [eur(11_000_000), usd(500_000)],
      owned: [eur(4_000_000), usd(-500_000)],
    });
  });

  test("owed and owned add up to the value in each currency, whatever the loans", () => {
    const currency = fc.constantFrom("EUR", "USD", "CHF");
    const values = fc.integer({ min: 0, max: 500_000_000 });

    const loans = fc.array(
      fc.record({
        balance: fc.record({ minor: fc.integer({ min: -100_000_000, max: 0 }), currency }),
      }),
      { maxLength: 6 },
    );

    fc.assert(
      fc.property(values, currency, loans, (minor, code, list) => {
        const { owed, owned } = debtOf({ minor, currency: code }, list);

        expect(owned[0]?.currency).toBe(code);

        for (const each of owned) {
          const value = each.currency === code ? minor : 0;
          const debt = owed.find((one) => one.currency === each.currency)?.minor ?? 0;

          expect(each.minor + debt).toBe(value);
        }

        expect(owed.reduce((sum, each) => sum + each.minor, 0)).toBe(
          list.reduce((sum, each) => sum - each.balance.minor, 0),
        );
      }),
    );
  });
});
