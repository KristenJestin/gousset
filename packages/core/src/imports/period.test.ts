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
    namesNoOne: false,
  })),
  openingBalance: null,
  balance: null,
  account: null,
  operations: null,
  period: null,
  ...rest,
});

/** Imported on `importedOn`, the user having said or not that the file reaches that day. */
const importedOn = (day: string, reachesImportDay = false) => ({
  importedOn: day,
  reachesImportDay,
});

/** The day the invented savings statement is imported. */
const NOVEMBER_20 = importedOn("2026-11-20");

describe("the period an import covers", () => {
  test("an OFX whose DTEND is after its last line gives the import that end", () => {
    const bytes = savingsOfx(["<DTSTART>20251101", "<DTEND>20261120"]);

    expect(importPeriod(readOfx(bytes), NOVEMBER_20)).toEqual({
      from: "2025-11-01",
      to: "2026-11-20",
    });
  });

  test("an OFX whose DTEND is midnight the day after the import ends on the import's day", () => {
    const bytes = savingsOfx(["<DTSTART>20251101", "<DTEND>20261121000000[+1:CET]"]);

    expect(importPeriod(readOfx(bytes), NOVEMBER_20)).toEqual({
      from: "2025-11-01",
      to: "2026-11-20",
    });
  });

  test("an OFX whose DTEND cannot be read imports, covering its lines' days", () => {
    const bytes = savingsOfx(["<DTEND>20261120240000"]);

    expect(importPeriod(readOfx(bytes), NOVEMBER_20)).toEqual({
      from: "2026-04-02",
      to: "2026-04-02",
    });
  });

  test("a line booked after the import's day is still covered, the declared end not", () => {
    const ahead = statementOf(["2026-11-02", "2026-11-25"], {
      period: { from: "2026-11-01", to: "2026-11-30" },
    });

    expect(importPeriod(ahead, NOVEMBER_20)).toEqual({ from: "2026-11-01", to: "2026-11-25" });
  });

  test("a closing balance dated after the server's day of the import is still covered", () => {
    // Imported at 00:30 in Paris on 1 December, 23:30 on 30 November on a server in UTC.
    const late = statementOf(["2026-11-05"], { balance: { amountMinor: 0, on: "2026-12-01" } });

    expect(importPeriod(late, importedOn("2026-11-30"))).toEqual({
      from: "2026-11-05",
      to: "2026-12-01",
    });
  });

  test("an OFX's closing balance reaches its day, past the last line", () => {
    expect(importPeriod(readOfx(savingsOfx([], LEDGER_BALANCE)), NOVEMBER_20)).toEqual({
      from: "2026-04-02",
      to: "2026-11-20",
    });
  });

  test("a file that declares nothing covers its lines' first to last day", () => {
    const csv = statementOf(["2026-02-14", "2025-11-20", "2026-01-03"]);

    expect(importPeriod(csv, NOVEMBER_20)).toEqual({ from: "2025-11-20", to: "2026-02-14" });
  });

  test("a CSV whose profile says it reaches the import's day covers up to that day", () => {
    const csv = statementOf(["2026-02-14", "2025-11-20"]);

    expect(importPeriod(csv, importedOn("2026-11-20", true))).toEqual({
      from: "2025-11-20",
      to: "2026-11-20",
    });
  });

  test("an opening balance starts the period the day after its own", () => {
    const statement = statementOf(["2026-11-05"], {
      openingBalance: { amountMinor: 0, on: "2026-10-31" },
      balance: { amountMinor: -100, on: "2026-11-30" },
    });

    expect(importPeriod(statement, importedOn("2026-12-01"))).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
  });

  test("lines outside the declared period widen it, and it never starts after its end", () => {
    const widened = statementOf(["2026-10-30", "2026-12-01"], {
      period: { from: "2026-11-01", to: "2026-11-30" },
    });

    expect(importPeriod(widened, importedOn("2026-12-02"))).toEqual({
      from: "2026-10-30",
      to: "2026-12-01",
    });

    const quiet = statementOf([], {
      openingBalance: { amountMinor: 0, on: "2026-11-15" },
      balance: { amountMinor: 0, on: "2026-11-15" },
    });

    expect(importPeriod(quiet, NOVEMBER_20)).toEqual({ from: "2026-11-15", to: "2026-11-15" });
  });

  test("a file with no line, no period and no balance covers nothing", () => {
    expect(importPeriod(statementOf([]), NOVEMBER_20)).toEqual({ from: null, to: null });
  });
});
