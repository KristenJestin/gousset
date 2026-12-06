import { exampleStatement } from "@gousset/fixture";
import { describe, expect, test } from "vite-plus/test";

import { learnedFrom, namedNumber } from "./learn";

// Issue #458: what an account learns from a file the user gave it, so that the next one goes to it.

const { iban: IBAN } = exampleStatement.account;
const EVERYDAY = { id: "everyday", iban: null };
const SAVINGS = { id: "savings", iban: null };

describe("what an account learns from a file given to it", () => {
  test("keeps an OFX file's account number", () => {
    expect(
      learnedFrom({ iban: null, number: "12345678901" }, "everyday", [EVERYDAY, SAVINGS]),
    ).toEqual({ keeps: { number: "12345678901" } });
  });

  test("keeps a CAMT.053 file's IBAN", () => {
    expect(learnedFrom({ iban: IBAN, number: null }, "everyday", [EVERYDAY])).toEqual({
      keeps: { iban: IBAN },
    });
  });

  test("keeps an ACCTID that is the IBAN as the IBAN alone", () => {
    expect(learnedFrom({ iban: IBAN, number: IBAN.toLowerCase() }, "everyday", [EVERYDAY])).toEqual(
      { keeps: { iban: IBAN } },
    );
  });

  test("keeps no IBAN whose check digits are wrong, the number it came as staying one", () => {
    // Shaped as an IBAN, as a domestic account number can be: its check digits do not hold.
    const misread = `${IBAN.slice(0, 2)}00${IBAN.slice(4)}`;

    expect(learnedFrom({ iban: misread, number: misread }, "everyday", [EVERYDAY])).toEqual({
      keeps: { number: misread },
    });
    expect(learnedFrom({ iban: misread, number: null }, "everyday", [EVERYDAY])).toEqual({
      keeps: {},
    });
  });

  test("keeps nothing of an IBAN another account has, and says which", () => {
    expect(
      learnedFrom({ iban: IBAN, number: IBAN }, "everyday", [
        EVERYDAY,
        { id: "savings", iban: IBAN },
      ]),
    ).toEqual({ heldBy: "savings" });
  });

  test("keeps an IBAN the account has already", () => {
    expect(
      learnedFrom({ iban: IBAN, number: null }, "everyday", [{ id: "everyday", iban: IBAN }]),
    ).toEqual({ keeps: { iban: IBAN } });
  });

  test("keeps nothing of a file that names no account", () => {
    expect(learnedFrom(null, "everyday", [EVERYDAY])).toEqual({ keeps: {} });
    expect(learnedFrom({ iban: null, number: "  " }, "everyday", [EVERYDAY])).toEqual({
      keeps: {},
    });
  });
});

describe("the number a file names", () => {
  test("is read the same way to recognise an account as to keep it", () => {
    const named = { iban: null, number: " 12345678901 " };

    expect(namedNumber(named)).toBe("12345678901");
    expect(learnedFrom(named, "everyday", [EVERYDAY])).toEqual({
      keeps: { number: "12345678901" },
    });
  });

  test("is none when blank, or when the file names no account", () => {
    expect(namedNumber({ iban: IBAN, number: "  " })).toBeNull();
    expect(namedNumber({ iban: IBAN, number: null })).toBeNull();
    expect(namedNumber(null)).toBeNull();
  });
});
