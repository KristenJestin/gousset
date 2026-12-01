import { csvSamples, paypalActivity, paypalSubscription } from "@gousset/fixture";
import { Effect, Exit } from "effect";
import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";

import { csvFile, matchCsvHeader, readCsv, testReadCsv } from "./csv";
import { MalformedFile } from "./errors";
import { LIBRARY, libraryProfile } from "./library";
import { readsOperations } from "./operations-profile";

// PayPal's activity read as an account's statement (#201, docs/data-model.md, "PayPal's
// activity"), on invented exports (`@gousset/fixture`): the rows that moved the balance in the
// account's currency, each purchase named by its merchant, a payment in another currency by its
// conversion, with what it was in that currency.

const utf8 = new TextEncoder();

/** The report's mandatory columns and Balance Impact, as an English and a French export name them. */
const HEADER_EN =
  "Date,Time,TimeZone,Name,Type,Status,Currency,Gross,Fee,Net,From Email Address,To Email Address,Transaction ID,Reference Txn ID,Receipt ID,Balance Impact";

const HEADER_FR =
  "Date,Heure,Fuseau horaire,Nom,Type,État,Devise,Brut,Frais,Net,De l'adresse email,À l'adresse email,Numéro de transaction,Numéro de transaction de référence,Numéro de reçu,Impact sur le solde";

/** The library's PayPal profile, an account's statement's. */
function paypal() {
  const found = libraryProfile("paypal-activity");

  if (found === undefined || readsOperations(found.profile)) {
    throw new Error("The library has no PayPal profile for a statement.");
  }

  return { ...found, profile: found.profile };
}

const read = (bytes: Uint8Array, currency = "EUR") =>
  Effect.runSync(readCsv(bytes, paypal().profile, { currency })).lines;

/** The library's statements' profiles, as a user who took them all has them. */
const STATEMENTS = LIBRARY.filter((each) => each.reads === "statement");

const matched = (bytes: Uint8Array) =>
  Effect.runSync(matchCsvHeader(csvFile(bytes), STATEMENTS))?.key;

/** A euro conversion for a payment whose Currency cell (line 2, column 7) holds `currency`. */
const conversionFor = (currency: string) =>
  utf8.encode(
    [
      HEADER_EN,
      `05/10/2026,19:41:02,CEST,Example Travel Ltd,Express Checkout Payment,Completed,${currency},-30.00,0.00,-30.00,,,0PPEXAMPLE0000061,,,Debit`,
      "05/10/2026,19:41:02,CEST,,General Currency Conversion,Completed,EUR,-27.60,0.00,-27.60,,,0PPEXAMPLE0000062,0PPEXAMPLE0000061,,Debit",
    ].join("\n"),
  );

type Expected = {
  bookedOn: string;
  amountMinor: number;
  label: string;
  memo: string | null;
  bankId: string;
};

const line = ({ bookedOn, amountMinor, label, memo, bankId }: Expected) => ({
  bookedOn,
  valueOn: null,
  amountMinor,
  label,
  memo,
  bankId,
  counterparty: null,
});

/** A line labelled with its row's type, which names no one: no merchant is made of it (#290). */
const typed = (expected: Expected) => ({ ...line(expected), namesNoOne: true });

