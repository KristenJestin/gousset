import { Effect, Result } from "effect";
import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";

import {
  borrowedOf,
  checkSchedule,
  fieldsOf,
  instalmentOf,
  readSchedule,
  scheduleDayOf,
  scheduleOf,
  scheduledBalanceAt,
} from "./schedule";
import type { ScheduleRow, WrittenRow } from "./schedule";

// The invented home loan of #286: 120,000.00 EUR at 2.1 % over 20 years, 640.00 EUR on the 10th.
const PASTED = [
  "Date\tInstalment\tInterest\tInsurance\tCapital\tCapital left",
  "10/02/2026\t640.00\t207.71\t25.00\t407.29\t119,592.71",
  "10/03/2026\t640.00\t207.00\t25.00\t408.00\t119,184.71",
  "10/04/2026\t640.00\t206.29\t25.00\t408.71\t118,776.00",
].join("\n");

const BANK_CSV = [
  '"N°";"Date d\'échéance";"Montant échéance";"Intérêts";"Assurance";"Capital amorti";"Capital restant dû"',
  '1;10/02/2026;"640,00 €";"207,71";"25,00";"407,29";"119 592,71"',
  '2;10/03/2026;"640,00 €";"207,00";"25,00";"408,00";"119 184,71"',
  "",
].join("\r\n");

const read = (text: string) => Effect.runSync(scheduleOf(text, "EUR"));
const refused = (text: string) => Effect.runSync(Effect.flip(scheduleOf(text, "EUR")));

const written = (row: ScheduleRow, instalmentMinor: number | null = null): WrittenRow => ({
  ...row,
  instalmentMinor,
});

describe("reading a schedule", () => {
  test("a table pasted from a spreadsheet gives its rows in cents, its days as days", () => {
    expect(read(PASTED)).toEqual([
      {
        dueOn: "2026-02-10",
        interestMinor: 20_771,
        insuranceMinor: 2500,
        capitalMinor: 40_729,
        capitalLeftMinor: 11_959_271,
      },
      {
        dueOn: "2026-03-10",
        interestMinor: 20_700,
        insuranceMinor: 2500,
        capitalMinor: 40_800,
        capitalLeftMinor: 11_918_471,
      },
      {
        dueOn: "2026-04-10",
        interestMinor: 20_629,
        insuranceMinor: 2500,
        capitalMinor: 40_871,
        capitalLeftMinor: 11_877_600,
      },
    ]);
  });

  test("a French bank's CSV: its headers, quotes, decimal commas, spaces and euro signs", () => {
    const rows = read(BANK_CSV).map((row) => [row.dueOn, row.capitalMinor, row.capitalLeftMinor]);

    expect(rows).toEqual([
      ["2026-02-10", 40_729, 11_959_271],
      ["2026-03-10", 40_800, 11_918_471],
    ]);
  });

  test("a table without insurance or instalment columns reads insurance as nothing", () => {
    const rows = read(
      ["date,interest,capital,remaining balance", "2026-03-10,207.00,408.00,1592.00"].join("\n"),
    );

    expect(rows).toEqual([
      {
        dueOn: "2026-03-10",
        interestMinor: 20_700,
        insuranceMinor: 0,
        capitalMinor: 40_800,
        capitalLeftMinor: 159_200,
      },
    ]);
  });

  test("a header missing what a schedule needs is refused, naming what is missing", () => {
    const error = refused(["date;instalment;interest", "2026-03-10;640,00;207,00"].join("\n"));

    expect(error.reason).toBe("columns");
    expect(error.detail).toBe("capital, left");
  });

  test("a day or an amount that cannot be read is refused at its row", () => {
    const header = "date;interest;capital;capital left";

    expect(refused([header, "2026-02-10;1;1;2", "31/02/2026;1;1;1"].join("\n"))).toMatchObject({
      reason: "day",
      row: 2,
    });

    expect(refused([header, "2026-02-10;one;1;2"].join("\n"))).toMatchObject({
      reason: "amount",
      row: 1,
    });
  });

  test("nothing but a header is refused as empty", () => {
    expect(refused("date;interest;capital;capital left\n\n").reason).toBe("empty");
  });

  test("a field in quotes keeps its delimiter, and two quotes are one", () => {
    expect(fieldsOf('a;"b;c";"say ""hi"""', ";")).toEqual(["a", "b;c", 'say "hi"']);
  });

  test("days are read year first, or day first with a slash, a dot or a dash", () => {
    const days = ["2026-03-10", "10/03/2026", "10.03.2026", "1-3-2026"];

    expect(days.map((day) => scheduleDayOf(day))).toEqual([
      "2026-03-10",
      "2026-03-10",
      "2026-03-10",
      "2026-03-01",
    ]);

    expect(scheduleDayOf("2026-02-30")).toBeUndefined();
  });
});

