import { Effect } from "effect";
import { describe, expect, test } from "vite-plus/test";

import { importPeriod } from "./period";
import { readStatement } from "./read";
import type { ReadStatement } from "./read";

/** An invented savings account's OFX: one deposit in spring, the list declared to November. */
function savingsOfx(list: ReadonlyArray<string>, balance: ReadonlyArray<string> = []): Uint8Array {
  const text = [
    "OFXHEADER:100",
    "",
    "<OFX>",
    "<BANKMSGSRSV1>",
    "<STMTTRNRS>",
    "<STMTRS>",
    "<CURDEF>EUR",
    "<BANKACCTFROM>",
    "<ACCTID>00099999999",
    "</BANKACCTFROM>",
    "<BANKTRANLIST>",
    ...list,
    "<STMTTRN>",
    "<TRNTYPE>CREDIT",
    "<DTPOSTED>20260402",
    "<TRNAMT>500.00",
    "<FITID>EX2026040201",
    "<NAME>VIR EPARGNE EXEMPLE",
    "</STMTTRN>",
    "</BANKTRANLIST>",
    ...balance,
    "</STMTRS>",
    "</STMTTRNRS>",
    "</BANKMSGSRSV1>",
    "</OFX>",
  ].join("\n");

  return new TextEncoder().encode(text);
}

const LEDGER_BALANCE = ["<LEDGERBAL>", "<BALAMT>500.00", "<DTASOF>20261120", "</LEDGERBAL>"];

const readOfx = (bytes: Uint8Array) =>
  Effect.runSync(readStatement({ format: "ofx", bytes, currency: null, csvProfile: null }));

const statementOf = (
  lines: ReadonlyArray<string>,
  rest: Partial<Omit<ReadStatement, "lines">> = {},
): ReadStatement => ({
  currency: "EUR",
  lines: lines.map((bookedOn) => ({
    bookedOn,
    valueOn: null,
    amountMinor: -100,
    label: "CB EXEMPLE",
    memo: null,
    bankId: null,
    counterparty: null,
    original: null,
  })),
  openingBalance: null,
  balance: null,
  account: null,
  period: null,
  ...rest,
});

describe("the period an import covers", () => {
  test("an OFX whose DTEND is after its last line gives the import that end", () => {
    const bytes = savingsOfx(["<DTSTART>20251101", "<DTEND>20261120"]);

    expect(importPeriod(readOfx(bytes))).toEqual({ from: "2025-11-01", to: "2026-11-20" });
  });

  test("an OFX's closing balance reaches its day, past the last line", () => {
    expect(importPeriod(readOfx(savingsOfx([], LEDGER_BALANCE)))).toEqual({
      from: "2026-04-02",
      to: "2026-11-20",
    });
  });

  test("a file that declares nothing covers its lines' first to last day", () => {
    expect(importPeriod(statementOf(["2026-02-14", "2025-11-20", "2026-01-03"]))).toEqual({
      from: "2025-11-20",
      to: "2026-02-14",
    });
  });

  test("an opening balance starts the period the day after its own", () => {
    const statement = statementOf(["2026-11-05"], {
      openingBalance: { amountMinor: 0, on: "2026-10-31" },
      balance: { amountMinor: -100, on: "2026-11-30" },
    });

    expect(importPeriod(statement)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });

  test("lines outside the declared period widen it, and it never starts after its end", () => {
    const widened = statementOf(["2026-10-30", "2026-12-01"], {
      period: { from: "2026-11-01", to: "2026-11-30" },
    });

    expect(importPeriod(widened)).toEqual({ from: "2026-10-30", to: "2026-12-01" });

    const quiet = statementOf([], {
      openingBalance: { amountMinor: 0, on: "2026-11-15" },
      balance: { amountMinor: 0, on: "2026-11-15" },
    });

    expect(importPeriod(quiet)).toEqual({ from: "2026-11-15", to: "2026-11-15" });
  });

  test("a file with no line, no period and no balance covers nothing", () => {
    expect(importPeriod(statementOf([]))).toEqual({ from: null, to: null });
  });
});