/** The euro lines of the invented October, with the types named in `types`' language. */
function october(types: {
  checkout: string;
  bank: string;
  conversion: string;
  card: string;
  payment: string;
  refund: string;
}) {
  return [
    // A purchase, and the money the bank sent to pay it: two lines, the second a transfer's side.
    line({
      bookedOn: "2026-10-03",
      amountMinor: -1999,
      label: "Pixel Play Games",
      memo: types.checkout,
      bankId: "0PPEXAMPLE0000001",
    }),
    typed({
      bookedOn: "2026-10-03",
      amountMinor: 1999,
      label: types.bank,
      memo: null,
      bankId: "0PPEXAMPLE0000002",
    }),
    // Paid in dollars: the euros its conversion took, named by who was paid and what it bought,
    // the dollars kept.
    {
      ...line({
        bookedOn: "2026-10-05",
        amountMinor: -2760,
        label: "Example Travel Ltd",
        memo: "City pass",
        bankId: "0PPEXAMPLE0000005",
      }),
      original: { amountMinor: -3000, currency: "USD" },
    },
    typed({
      bookedOn: "2026-10-05",
      amountMinor: 2760,
      label: types.card,
      memo: null,
      bankId: "0PPEXAMPLE0000006",
    }),
    // Money received, PayPal's fee taken: the net, as the balance moved.
    line({
      bookedOn: "2026-10-08",
      amountMinor: 4825,
      label: "Camille Example",
      memo: types.payment,
      bankId: "0PPEXAMPLE0000007",
    }),
    // Paid from the balance, then refunded to it.
    line({
      bookedOn: "2026-10-12",
      amountMinor: -1250,
      label: "Brightread Books",
      memo: types.checkout,
      bankId: "0PPEXAMPLE0000008",
    }),
    line({
      bookedOn: "2026-10-21",
      amountMinor: 1250,
      label: "Brightread Books",
      memo: types.refund,
      bankId: "0PPEXAMPLE0000009",
    }),
  ];
}

