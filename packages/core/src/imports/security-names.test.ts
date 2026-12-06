import { describe, expect, test } from "vite-plus/test";

import { askedAnswers, namedOperations, securityNameKey, stillAsked } from "./security-names";

// The names of securities a broker's file gives without their ISIN (#453): each asked once, by the
// name as compared, and never guessed.

const NAME = "EXAMPLE WORLD INDEX UCITS ETF - Acc EUR ACC";
const ISIN = "XX0000000002";

const row = (kind: "purchase" | "sale" | "dividend" | "fee", securityName: string | null) => ({
  kind,
  isin: null,
  securityName,
});

describe("a security's name as compared", () => {
  test("is trimmed, its inner spaces made one, in upper case", () => {
    expect(securityNameKey(`  ${NAME.replace(" - ", "  -\t")} `)).toBe(
      "EXAMPLE WORLD INDEX UCITS ETF - ACC EUR ACC",
    );
  });
});

describe("the names a file asks", () => {
  test("are its named rows without an ISIN, once each, in the file's order, the known ones filled", () => {
    const rows = [
      row("purchase", NAME),
      row("fee", "DROITS DE GARDE"),
      row("purchase", "OTHER FUND"),
      row("sale", NAME.toUpperCase()),
      { kind: "purchase" as const, isin: "XX0000000010", securityName: "THIRD FUND" },
    ];

    expect(namedOperations(rows, new Map())).toEqual({ asked: [NAME, "OTHER FUND"] });

    const known = new Map([
      [securityNameKey(NAME), ISIN],
      [securityNameKey("OTHER FUND"), "XX0000000028"],
    ]);

    expect(namedOperations(rows, known)).toEqual({
      rows: [
        { ...row("purchase", NAME), isin: ISIN },
        row("fee", "DROITS DE GARDE"),
        { ...row("purchase", "OTHER FUND"), isin: "XX0000000028" },
        { ...row("sale", NAME.toUpperCase()), isin: ISIN },
        rows[4],
      ],
    });
  });

  test("ask nothing of a file that names every ISIN", () => {
    const rows = [{ kind: "purchase" as const, isin: ISIN, securityName: NAME }];

    expect(namedOperations(rows, new Map())).toEqual({ rows });
  });
});

describe("the answers to the names asked", () => {
  test("keep each ISIN checked, by its name as compared", () => {
    expect(
      askedAnswers(
        [NAME, "OTHER FUND"],
        [{ name: ` ${NAME.toLowerCase()} `, isin: "xx 0000 0000 02" }],
      ),
    ).toEqual({ kept: [{ name: securityNameKey(NAME), isin: ISIN }] });
  });

  test("refuse an ISIN whose check digit does not hold, and a name the import did not ask", () => {
    expect(askedAnswers([NAME], [{ name: NAME, isin: "XX0000000003" }])).toEqual({
      refused: { invalidIsin: "XX0000000003" },
    });
    expect(askedAnswers([NAME], [{ name: "OTHER FUND", isin: ISIN }])).toEqual({
      refused: { notAsked: "OTHER FUND" },
    });
  });
});

describe("what an import still asks", () => {
  test("is what no answer kept for the user names yet, whoever gave it, as the file writes it", () => {
    const asked = [NAME, "OTHER FUND"];

    expect(stillAsked(asked, new Map([[securityNameKey(NAME), ISIN]]))).toEqual(["OTHER FUND"]);
    expect(
      stillAsked(
        asked,
        new Map([
          [securityNameKey(NAME), ISIN],
          ["OTHER FUND", "XX0000000028"],
        ]),
      ),
    ).toEqual([]);
  });
});
