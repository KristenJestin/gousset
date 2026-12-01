import { readFileSync } from "node:fs";

import { csvSamples, encodeWindows1252 } from "@gousset/fixture";
import { Effect, Exit, Schema } from "effect";
import { describe, expect, test } from "vite-plus/test";

import { csvFile, matchCsvHeader, readCsv, readCsvHeader, testReadCsv } from "./csv";
import { detectCsvProfile } from "./csv-detect";
import { CsvProfile } from "./csv-profile";
import { LIBRARY, libraryProfile } from "./library";
import { CsvDefinition, readsOperations } from "./operations-profile";

const utf8 = new TextEncoder();

function ended(lines: ReadonlyArray<string>, end: string): string {
  return `${lines.join(end)}${end}`;
}

/** A statement's profile of the library by its key, or a failed test. */
function shipped(key: string) {
  const found = libraryProfile(key);

  if (found === undefined || readsOperations(found.profile)) {
    throw new Error(`The library has no statement's profile ${key}.`);
  }

  return { key: found.key, header: found.header, profile: found.profile };
}

/** The library's statements' profiles: those a statement's file is matched against below. */
const STATEMENTS = LIBRARY.filter((each) => each.reads === "statement");

const read = (bytes: Uint8Array, profile: CsvProfile, currency = "EUR") =>
  Effect.runSync(readCsv(bytes, profile, { currency })).lines;

const matched = (bytes: Uint8Array) =>
  Effect.runSync(matchCsvHeader(csvFile(bytes), STATEMENTS))?.key;

const unsure = (bytes: Uint8Array) => Effect.runSync(detectCsvProfile(bytes)).unsure;

const passes = (bytes: Uint8Array, profile: CsvProfile, currency: string | null) =>
  Exit.isSuccess(Effect.runSyncExit(testReadCsv(csvFile(bytes), profile, currency)));

function line(bookedOn: string, valueOn: string | null, amountMinor: number, label: string) {
  return { bookedOn, valueOn, amountMinor, label, memo: null, bankId: null, counterparty: null };
}

/**
 * The profiles Gousset shipped under these keys until 0.6, as `src/csv-shipped.ts` wrote them: what
 * the imports of a user who used one were read with, and what his copy of it reads with.
 */
const SHIPPED_UNTIL_0_6 = {
  "fr-debit-credit": {
    version: 1,
    separator: ";",
    encoding: "windows-1252",
    skipRows: 3,
    headerRow: true,
    dateFormat: "DD/MM/YYYY",
    decimalMark: ",",
    columns: {
      bookedOn: 1,
      valueOn: 2,
      amount: { kind: "debit-credit", debit: 4, credit: 5 },
      label: 3,
      memo: null,
      bankId: null,
      currency: null,
    },
  },
  "de-signed": {
    version: 1,
    separator: ";",
    encoding: "windows-1252",
    skipRows: 0,
    headerRow: true,
    dateFormat: "DD.MM.YYYY",
    decimalMark: ",",
    columns: {
      bookedOn: 1,
      valueOn: 2,
      amount: { kind: "signed", column: 4 },
      label: 3,
      memo: null,
      bankId: null,
      currency: 5,
    },
  },
  "uk-paid-out-in": {
    version: 1,
    separator: ",",
    encoding: "utf8",
    skipRows: 0,
    headerRow: true,
    dateFormat: "DD/MM/YYYY",
    decimalMark: ".",
    columns: {
      bookedOn: 1,
      valueOn: null,
      amount: { kind: "debit-credit", debit: 4, credit: 5 },
      label: 3,
      memo: null,
      bankId: null,
      currency: null,
    },
  },
  "us-signed": {
    version: 1,
    separator: ",",
    encoding: "utf8",
    skipRows: 0,
    headerRow: true,
    dateFormat: "MM/DD/YYYY",
    decimalMark: ".",
    columns: {
      bookedOn: 1,
      valueOn: null,
      amount: { kind: "signed", column: 3 },
      label: 2,
      memo: null,
      bankId: null,
      currency: null,
    },
  },
  "paypal-activity": {
    version: 1,
    separator: ",",
    encoding: "utf8",
    skipRows: 0,
    headerRow: true,
    dateFormat: "MM/DD/YYYY",
    decimalMark: ".",
    columns: {
      bookedOn: 1,
      valueOn: null,
      amount: { kind: "signed", column: 10 },
      label: 4,
      memo: 5,
      bankId: 13,
      currency: 7,
    },
    layout: "paypal-activity",
  },
};

