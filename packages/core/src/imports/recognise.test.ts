import { exampleStatement } from "@gousset/fixture";
import { describe, expect, test } from "vite-plus/test";

import { recognisedAmong } from "./recognise";

// Issues #458 and #461: which of the user's accounts a file is, when exactly one is.

const { iban: IBAN } = exampleStatement.account;
const NUMBER = "12345678901";
const EVERYDAY = { id: "everyday", currency: "EUR", iban: IBAN, number: null };
const DOLLARS = { id: "dollars", currency: "USD", iban: null, number: NUMBER };
const SAVINGS = { id: "savings", currency: "EUR", iban: null, number: NUMBER };

describe("the account a file is", () => {
  test("is the one with its IBAN, in its currency", () => {
    expect(recognisedAmong({ iban: IBAN, number: null }, "EUR", [DOLLARS, EVERYDAY])).toBe(
      EVERYDAY,
    );
  });

  test("is none when only an account of another currency has its IBAN", () => {
    expect(recognisedAmong({ iban: IBAN, number: null }, "USD", [EVERYDAY, DOLLARS])).toBe(
      undefined,
    );
  });

  test("is none when only an account of another currency has its number", () => {
    expect(recognisedAmong({ iban: null, number: NUMBER }, "USD", [EVERYDAY, SAVINGS])).toBe(
      undefined,
    );
  });

  test("is the one with its number in its currency, another currency's IBAN or number aside", () => {
    expect(
      recognisedAmong({ iban: IBAN, number: NUMBER }, "USD", [EVERYDAY, SAVINGS, DOLLARS]),
    ).toBe(DOLLARS);
  });

  test("is none when two accounts in its currency have its number", () => {
    expect(
      recognisedAmong({ iban: null, number: NUMBER }, "EUR", [
        SAVINGS,
        { ...SAVINGS, id: "other" },
      ]),
    ).toBe(undefined);
  });

  test("is none when it names no account", () => {
    expect(recognisedAmong(null, "EUR", [EVERYDAY, SAVINGS])).toBe(undefined);
  });
});
