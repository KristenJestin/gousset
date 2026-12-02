import { readAmount } from "@gousset/import";
import { Effect, Result } from "effect";

import { ScheduleRefused } from "../errors";

// A loan's amortization schedule (#286; docs/data-model.md, "A loan's schedule"): the bank's table,
// one row per instalment, read from the text the user pastes or the CSV file the bank gives, and
// checked before it is kept. Pure: the reads and writes are `./loans.ts`'.

/** One instalment of a loan, as its schedule gives it, in minor units of the loan's currency. */
export type ScheduleRow = {
  readonly dueOn: string;
  readonly interestMinor: number;
  readonly insuranceMinor: number;
  readonly capitalMinor: number;
  /** What is still owed once this instalment is paid. */
  readonly capitalLeftMinor: number;
};

/** A row as the table writes it: its instalment too, when the table has the column. */
export type WrittenRow = ScheduleRow & { readonly instalmentMinor: number | null };

/** The most rows a schedule holds: fifty years of monthly instalments. */
export const MAX_SCHEDULE_ROWS = 600;

/** The longest text a schedule is read from: 600 rows of a wide bank table, and room to spare. */
export const MAX_SCHEDULE_TEXT = 200_000;

/**
 * The most the last row may write off when it closes the debt (#398), in minor units of any
 * currency: a bank rounds each row to the minor unit, so a table's drift is at most half a unit per
 * row, and 100 covers two hundred monthly rows at the worst, sixteen years, far past what rounding
 * does in practice. Past it the gap is a mistake in the table, not a rounding.
 */
export const MAX_WRITTEN_OFF_MINOR = 100;

/** What the last row of a schedule wrote off: the day, and how much, in minor units. */
export type WrittenOff = { readonly dueOn: string; readonly minor: number };

/** What an instalment costs (interest and insurance) and repays (capital): what the bank takes. */
export function instalmentOf(row: ScheduleRow): number {
  return row.interestMinor + row.insuranceMinor + row.capitalMinor;
}

/** What was borrowed, as the first row says: its capital and the capital left after it. */
export function borrowedOf(rows: ReadonlyArray<ScheduleRow>): number {
  const [first] = rows;

  return first === undefined ? 0 : first.capitalMinor + first.capitalLeftMinor;
}

/**
 * What the last row wrote off (#398): the bank's table says 0 is left, and the capital repaid falls
 * short of what was borrowed by a rounding residue. Null when the table chains to the end to the
 * cent. The balance still follows the table, owing nothing once that row is due.
 */
export function writtenOffOf(rows: ReadonlyArray<ScheduleRow>): WrittenOff | null {
  const last = rows.at(-1);

  if (last === undefined || last.capitalLeftMinor !== 0) {
    return null;
  }

  const gap = borrowedOf(rows) - rows.reduce((total, row) => total + row.capitalMinor, 0);

  return gap > 0 ? { dueOn: last.dueOn, minor: gap } : null;
}

/** The columns a schedule's header may name, each by what it holds. */
export type ScheduleColumn = "day" | "instalment" | "interest" | "insurance" | "capital" | "left";

const COLUMNS: ReadonlyArray<ScheduleColumn> = [
  "day",
  "instalment",
  "interest",
  "insurance",
  "capital",
  "left",
];

/**
 * The names a bank gives each column, in English and in French, compared without case, accents nor
 * punctuation. A column of no such name (an instalment's number) is read past.
 */
export const COLUMN_NAMES = {
  day: [
    "date",
    "day",
    "due date",
    "due on",
    "payment date",
    "date echeance",
    "date d echeance",
    "date de l echeance",
    "date de prelevement",
    "date prelevement",
  ],
  instalment: [
    "instalment",
    "installment",
    "payment",
    "monthly payment",
    "amount",
    "total",
    "echeance",
    "montant",
    "montant echeance",
    "montant de l echeance",
    "mensualite",
  ],
  interest: ["interest", "interests", "interet", "interets"],
  insurance: ["insurance", "assurance", "assurances", "assurance emprunteur"],
  capital: [
    "capital",
    "principal",
    "principal repaid",
    "capital repaid",
    "capital rembourse",
    "capital amorti",
    "amortissement",
  ],
  left: [
    "capital left",
    "remaining capital",
    "capital remaining",
    "remaining balance",
    "outstanding",
    "outstanding balance",
    "balance",
    "capital restant",
    "capital restant du",
    "restant du",
    "capital du",
    "solde",
  ],
} satisfies { readonly [Column in ScheduleColumn]: ReadonlyArray<string> };

/** The columns a schedule cannot do without. */
const REQUIRED: ReadonlyArray<ScheduleColumn> = ["day", "interest", "capital", "left"];

/** A header's name as compared: lower case, no accent, words apart. */
function comparable(name: string): string {
  return name
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, " ")
    .trim();
}