/** The headers they recognised their files by, which the copies a user was given keep. */
const SHIPPED_HEADERS_UNTIL_0_6 = {
  "fr-debit-credit": "date;date de valeur;libellé;débit;crédit",
  "de-signed": "buchungstag;wertstellung;verwendungszweck;betrag;währung",
  "uk-paid-out-in": "date;type;description;paid out;paid in;balance",
  "us-signed": "date;description;amount;running bal.",
  "paypal-activity":
    "date;time;timezone;name;type;status;currency;gross;fee;net;from email address;to email address;transaction id;reference txn id;receipt id",
};

describe("the library of profiles", () => {
  test("each file is the JSON a profile's export writes, in the folder of what it reads", () => {
    for (const each of LIBRARY) {
      const folder = each.reads === "statement" ? "statements" : "operations";

      const text = readFileSync(
        new URL(`../profiles/${folder}/${each.key}.json`, import.meta.url),
        "utf8",
      );

      const encoded = Schema.encodeSync(CsvDefinition)(each.profile);
      const exported = `${JSON.stringify(encoded, null, 2)}\n`;

      expect(text, each.key).toBe(exported);
      expect(readsOperations(each.profile), each.key).toBe(each.reads === "operations");
    }
  });

  test("each says first whether it was checked on a real export or guessed", () => {
    for (const each of LIBRARY) {
      expect(each.description, each.key).toMatch(/^(?:Checked|Guessed): /);
      expect(each.checked, each.key).toBe(each.description.startsWith("Checked: "));
      expect(each.name, each.key).not.toBe("");
      expect(each.version, each.key).toBeGreaterThanOrEqual(1);
    }

    const keys = LIBRARY.map((each) => each.key);

    expect(new Set(keys).size).toBe(keys.length);
  });

  test("keeps every key Gousset shipped until 0.6, reading and recognising as it did", () => {
    const statements = Object.fromEntries(STATEMENTS.map(({ key, profile }) => [key, profile]));

    // What each read with, its description added: the one thing the library's file says beside.
    const described = Object.fromEntries(
      Object.entries(SHIPPED_UNTIL_0_6).map(([key, reading]) => [
        key,
        { ...reading, description: statements[key]?.description },
      ]),
    );

    const headers = Object.fromEntries(STATEMENTS.map(({ key, header }) => [key, header]));

    expect(statements).toEqual(described);
    expect(headers).toEqual(SHIPPED_HEADERS_UNTIL_0_6);
  });

  test("finds no profile under a key it does not have", () => {
    expect(libraryProfile("no-such-profile")).toBeUndefined();
  });
});

