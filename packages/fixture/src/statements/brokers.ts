import { encodeWindows1252 } from "./samples";

// Invented exports of two brokers' operations (#250): Fortuneo's PEA history laid out as a real
// export is (#453), and, for the tests of a whole history, Fortuneo-shaped and Degiro files as their
// public help pages were remembered (`packages/import/profiles/`). Every amount, name and reference
// is made up, and the ISINs are in the country code XX, which no country has, each with a check
// digit that holds.

/** Invented ISINs: `XX`, nine digits, and the check digit ISO 6166 gives them. */
export const BROKER_ISINS = {
  fund: "XX0000000002",
  share: "XX0000000010",
  bond: "XX0000000028",
} as const;

/**
 * A Fortuneo-shaped history of operations that names its ISINs, in a `Code ISIN` column: Fortuneo's
 * own export names none (`FORTUNEO_PEA_HEADER`), but the tests of a whole history (deposits,
 * dividends, sales, fees, which that export does not hold) read their securities by ISIN. `;`,
 * Windows-1252, a decimal point, as Fortuneo writes its numbers.
 */
export const FORTUNEO_HEADER: ReadonlyArray<string> = [
  "Date",
  "Opération",
  "Libellé",
  "Code ISIN",
  "Qté",
  "Prix d'exé",
  "Montant brut",
  "Courtage",
  "Montant net",
  "Devise",
];

/** A Fortuneo export of these rows under this header, CRLF, in Windows-1252. */
export function fortuneoExport(
  rows: ReadonlyArray<ReadonlyArray<string>>,
  header: ReadonlyArray<string> = FORTUNEO_HEADER,
): Uint8Array {
  const text = [header, ...rows].map((row) => row.join(";")).join("\r\n");

  return encodeWindows1252(`${text}\r\n`);
}

/** A Fortuneo row in its header's order, from the fields it fills (`Montant brut` left empty). */
export function fortuneoRow(fields: {
  readonly date: string;
  readonly kind: string;
  readonly name: string;
  readonly isin?: string;
  readonly quantity?: string;
  readonly price?: string;
  readonly fees?: string;
  readonly amount: string;
  readonly currency?: string;
}): Array<string> {
  return [
    fields.date,
    fields.kind,
    fields.name,
    fields.isin ?? "",
    fields.quantity ?? "",
    fields.price ?? "",
    "",
    fields.fees ?? "",
    fields.amount,
    fields.currency ?? "EUR",
  ];
}

/**
 * October and November 2026 on a Fortuneo PEA: a deposit, a purchase, a dividend whose withholding
 * tax is its fees, a sale, a custody fee. The fees are written with a minus and without.
 */
export const FORTUNEO_ROWS: ReadonlyArray<ReadonlyArray<string>> = [
  fortuneoRow({
    date: "05/10/2026",
    kind: "Versement espèces",
    name: "VIREMENT",
    amount: "1000.00",
  }),
  fortuneoRow({
    date: "06/10/2026",
    kind: "Achat Comptant",
    name: "NORTHWIND WORLD ETF",
    isin: BROKER_ISINS.fund,
    quantity: "10",
    price: "25.1234",
    fees: "-1.95",
    amount: "-253.18",
  }),
  fortuneoRow({
    date: "20/10/2026",
    kind: "Encaissement dividende",
    name: "NORTHWIND WORLD ETF",
    isin: BROKER_ISINS.fund,
    // A dividend's count of shares is no trade's quantity: read past.
    quantity: "10",
    fees: "0.63",
    amount: "3.57",
  }),
  fortuneoRow({
    date: "03/11/2026",
    kind: "Vente Comptant",
    name: "NORTHWIND WORLD ETF",
    isin: BROKER_ISINS.fund,
    quantity: "4",
    price: "27.50",
    fees: "1.95",
    amount: "108.05",
  }),
  fortuneoRow({
    date: "30/11/2026",
    kind: "Droits de garde",
    name: "DROITS DE GARDE",
    amount: "2.00",
  }),
];

/**
 * Fortuneo's "Historique des opérations bourse" of a PEA, laid out as a real export of 2026-12 is
 * (#453): no ISIN, the security named in `libellé` alone, a decimal point, every row ended by a
 * `;` (an empty last column). ISO-8859-1, which Windows-1252 writes the same for these characters.
 */
export const FORTUNEO_PEA_HEADER: ReadonlyArray<string> = [
  "libellé",
  "Opération",
  "Place",
  "Date",
  "Qté",
  "Prix d'éxé",
  "Montant brut",
  "Courtage/Prélèvement",
  "Montant net",
  "Devise",
  "",
];