/** The column a header's name says, if any. */
function columnOf(name: string): ScheduleColumn | undefined {
  const compared = comparable(name);

  return COLUMNS.find((column) => COLUMN_NAMES[column].includes(compared));
}

/** What separates a line's fields: a tab (pasted from a spreadsheet), else `;`, else `,`. */
function delimiterOf(header: string): string {
  if (header.includes("\t")) {
    return "\t";
  }

  return header.includes(";") ? ";" : ",";
}

/** A line's fields, a field in double quotes holding the delimiter or `""` for a quote. */
export function fieldsOf(line: string, delimiter: string): ReadonlyArray<string> {
  const fields: Array<string> = [];
  let current = "";
  let quoted = false;
  let index = 0;

  while (index < line.length) {
    const char = line.charAt(index);
    const next = line.charAt(index + 1);

    if (quoted && char === '"' && next === '"') {
      current += '"';
      index += 2;
    } else {
      if (char === '"') {
        quoted = !quoted;
      } else if (char === delimiter && !quoted) {
        fields.push(current.trim());
        current = "";
      } else {
        current += char;
      }

      index += 1;
    }
  }

  fields.push(current.trim());

  return fields;
}

/** `YYYY-MM-DD` when the year, month and day name a day of the calendar. */
function calendarDayOf(year: number, month: number, day: number): string | undefined {
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }

  return date.toISOString().slice(0, 10);
}

/**
 * The day a schedule writes: `2026-03-10`, or the day first, as European banks write it, with a
 * slash, a dot or a dash (`10/03/2026`, `10.03.2026`). A month first (`03/10/2026`) is read as a
 * day first: a schedule's every row is checked to follow the one before, which catches most of it.
 */