// Invented exports, one per statement's profile of the library, each in a style detection alone
// cannot settle: every day of them is the 12th or before, so the day's place is a guess, and their
// amount columns say little. The library's profile reads them at once, with the right days, signs
// and amounts, as the profile shipped under its key until 0.6 did.
describe("the library's statements' profiles", () => {
  test("reads a French export: lines above the table, Windows-1252, debit and credit", () => {
    const bytes = encodeWindows1252(
      ended(
        [
          "Relevé de compte",
          "Compte courant",
          "Période du 01/12/2026 au 12/12/2026",
          "Date;Date de valeur;Libellé;Débit;Crédit",
          '01/12/2026;01/12/2026;"CB MARCHÉ DES HALLES 29/11";18,40;',
          '03/12/2026;03/12/2026;"VIR SEPA DOMINIQUE EXEMPLE";;75,00',
          '05/12/2026;05/12/2026;"PRLV SEPA ÉNERGIE EXEMPLE";62;',
          '10/12/2026;11/12/2026;"VIR SEPA SALAIRE EXEMPLE SARL";;2100,00',
        ],
        "\r\n",
      ),
    );

    const profile = shipped("fr-debit-credit");

    expect(matched(bytes)).toBe("fr-debit-credit");
    expect(unsure(bytes)).toContain("dateFormat");
    expect(read(bytes, profile.profile)).toEqual([
      line("2026-12-01", "2026-12-01", -1840, "CB MARCHÉ DES HALLES 29/11"),
      line("2026-12-03", "2026-12-03", 7500, "VIR SEPA DOMINIQUE EXEMPLE"),
      line("2026-12-05", "2026-12-05", -6200, "PRLV SEPA ÉNERGIE EXEMPLE"),
      line("2026-12-10", "2026-12-11", 210_000, "VIR SEPA SALAIRE EXEMPLE SARL"),
    ]);
  });

  test("reads a German export: day.month.year, a value date, one signed amount", () => {
    const bytes = encodeWindows1252(
      ended(
        [
          "Buchungstag;Wertstellung;Verwendungszweck;Betrag;Währung",
          "01.12.2026;01.12.2026;KARTENZAHLUNG BÄCKEREI BEISPIEL;-7,35;EUR",
          "02.12.2026;03.12.2026;MIETE DEZEMBER BEISPIELSTRASSE 1;-1.150,00;EUR",
          "11.12.2026;11.12.2026;GEHALT BEISPIEL GMBH;3.204,18;EUR",
        ],
        "\n",
      ),
    );

    const profile = shipped("de-signed");

    expect(matched(bytes)).toBe("de-signed");
    expect(unsure(bytes)).toContain("dateFormat");
    expect(read(bytes, profile.profile)).toEqual([
      line("2026-12-01", "2026-12-01", -735, "KARTENZAHLUNG BÄCKEREI BEISPIEL"),
      line("2026-12-02", "2026-12-03", -115_000, "MIETE DEZEMBER BEISPIELSTRASSE 1"),
      line("2026-12-11", "2026-12-11", 320_418, "GEHALT BEISPIEL GMBH"),
    ]);
  });

  test("reads a British export: paid out and paid in, a balance left aside", () => {
    const bytes = utf8.encode(
      ended(
        [
          "Date,Type,Description,Paid out,Paid in,Balance",
          "02/12/2026,DEB,EXAMPLE GROCER LTD,23.15,,976.85",
          "04/12/2026,BGC,EXAMPLE EMPLOYER PAYROLL,,1850.00,2826.85",
          "07/12/2026,DD,EXAMPLE COUNCIL TAX,121.00,,2705.85",
        ],
        "\r\n",
      ),
    );

    const profile = shipped("uk-paid-out-in");

    expect(matched(bytes)).toBe("uk-paid-out-in");
    expect(unsure(bytes)).toEqual(expect.arrayContaining(["dateFormat", "amount"]));
    expect(read(bytes, profile.profile, "GBP")).toEqual([
      line("2026-12-02", null, -2315, "EXAMPLE GROCER LTD"),
      line("2026-12-04", null, 185_000, "EXAMPLE EMPLOYER PAYROLL"),
      line("2026-12-07", null, -12_100, "EXAMPLE COUNCIL TAX"),
    ]);
  });

  test("reads a US export: month first, one signed amount beside a running balance", () => {
    const bytes = utf8.encode(
      ended(
        [
          "Date,Description,Amount,Running Bal.",
          "12/01/2026,EXAMPLE COFFEE ROASTERS,-6.50,1243.50",
          "12/03/2026,EXAMPLE PAYROLL INC,2400.00,3643.50",
          "12/09/2026,EXAMPLE ELECTRIC CO,-88.21,3555.29",
        ],
        "\n",
      ),
    );

    const profile = shipped("us-signed");

    expect(matched(bytes)).toBe("us-signed");
    // Day first, detection would read the 1st of December as the 12th of January.
    expect(unsure(bytes)).toContain("dateFormat");
    expect(read(bytes, profile.profile, "USD")).toEqual([
      line("2026-12-01", null, -650, "EXAMPLE COFFEE ROASTERS"),
      line("2026-12-03", null, 240_000, "EXAMPLE PAYROLL INC"),
      line("2026-12-09", null, -8821, "EXAMPLE ELECTRIC CO"),
    ]);
  });

  test("are valid profiles, each with a header of its own", () => {
    const decode = Schema.decodeUnknownSync(CsvProfile);
    const headers = STATEMENTS.map((each) => each.header);

    for (const each of STATEMENTS) {
      expect(decode(each.profile)).toEqual(each.profile);
      expect(each.header).not.toBeNull();
    }

    expect(new Set(headers).size).toBe(headers.length);
  });

  test("match no file whose header is another's", () => {
    const { csvDebitCredit, ...others } = csvSamples;

    // The sample French export is in the French style.
    expect(matched(csvDebitCredit.bytes)).toBe("fr-debit-credit");

    for (const sample of Object.values(others)) {
      expect(matched(sample.bytes), sample.fileName).toBeUndefined();
    }
  });
});