/** The invented fund the PEA's export names, and the ISIN the user gives for it. */
export const FORTUNEO_PEA_FUND = {
  name: "EXAMPLE WORLD INDEX UCITS ETF - Acc EUR ACC",
  isin: BROKER_ISINS.fund,
} as const;

/** A row of the PEA's export: a trade on Euronext Paris, its fees in `Courtage/Prélèvement`. */
export function fortuneoPeaRow(fields: {
  readonly name: string;
  readonly kind: string;
  readonly date: string;
  readonly quantity: string;
  readonly price: string;
  readonly amount: string;
  readonly fees?: string;
}): Array<string> {
  return [
    fields.name,
    fields.kind,
    "Euronext Paris",
    fields.date,
    fields.quantity,
    fields.price,
    fields.amount,
    fields.fees ?? "0.0",
    fields.amount,
    "EUR",
    "",
  ];
}

/** The issue's invented export: two purchases of one fund, newest first, no fees. */
export const FORTUNEO_PEA_ROWS: ReadonlyArray<ReadonlyArray<string>> = [
  fortuneoPeaRow({
    name: FORTUNEO_PEA_FUND.name,
    kind: "Achat Comptant",
    date: "14/10/2026",
    quantity: "12.0",
    price: "6.215",
    amount: "-74.58",
  }),
  fortuneoPeaRow({
    name: FORTUNEO_PEA_FUND.name,
    kind: "Achat Comptant",
    date: "03/09/2026",
    quantity: "8.0",
    price: "6.02",
    amount: "-48.16",
  }),
];

/** The PEA's export of these rows, CRLF, in ISO-8859-1. */
export function fortuneoPeaExport(
  rows: ReadonlyArray<ReadonlyArray<string>> = FORTUNEO_PEA_ROWS,
): Uint8Array {
  return fortuneoExport(rows, FORTUNEO_PEA_HEADER);
}

/**
 * Degiro's `Transactions.csv` in English, its header as guessed: each amount followed by a column
 * with no name holding its currency, `,`, UTF-8.
 */
export const DEGIRO_HEADER: ReadonlyArray<string> = [
  "Date",
  "Time",
  "Product",
  "ISIN",
  "Reference exchange",
  "Venue",
  "Quantity",
  "Price",
  "",
  "Local value",
  "",
  "Value",
  "",
  "Exchange rate",
  "Transaction and/or third",
  "",
  "Total",
  "",
  "Order ID",
];

/** A Degiro export of these rows, every value quoted as Degiro writes them, LF, in UTF-8. */
export function degiroExport(rows: ReadonlyArray<ReadonlyArray<string>>): Uint8Array {
  const quoted = [DEGIRO_HEADER, ...rows].map((row) => row.map((value) => `"${value}"`).join(","));

  return new TextEncoder().encode(`${quoted.join("\n")}\n`);
}

/**
 * Three executions on a Degiro account in euros: a fund bought in euros, a share bought in
 * dollars (its value in euros beside its price), and a sale, whose quantity is negative. In the
 * header's order: Date, Time, Product, ISIN, Reference exchange, Venue, Quantity, Price, its
 * currency, Local value, its currency, Value, its currency, Exchange rate, the fees, their
 * currency, Total, its currency, Order ID.
 */
export const DEGIRO_ROWS: ReadonlyArray<ReadonlyArray<string>> = [
  [
    "06-10-2026",
    "09:05",
    "NORTHWIND WORLD ETF",
    BROKER_ISINS.fund,
    "EAM",
    "XAMS",
    "3",
    "99.5000",
    "EUR",
    "-298.50",
    "EUR",
    "-298.50",
    "EUR",
    "",
    "-2.00",
    "EUR",
    "-300.50",
    "EUR",
    "a1b2c3d4-0000-4000-8000-000000000001",
  ],
  [
    "07-10-2026",
    "15:31",
    "SOUTHWIND HOLDINGS",
    BROKER_ISINS.share,
    "NDQ",
    "XNAS",
    "2",
    "150.00",
    "USD",
    "-300.00",
    "USD",
    "-275.03",
    "EUR",
    "1.0908",
    "-1.00",
    "EUR",
    "-276.03",
    "EUR",
    "a1b2c3d4-0000-4000-8000-000000000002",
  ],
  [
    "03-11-2026",
    "10:12",
    "NORTHWIND WORLD ETF",
    BROKER_ISINS.fund,
    "EAM",
    "XAMS",
    "-1",
    "101.2500",
    "EUR",
    "101.25",
    "EUR",
    "101.25",
    "EUR",
    "",
    "-2.00",
    "EUR",
    "99.25",
    "EUR",
    "a1b2c3d4-0000-4000-8000-000000000003",
  ],
];