describe("checking a schedule", () => {
  const rows = read(PASTED);

  test("an instalment that is not its interest, insurance and capital is refused at its row", () => {
    const [first, second] = rows;

    if (first === undefined || second === undefined) {
      throw new Error("The invented schedule has two rows.");
    }

    const checked = checkSchedule([written(first, 64_000), written(second, 63_999)]);

    expect(Result.isFailure(checked) ? checked.failure : null).toMatchObject({
      reason: "sum",
      row: 2,
    });
  });

  test("a capital left that is not the one before less the capital is refused", () => {
    const [first, second] = rows;

    if (first === undefined || second === undefined) {
      throw new Error("The invented schedule has two rows.");
    }

    const checked = checkSchedule([
      written(first),
      written({ ...second, capitalLeftMinor: second.capitalLeftMinor + 1 }),
    ]);

    expect(Result.isFailure(checked) ? checked.failure : null).toMatchObject({
      reason: "capital_left",
      row: 2,
    });
  });

  test("capital repaid beyond what was borrowed is refused at the row that passes it", () => {
    const checked = checkSchedule([
      written({
        dueOn: "2026-02-10",
        interestMinor: 0,
        insuranceMinor: 0,
        capitalMinor: 600,
        capitalLeftMinor: 400,
      }),
      written({
        dueOn: "2026-03-10",
        interestMinor: 0,
        insuranceMinor: 0,
        capitalMinor: 500,
        capitalLeftMinor: 0,
      }),
    ]);

    expect(Result.isFailure(checked) ? checked.failure : null).toMatchObject({
      reason: "over_borrowed",
      row: 2,
    });
  });

  test("days must follow one another", () => {
    const [first, second] = rows;

    if (first === undefined || second === undefined) {
      throw new Error("The invented schedule has two rows.");
    }

    const checked = checkSchedule([written(second), written(first)]);

    expect(Result.isFailure(checked) ? checked.failure : null).toMatchObject({
      reason: "order",
      row: 2,
    });
  });

  test("the loan's balance is the capital left of the latest instalment due, what was borrowed before", () => {
    expect(borrowedOf(rows)).toBe(12_000_000);
    expect(scheduledBalanceAt(rows, "2026-01-31")).toBe(-12_000_000);
    expect(scheduledBalanceAt(rows, "2026-03-09")).toBe(-11_959_271);
    expect(scheduledBalanceAt(rows, "2026-03-10")).toBe(-11_918_471);
    expect(scheduledBalanceAt(rows, "2030-01-01")).toBe(-11_877_600);
  });
});

/** An amount in cents, written in euros as a bank's table writes it. */
const euros = (minor: number) => (minor / 100).toFixed(2);

/** Any part of an instalment, in cents. */
const anyPart = fc.integer({ min: 0, max: 500_000 });

/** A schedule that adds up: what was borrowed, then each month's interest, insurance, capital. */
const anySchedule = fc
  .array(fc.record({ interest: anyPart, insurance: anyPart, capital: anyPart }), {
    minLength: 1,
    maxLength: 60,
  })
  .chain((parts) =>
    fc.integer({ min: 0, max: 10_000_000 }).map((extra) => {
      const borrowed = parts.reduce((total, part) => total + part.capital, 0) + extra;
      let left = borrowed;

      return parts.map((part, index): WrittenRow => {
        left -= part.capital;

        return {
          dueOn: new Date(Date.UTC(2026, index, 10)).toISOString().slice(0, 10),
          instalmentMinor: part.interest + part.insurance + part.capital,
          interestMinor: part.interest,
          insuranceMinor: part.insurance,
          capitalMinor: part.capital,
          capitalLeftMinor: left,
        };
      });
    }),
  );

describe("a schedule that adds up", () => {
  test("is kept, and each instalment is its expense and its capital to the cent", () => {
    fc.assert(
      fc.property(anySchedule, (rows) => {
        const checked = checkSchedule(rows);

        expect(Result.isSuccess(checked)).toBe(true);

        for (const row of Result.isSuccess(checked) ? checked.success : []) {
          const expense = row.interestMinor + row.insuranceMinor;

          expect(expense + row.capitalMinor).toBe(instalmentOf(row));
        }
      }),
    );
  });

  test("owes, on each instalment's day, what was borrowed less the capital repaid so far", () => {
    fc.assert(
      fc.property(anySchedule, (rows) => {
        const borrowed = borrowedOf(rows);
        let repaid = 0;

        for (const row of rows) {
          repaid += row.capitalMinor;

          // Owed in full, the balance is 0, never -0.
          expect(scheduledBalanceAt(rows, row.dueOn)).toBe(repaid - borrowed);
        }
      }),
    );
  });

  test("reads back from its own text as it was written", () => {
    fc.assert(
      fc.property(anySchedule, (rows) => {
        const text = [
          "date;instalment;interest;insurance;capital;capital left",
          ...rows.map((row) =>
            [
              row.dueOn,
              euros(row.instalmentMinor ?? 0),
              euros(row.interestMinor),
              euros(row.insuranceMinor),
              euros(row.capitalMinor),
              euros(row.capitalLeftMinor),
            ].join(";"),
          ),
        ].join("\n");

        expect(Effect.runSync(readSchedule(text, "EUR"))).toEqual(rows);
      }),
    );
  });
});
