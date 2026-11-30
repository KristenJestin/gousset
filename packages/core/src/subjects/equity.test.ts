import { describe, expect, test } from "vite-plus/test";

import { equityOf } from "./subjects";

const eur = (minor: number) => ({ minor, currency: "EUR" });

describe("a subject's equity (#286)", () => {
  test("is its value less what its loan still owes", () => {
    expect(equityOf(eur(25_000_000), { balance: eur(-11_959_200) })).toEqual(eur(13_040_800));
  });

  test("is its value alone without a loan, and nothing without a value", () => {
    expect(equityOf(eur(25_000_000), null)).toEqual(eur(25_000_000));
    expect(equityOf(null, { balance: eur(-11_959_200) })).toBeNull();
  });

  test("is not given with a loan in another currency, never converted", () => {
    expect(equityOf(eur(25_000_000), { balance: { minor: -100, currency: "CHF" } })).toBeNull();
  });
});