describe("PayPal's activity", () => {
  test("reads an English export: the euro rows completed, each purchase named by its merchant", () => {
    expect(read(paypalActivity.english.bytes)).toEqual(
      october({
        checkout: "Express Checkout Payment",
        bank: "Bank Deposit to PP Account",
        conversion: "General Currency Conversion",
        card: "General Card Deposit",
        payment: "General Payment",
        refund: "Payment Refund",
      }),
    );
  });

  test("reads a French export the same way, its columns and words in French", () => {
    expect(read(paypalActivity.french.bytes)).toEqual(
      october({
        checkout: "Paiement Express Checkout",
        bank: "Approvisionnement bancaire du compte PayPal",
        conversion: "Conversion de devise générale",
        card: "Approvisionnement général par carte",
        payment: "Paiement général",
        refund: "Remboursement de paiement",
      }),
    );
  });

  test("is recognised by its columns' names, in English or French, whichever are selected", () => {
    expect(matched(paypalActivity.english.bytes)).toBe("paypal-activity");
    expect(matched(paypalActivity.french.bytes)).toBe("paypal-activity");

    // The mandatory columns and Balance Impact alone, in another order: still PayPal's.
    const fewer = utf8.encode(
      [
        '"Transaction ID","Balance Impact","Date","Time","TimeZone","Name","Type","Status","Currency","Gross","Fee","Net","From Email Address","To Email Address","Reference Txn ID","Receipt ID"',
        '"0PPEXAMPLE0000021","Debit","10/21/2026","10:00:00","PDT","Example Diner","Express Checkout Payment","Completed","USD","-1,234.50","0.00","-1,234.50","noa@example.com","diner@example.org","",""',
      ].join("\n"),
    );

    expect(matched(fewer)).toBe("paypal-activity");

    // Month first in this one: the 21st says so. A thousand grouped by a comma.
    expect(read(fewer, "USD")).toEqual([
      line({
        bookedOn: "2026-10-21",
        amountMinor: -123_450,
        label: "Example Diner",
        memo: "Express Checkout Payment",
        bankId: "0PPEXAMPLE0000021",
      }),
    ]);
  });

  test("reads days the file leaves ambiguous month first in English, day first in French", () => {
    const english = utf8.encode(
      [
        HEADER_EN,
        "10/02/2026,10:00:00,PDT,Example Diner,Express Checkout Payment,Completed,USD,-5.00,0.00,-5.00,,,0PPEXAMPLE0000031,,,Debit",
      ].join("\n"),
    );

    const french = utf8.encode(
      [
        HEADER_FR,
        '10/02/2026,10:00:00,Europe/Paris,Exemple Bistrot,Paiement Express Checkout,Terminé,EUR,"-5,00","0,00","-5,00",,,0PPEXAMPLE0000032,,,Débit',
      ].join("\n"),
    );

    expect(read(english, "USD").map((each) => each.bookedOn)).toEqual(["2026-10-02"]);
    expect(read(french).map((each) => each.bookedOn)).toEqual(["2026-02-10"]);
  });

  test("reads an English export day first when its time zone is not North America's", () => {
    // The fixture's English export, cut to the 12th: no day above 12, its zone CEST.
    const text = new TextDecoder().decode(paypalActivity.english.bytes);
    const early = utf8.encode(text.split("\r\n").slice(0, 9).join("\r\n"));

    expect(read(early).map((each) => each.bookedOn)).toEqual([
      "2026-10-03",
      "2026-10-03",
      "2026-10-05",
      "2026-10-05",
      "2026-10-08",
      "2026-10-12",
    ]);

    const london = utf8.encode(
      [
        HEADER_EN,
        "10/02/2026,10:00:00,Europe/London,Example Diner,Express Checkout Payment,Completed,GBP,-5.00,0.00,-5.00,,,0PPEXAMPLE0000033,,,Debit",
      ].join("\n"),
    );

    expect(read(london, "GBP").map((each) => each.bookedOn)).toEqual(["2026-02-10"]);
  });

  test("refuses an English export whose days nothing tells day first or month first", () => {
    const unzoned = utf8.encode(
      [
        "Date,Time,Name,Type,Status,Currency,Gross,Fee,Net,From Email Address,To Email Address,Transaction ID,Reference Txn ID,Receipt ID,Balance Impact",
        "10/02/2026,10:00:00,Example Diner,Express Checkout Payment,Completed,USD,-5.00,0.00,-5.00,,,0PPEXAMPLE0000034,,,Debit",
      ].join("\n"),
    );

    const failed = Effect.runSync(
      Effect.flip(readCsv(unzoned, paypal().profile, { currency: "USD" })),
    );

    expect(failed).toBeInstanceOf(MalformedFile);
    expect(failed).toMatchObject({
      problem: expect.stringContaining("day first or month first"),
    });
  });

  test("refuses an export without Balance Impact, whose memo rows nothing else tells", () => {
    // A voided authorisation is completed, and moved no money: only its Balance Impact says so.
    const unmarked = utf8.encode(
      [
        "Date,Time,TimeZone,Name,Type,Status,Currency,Gross,Fee,Net,From Email Address,To Email Address,Transaction ID,Reference Txn ID,Receipt ID",
        "24/10/2026,09:00:12,CEST,Corner Bakery Online,Void of Authorization,Completed,EUR,8.40,0.00,8.40,,,0PPEXAMPLE0000041,0PPEXAMPLE0000040,",
      ].join("\n"),
    );

    // Still PayPal's activity, so that the refusal says what to do.
    expect(matched(unmarked)).toBe("paypal-activity");

    const failed = Effect.runSync(
      Effect.flip(readCsv(unmarked, paypal().profile, { currency: "EUR" })),
    );

    expect(failed).toBeInstanceOf(MalformedFile);
    expect(failed).toMatchObject({
      line: 1,
      problem: expect.stringContaining("Balance Impact"),
    });
  });

  test("reads a conversion whose payment in another currency has a Net it cannot read, named by its type", () => {
    // The dollar payment is another balance's: its unreadable Net fails nothing in euros.
    const unreadable = utf8.encode(
      [
        HEADER_EN,
        "05/10/2026,19:41:02,CEST,Example Travel Ltd,Express Checkout Payment,Completed,USD,-30.00,0.00,n/a,,,0PPEXAMPLE0000051,,,Debit",
        "05/10/2026,19:41:02,CEST,,General Currency Conversion,Completed,USD,30.00,0.00,30.00,,,0PPEXAMPLE0000052,0PPEXAMPLE0000051,,Credit",
        "05/10/2026,19:41:02,CEST,,General Currency Conversion,Completed,EUR,-27.60,0.00,-27.60,,,0PPEXAMPLE0000053,0PPEXAMPLE0000051,,Debit",
      ].join("\n"),
    );

    expect(read(unreadable)).toEqual([
      typed({
        bookedOn: "2026-10-05",
        amountMinor: -2760,
        label: "General Currency Conversion",
        memo: null,
        bankId: "0PPEXAMPLE0000053",
      }),
    ]);
  });

  test("keeps a payment's currency as the conversion's original only when it is an ISO 4217 code", () => {
    const conversion = {
      bookedOn: "2026-10-05",
      amountMinor: -2760,
      label: "General Currency Conversion",
      memo: null,
      bankId: "0PPEXAMPLE0000062",
    };

    // A code: the conversion is the payment, named and in its currency; with no Item Title column,
    // its memo is its type.
    expect(read(conversionFor("USD"))).toEqual([
      {
        ...line({
          ...conversion,
          label: "Example Travel Ltd",
          memo: "General Currency Conversion",
        }),
        original: { amountMinor: -3000, currency: "USD" },
      },
    ]);

    // Another text, or none: the payment is another balance's, and fails nothing. The conversion
    // is read without it, as when its Net cannot be read.
    for (const written of ["US$", "€", "usd dollars", ""]) {
      expect(read(conversionFor(written)), written).toEqual([typed(conversion)]);
    }
  });

  // Issue #290: the French export's own name of its reference column, with its article, and the
  // item a payment in dollars bought. The issue's invented file (`@gousset/fixture`), with the
  // transaction id it leaves out.
  test("on the invented file: one line -9.31 EUR labelled Streamio, memo its item title; the deposit line names no one", () => {
    expect(read(paypalSubscription.bytes)).toEqual([
      typed({
        bookedOn: "2026-03-01",
        amountMinor: 931,
        label: "Dépôt sur carte standard",
        memo: null,
        bankId: "9X0002",
      }),
      {
        ...line({
          bookedOn: "2026-03-01",
          amountMinor: -931,
          label: "Streamio",
          memo: "Streamio Plus - Monthly",
          bankId: "9X0003",
        }),
        original: { amountMinor: -999, currency: "USD" },
      },
    ]);
  });

  test("into an account in dollars, reads the dollar rows: the purchase and its conversion", () => {
    expect(
      read(paypalActivity.english.bytes, "USD").map(({ amountMinor, label }) => ({
        amountMinor,
        label,
      })),
    ).toEqual([
      { amountMinor: -3000, label: "Example Travel Ltd" },
      { amountMinor: 3000, label: "General Currency Conversion" },
    ]);
  });

  test("passes a test read with no account chosen yet", () => {
    const passes = Exit.isSuccess(
      Effect.runSyncExit(
        testReadCsv(csvFile(paypalActivity.english.bytes), paypal().profile, null),
      ),
    );

    expect(passes).toBe(true);
  });

  test("is no other file's profile, and no other shipped profile reads its export", () => {
    for (const sample of Object.values(csvSamples)) {
      expect(matched(sample.bytes), sample.fileName).not.toBe("paypal-activity");
    }

    const others = STATEMENTS.filter((each) => each.key !== "paypal-activity");

    expect(
      Effect.runSync(matchCsvHeader(csvFile(paypalActivity.english.bytes), others)),
    ).toBeUndefined();
  });

  test("copied into a profile file and imported with no header, recognises its exports", () => {
    const imported = { key: "imported", header: null, profile: paypal().profile };

    expect(
      Effect.runSync(matchCsvHeader(csvFile(paypalActivity.english.bytes), [imported]))?.key,
    ).toBe("imported");
  });
});

