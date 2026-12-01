import { describe, expect, test } from "vite-plus/test";

import { allRestricted, bankSides } from "./bank-groups";

const eur = (minor: number) => ({ minor, currency: "EUR" });
const usd = (minor: number) => ({ minor, currency: "USD" });

describe("bankSides", () => {
  test("says what a bank holds and what it is owed, each per currency, when it does both", () => {
    expect(
      bankSides([
        { group: "available", balance: eur(79_870) },
        { group: "invested", balance: eur(20_000) },
        { group: "available", balance: usd(1500) },
        { group: "owed", balance: eur(-4_230_000) },
      ]),
    ).toEqual({ held: [eur(99_870), usd(1500)], owed: [eur(-4_230_000)] });
  });

  test("says nothing of a bank that only holds money, or only lends it", () => {
    expect(bankSides([{ group: "available", balance: eur(100) }])).toBeUndefined();
    expect(bankSides([{ group: "owed", balance: eur(-100) }])).toBeUndefined();
    expect(bankSides([])).toBeUndefined();
  });
});

describe("allRestricted", () => {
  test("is true only when every account of the bank is of restricted use", () => {
    expect(allRestricted([{ group: "restricted", balance: eur(12_600) }])).toBe(true);
    expect(
      allRestricted([
        { group: "restricted", balance: eur(12_600) },
        { group: "available", balance: eur(100) },
      ]),
    ).toBe(false);
    expect(allRestricted([])).toBe(false);
  });
});