describe("matching a file's header", () => {
  const french = shipped("fr-debit-credit");

  test("takes the first candidate whose header the file has, read as its profile reads it", () => {
    const sameHeader = { key: "mine", header: french.header, profile: french.profile };
    const bytes = csvSamples.csvDebitCredit.bytes;

    expect(Effect.runSync(matchCsvHeader(csvFile(bytes), [sameHeader, french]))?.key).toBe("mine");
  });

  test("skips a candidate with no header, or whose profile cannot read the file", () => {
    const utf8Profile: CsvProfile = { ...french.profile, encoding: "utf8" };
    const noHeader = { key: "none", header: null, profile: french.profile };
    const notUtf8 = { key: "utf8", header: french.header, profile: utf8Profile };
    const bytes = csvSamples.csvDebitCredit.bytes;

    expect(Effect.runSync(matchCsvHeader(csvFile(bytes), [noHeader, notUtf8]))).toBeUndefined();
  });

  test("looks for the header within 100 lines and 64 KiB past the lines skipped, no further", () => {
    const header = (text: string, profile: CsvProfile = french.profile) =>
      Effect.runSync(readCsvHeader(csvFile(encodeWindows1252(text)), profile));

    const table = "Date;Date de valeur;Libellé;Débit;Crédit\r\n01/12/2026;01/12/2026;A;1,00;\r\n";
    const above = "Relevé\r\nCompte\r\nPériode\r\n";

    expect(header(`${above}${"\r\n".repeat(99)}${table}`)).toBe(french.header);
    expect(header(`${above}${"\r\n".repeat(100)}${table}`)).toBeNull();

    // A line skipped is read within the same bound: one of megabytes is not scanned to its end.
    const longLine = `${"x".repeat(64 * 1024)}\r\nCompte\r\nPériode\r\n`;

    expect(header(`${longLine}${table}`)).toBeNull();
  });

  test("decodes the file once per encoding, however many candidates read it", () => {
    const bytes = csvSamples.csvDebitCredit.bytes.slice();
    const file = csvFile(bytes);

    expect(Effect.runSync(readCsvHeader(file, french.profile))).toBe(french.header);

    // Bytes changed after a first read are not decoded again: the text read first is kept.
    bytes.fill(0x20);

    expect(Effect.runSync(matchCsvHeader(file, [french]))?.key).toBe("fr-debit-credit");
    expect(Effect.runSync(readCsvHeader(csvFile(bytes), french.profile))).toBeNull();
  });
});

describe("a test read of a file's top", () => {
  const tabNoHeader: CsvProfile = {
    version: 1,
    separator: "\t",
    encoding: "utf8",
    skipRows: 0,
    headerRow: false,
    dateFormat: "DD.MM.YY",
    decimalMark: ",",
    columns: {
      bookedOn: 1,
      valueOn: null,
      amount: { kind: "signed", column: 3 },
      label: 2,
      memo: null,
      bankId: null,
      currency: null,
    },
  };

  test("succeeds where the profile reads the file, and fails where it does not", () => {
    expect(passes(csvSamples.csvTabNoHeader.bytes, tabNoHeader, "EUR")).toBe(true);
    expect(passes(csvSamples.csvComma.bytes, tabNoHeader, "EUR")).toBe(false);
  });

  test("with no account's currency, reads amounts and leaves the currency column unchecked", () => {
    const semicolon: CsvProfile = {
      ...tabNoHeader,
      separator: ";",
      headerRow: true,
      dateFormat: "DD/MM/YYYY",
      columns: { ...tabNoHeader.columns, label: 2, bankId: 5, currency: 4 },
    };

    expect(passes(csvSamples.csvSemicolon.bytes, semicolon, null)).toBe(true);
    expect(passes(csvSamples.csvSemicolon.bytes, semicolon, "USD")).toBe(false);
  });

  test("with no account's currency, still refuses a currency column past the header's last", () => {
    // A profile kept without a header, whose currency column the file's six columns do not have.
    const wide: CsvProfile = {
      ...tabNoHeader,
      separator: ";",
      headerRow: true,
      dateFormat: "DD/MM/YYYY",
      columns: { ...tabNoHeader.columns, currency: 7 },
    };

    const bytes = utf8.encode("Date;Label;Amount;A;B;C\n02/10/2026;EXAMPLE SHOP;-1,00;;;\n");

    expect(passes(bytes, wide, "EUR")).toBe(false);
    expect(passes(bytes, wide, null)).toBe(false);
    expect(passes(bytes, { ...wide, columns: { ...wide.columns, currency: 6 } }, null)).toBe(true);
  });

  test("reads the top of the file only: a wrong line further down does not count", () => {
    const top = Array.from({ length: 60 }, (_, n) => `0${String((n % 9) + 1)}.10.26\tA\t-1,00`);
    const bytes = utf8.encode(ended([...top, "oops\tB\t-1,00"], "\n"));

    expect(passes(bytes, tabNoHeader, "EUR")).toBe(true);
  });
});