// Property tests (AGENTS.md, "Testing"): made-up exports of any rows, in either language, either
// day order and either decimal mark, read back as written; and any file read without a defect.

/** How an export writes its days and amounts. */
const STYLES = [
  {
    header: HEADER_EN,
    zone: "PDT",
    status: "Completed",
    impact: "Debit",
    monthFirst: true,
    mark: ".",
    group: ",",
  },
  {
    header: HEADER_EN,
    zone: "CEST",
    status: "Completed",
    impact: "Credit",
    monthFirst: false,
    mark: ".",
    group: ",",
  },
  {
    header: HEADER_FR,
    zone: "Europe/Paris",
    status: "Terminé",
    impact: "Débit",
    monthFirst: false,
    mark: ",",
    group: " ",
  },
] as const;

type Style = (typeof STYLES)[number];

const propertyRows = fc.array(
  fc.record({
    day: fc
      .date({
        min: new Date("2000-01-01T00:00:00Z"),
        max: new Date("2060-12-31T00:00:00Z"),
        noInvalidDate: true,
      })
      .map((date) => date.toISOString().slice(0, 10)),
    amountMinor: fc
      .integer({ min: -100_000_000, max: 100_000_000 })
      .filter((amount) => amount !== 0),
    name: fc.stringMatching(/^[A-Z][a-z]{1,10}$/),
    // Whole amounts written without cents (`-5`), and thousands grouped (`1,234.50`).
    whole: fc.boolean(),
    grouped: fc.boolean(),
  }),
  { minLength: 1, maxLength: 20 },
);