export function scheduleDayOf(text: string): string | undefined {
  const written = text.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(written);

  if (iso !== null) {
    return calendarDayOf(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }

  const dayFirst = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(written);

  return dayFirst === null
    ? undefined
    : calendarDayOf(Number(dayFirst[3]), Number(dayFirst[2]), Number(dayFirst[1]));
}

/** A field's text cut to 40 characters, for a refusal that quotes it. */
function excerpt(text: string): string {
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

/**
 * An amount a schedule writes, in minor units of `currency`: its sign read past (a table writes
 * what is paid, either way), a currency sign or code beside it dropped, thousands grouped as any
 * bank groups them (`1 234,56`, `1,234.56`). A cell left empty is nothing.
 */
const amountOf = (text: string, currency: string, row: number, column: string) => {
  const written = text
    .replaceAll(/[€$£¥]/g, "")
    .replaceAll(currency, "")
    .trim();

  const detail = `${column}: ${excerpt(text)}`;

  if (written === "") {
    return Effect.succeed(0);
  }

  return readAmount({ field: column, text: written, line: row }, currency, "qif").pipe(
    Effect.map((minor) => Math.abs(minor)),
    Effect.mapError(() => new ScheduleRefused({ reason: "amount", row, detail })),
  );
};

/** Where each column stands in the header, and the header's own names for the refusals. */
type HeaderPlace = {
  readonly at: { readonly [Column in ScheduleColumn]?: number };
  readonly names: ReadonlyArray<string>;
};

function headerOf(fields: ReadonlyArray<string>): HeaderPlace {
  const at: { [Column in ScheduleColumn]?: number } = {};

  for (const [index, name] of fields.entries()) {
    const column = columnOf(name);

    if (column !== undefined && at[column] === undefined) {
      at[column] = index;
    }
  }

  return { at, names: fields };
}

/**
 * The rows a pasted schedule or a bank's CSV file writes, in minor units of `currency`: a header
 * naming its columns (`COLUMN_NAMES`), then one line per instalment; blank lines are read past.
 * Refused (`ScheduleRefused`) when a column it needs is missing, or a day or an amount cannot be
 * read, and before anything is cut for a text past `MAX_SCHEDULE_TEXT`; nothing is checked between
 * rows here (`checkSchedule` does).
 */
export const readSchedule = (text: string, currency: string) =>
  Effect.gen(function* () {
    if (text.length > MAX_SCHEDULE_TEXT) {
      return yield* new ScheduleRefused({ reason: "too_many" });
    }

    const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
    const [header, ...data] = lines;

    if (header === undefined || data.length === 0) {
      return yield* new ScheduleRefused({ reason: "empty" });
    }

    if (data.length > MAX_SCHEDULE_ROWS) {
      return yield* new ScheduleRefused({ reason: "too_many" });
    }

    const delimiter = delimiterOf(header);
    const place = headerOf(fieldsOf(header, delimiter));
    const missing = REQUIRED.filter((column) => place.at[column] === undefined);

    if (missing.length > 0) {
      return yield* new ScheduleRefused({ reason: "columns", detail: missing.join(", ") });
    }

    const rows: Array<WrittenRow> = [];

    for (const [index, line] of data.entries()) {
      const row = index + 1;
      const fields = fieldsOf(line, delimiter);
      const cell = (column: ScheduleColumn) => fields[place.at[column] ?? -1] ?? "";
      const name = (column: ScheduleColumn) => place.names[place.at[column] ?? -1] ?? column;
      const dueOn = scheduleDayOf(cell("day"));

      if (dueOn === undefined) {
        return yield* new ScheduleRefused({ reason: "day", row, detail: excerpt(cell("day")) });
      }

      const instalment =
        place.at.instalment === undefined || cell("instalment") === ""
          ? null
          : yield* amountOf(cell("instalment"), currency, row, name("instalment"));

      rows.push({
        dueOn,
        instalmentMinor: instalment,
        interestMinor: yield* amountOf(cell("interest"), currency, row, name("interest")),
        insuranceMinor:
          place.at.insurance === undefined
            ? 0
            : yield* amountOf(cell("insurance"), currency, row, name("insurance")),
        capitalMinor: yield* amountOf(cell("capital"), currency, row, name("capital")),
        capitalLeftMinor: yield* amountOf(cell("left"), currency, row, name("left")),
      });
    }

    return rows;
  });

/**
 * A schedule's rows checked against each other, kept as they come: days that follow one another,
 * each instalment (when the table gives it) its interest, insurance and capital to the cent, and
 * each capital left the one before less this row's capital, what was borrowed (`borrowedOf`) never
 * passed. The last row alone may close the debt at 0 with a rounding gap of `MAX_WRITTEN_OFF_MINOR`
 * at most (`writtenOffOf`). The first refusal names its row.
 */
export function checkSchedule(
  rows: ReadonlyArray<WrittenRow>,
): Result.Result<ReadonlyArray<ScheduleRow>, ScheduleRefused> {
  if (rows.length === 0) {
    return Result.fail(new ScheduleRefused({ reason: "empty" }));
  }

  if (rows.length > MAX_SCHEDULE_ROWS) {
    return Result.fail(new ScheduleRefused({ reason: "too_many" }));
  }

  const borrowed = borrowedOf(rows);
  let before: WrittenRow | undefined;
  let repaid = 0;

  for (const [index, written] of rows.entries()) {
    const row = index + 1;

    const amounts = [
      written.interestMinor,
      written.insuranceMinor,
      written.capitalMinor,
      written.capitalLeftMinor,
    ];

    if (amounts.some((minor) => !Number.isSafeInteger(minor) || minor < 0)) {
      return Result.fail(new ScheduleRefused({ reason: "amount", row }));
    }

    if (before !== undefined && written.dueOn <= before.dueOn) {
      return Result.fail(new ScheduleRefused({ reason: "order", row, detail: written.dueOn }));
    }

    if (written.instalmentMinor !== null && written.instalmentMinor !== instalmentOf(written)) {
      return Result.fail(new ScheduleRefused({ reason: "sum", row }));
    }

    repaid += written.capitalMinor;

    if (repaid > borrowed) {
      return Result.fail(new ScheduleRefused({ reason: "over_borrowed", row }));
    }

    // Only the last row may close the debt with a rounding gap, within the bound (#398).
    const gap = borrowed - repaid - written.capitalLeftMinor;
    const writtenOff = index === rows.length - 1 && written.capitalLeftMinor === 0;

    if (gap !== 0 && !(writtenOff && gap <= MAX_WRITTEN_OFF_MINOR)) {
      return Result.fail(new ScheduleRefused({ reason: "capital_left", row }));
    }

    before = written;
  }

  return Result.succeed(
    rows.map((row) => ({
      dueOn: row.dueOn,
      interestMinor: row.interestMinor,
      insuranceMinor: row.insuranceMinor,
      capitalMinor: row.capitalMinor,
      capitalLeftMinor: row.capitalLeftMinor,
    })),
  );
}

/** A schedule read from its text, then checked (`readSchedule`, `checkSchedule`). */
export const scheduleOf = (text: string, currency: string) =>
  readSchedule(text, currency).pipe(
    Effect.flatMap((rows) => Effect.fromResult(checkSchedule(rows))),
  );

/**
 * The negation of a balance, so that a balance of 0 stays 0: `-0` would print as `-0.00 EUR`
 * (a loan that owes nothing, #398).
 */
export function owed(balance: number): number {
  return balance === 0 ? 0 : -balance;
}

/**
 * What a loan owes at the end of `day`, as its schedule says: the capital left after the latest
 * instalment due on or before it, or, before the first, what was borrowed. Negative, as a loan's
 * balance is (docs/data-model.md, "Money").
 */
export function scheduledBalanceAt(rows: ReadonlyArray<ScheduleRow>, day: string): number {
  let left = borrowedOf(rows);

  for (const row of rows) {
    if (row.dueOn > day) {
      break;
    }

    left = row.capitalLeftMinor;
  }

  return owed(left);
}
