import { describe, expect, test } from "vite-plus/test";

import { bankChoices, bankKey } from "./bank-choices";

const BANKS = [
  { name: "Northbank" },
  { name: "Riverside Bank" },
  { name: "Harbor Broker" },
  { name: "Société Générique" },
];

/** What the list shows, in order: a bank by its name, a creation as `+name`. */
function shown(typed: string, banks: ReadonlyArray<{ name: string }> = BANKS) {
  return bankChoices(banks, typed).map((choice) =>
    choice.kind === "create" ? `+${choice.name}` : choice.bank.name,
  );
}

describe("bankKey", () => {
  test("ignores case, accents and extra spaces", () => {
    expect(bankKey("  Société   Générique ")).toBe("societe generique");
    expect(bankKey("NorthBank")).toBe(bankKey("northbank"));
  });
});

describe("bankChoices", () => {
  test("offers every bank, in their order, while nothing is typed", () => {
    expect(shown("")).toEqual([
      "Northbank",
      "Riverside Bank",
      "Harbor Broker",
      "Société Générique",
    ]);
    expect(shown("   ")).toEqual(shown(""));
  });

  test("keeps the banks whose name holds the text, case and accents ignored", () => {
    expect(shown("bank")).toEqual(["+bank", "Northbank", "Riverside Bank"]);
    expect(shown("societe")).toEqual(["+societe", "Société Générique"]);
  });

  test("offers to create a name no bank has, first", () => {
    expect(shown("Southb")).toEqual(["+Southb"]);
    expect(shown("  Southbank ")).toEqual(["+Southbank"]);
  });

  test("offers no creation for a name a bank has exactly", () => {
    expect(shown("Northbank")).toEqual(["Northbank"]);
  });

  test("puts a bank that differs only by case or accents first, before the creation", () => {
    expect(shown("northbank")).toEqual(["Northbank", "+northbank"]);
    expect(shown("Societe Generique")).toEqual(["Société Générique", "+Societe Generique"]);
    expect(shown("riverside", [{ name: "Riverside" }, { name: "Riverside Bank" }])).toEqual([
      "Riverside",
      "+riverside",
      "Riverside Bank",
    ]);
  });
});