function written(amountMinor: number, style: Style, whole: boolean, grouped: boolean): string {
  const sign = amountMinor < 0 ? "-" : "";
  const units = String(Math.trunc(Math.abs(amountMinor) / 100));
  const cents = String(Math.abs(amountMinor) % 100).padStart(2, "0");
  const integer = grouped ? units.replaceAll(/\B(?=(\d{3})+$)/g, style.group) : units;

  return whole && cents === "00" ? `${sign}${integer}` : `${sign}${integer}${style.mark}${cents}`;
}

function dayOf(iso: string, style: Style): string {
  const [year, month, day] = iso.split("-");

  return style.monthFirst ? `${month}/${day}/${year}` : `${day}/${month}/${year}`;
}

describe("PayPal's activity, any export", () => {
  test("reads back every completed row's day, amount and name, whatever the style", () => {
    fc.assert(
      fc.property(propertyRows, fc.constantFrom(...STYLES), (rows, style) => {
        const lines = rows.map((row, index) => {
          const net = written(row.amountMinor, style, row.whole, row.grouped);
          const id = `0PPPROPERTY${String(index).padStart(6, "0")}`;

          return [
            dayOf(row.day, style),
            "10:00:00",
            style.zone,
            row.name,
            "Express Checkout Payment",
            style.status,
            "EUR",
            net,
            "0",
            net,
            "",
            "",
            id,
            "",
            "",
            style.impact,
          ]
            .map((cell) => `"${cell}"`)
            .join(",");
        });

        const bytes = utf8.encode([style.header, ...lines].join("\n"));

        expect(
          read(bytes).map(({ bookedOn, amountMinor, label }) => ({ bookedOn, amountMinor, label })),
        ).toEqual(
          rows.map((row) => ({ bookedOn: row.day, amountMinor: row.amountMinor, label: row.name })),
        );
      }),
    );
  });

  test("reads any rows under its header without a defect: lines, or an error that says why", () => {
    const cell = fc.oneof(
      fc.string({ maxLength: 12 }),
      fc.constantFrom("Completed", "Terminé", "Memo", "PDT", "CEST", "EUR", "USD", "-5", "1,234"),
      fc.stringMatching(/^-?\d{1,7}([.,]\d{1,3})?$/),
      fc.stringMatching(/^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/),
    );

    fc.assert(
      fc.property(
        fc.constantFrom(HEADER_EN, HEADER_FR),
        fc.array(fc.array(cell, { maxLength: 18 }), { maxLength: 10 }),
        (header, rows) => {
          const text = [
            header,
            ...rows.map((row) => row.map((each) => `"${each.replaceAll('"', '""')}"`).join(",")),
          ].join("\n");

          expect(() =>
            Effect.runSync(
              Effect.result(readCsv(utf8.encode(text), paypal().profile, { currency: "EUR" })),
            ),
          ).not.toThrow();
        },
      ),
    );
  });
});
