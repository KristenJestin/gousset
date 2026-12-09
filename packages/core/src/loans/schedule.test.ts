import { Effect, Result } from "effect";
import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";

import {
  checkSchedule,
  dayBeforeFirst,
  fieldsOf,
  instalmentOf,
  MAX_WRITTEN_OFF_MINOR,
  owed,
  owedBeforeFirst,
  readSchedule,
  repaidOf,
  scheduleDayOf,
  scheduleOf,
  scheduledBalanceAt,
  startsMidLoan,
  tableOf,
  writtenOffOf,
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
    expect(owedBeforeFirst(rows)).toBe(12_000_000);
    expect(scheduledBalanceAt(rows, "2026-01-31")).toBe(-12_000_000);
    expect(scheduledBalanceAt(rows, "2026-03-09")).toBe(-11_959_271);
    expect(scheduledBalanceAt(rows, "2026-03-10")).toBe(-11_918_471);
    expect(scheduledBalanceAt(rows, "2030-01-01")).toBe(-11_877_600);
  });
});

// The invented zero-rate loan of #398: 91.20 EUR a month on the 5th, whose last row writes off
// the cents rounding left, as a bank's table prints it.
const ROUNDED = [
  "date;capital;interest;insurance;instalment;capital left",
  "05/05/2034;91,05;0,00;0,15;91,20;91,47",
  "05/06/2034;91,08;0,00;0,12;91,20;0,00",
].join("\n");

/** A table of `rows` instalments of 100.00 whose last row says 0.00 left but repays `last`. */
const closing = (last: number, gap: number): Array<WrittenRow> => [
  {
    dueOn: "2034-05-05",
    instalmentMinor: null,
    interestMinor: 0,
    insuranceMinor: 0,
    capitalMinor: 10_000,
    capitalLeftMinor: last + gap,
  },
  {
    dueOn: "2034-06-05",
    instalmentMinor: null,
    interestMinor: 0,
    insuranceMinor: 0,
    capitalMinor: last,
    capitalLeftMinor: 0,
  },
];

describe("a last row that writes off a rounding gap", () => {
  test("is accepted: the bank's table is kept as it prints it, the gap named, nothing left owed", () => {
    const rows = read(ROUNDED);

    expect(rows.map((row) => row.capitalLeftMinor)).toEqual([9147, 0]);
    expect(rows.map((row) => row.capitalMinor)).toEqual([9105, 9108]);
    expect(writtenOffOf(rows)).toEqual({ dueOn: "2034-06-05", minor: 39 });
    expect(scheduledBalanceAt(rows, "2034-05-05")).toBe(-9147);
    expect(scheduledBalanceAt(rows, "2034-06-05")).toBe(0);
  });

  test("says 0, never -0, for a balance of 0 (a loan that owes nothing shows 0.00 EUR)", () => {
    expect(Object.is(owed(0), 0)).toBe(true);
    expect(owed(-9147)).toBe(9147);
    expect(owed(9147)).toBe(-9147);
  });

  test("is no gap when the table chains to the cent", () => {
    expect(writtenOffOf(read(PASTED))).toBeNull();
    expect(writtenOffOf([])).toBeNull();
  });

  test("is accepted up to the bound, refused above it, at its row", () => {
    expect(Result.isSuccess(checkSchedule(closing(5000, MAX_WRITTEN_OFF_MINOR)))).toBe(true);

    const checked = checkSchedule(closing(5000, MAX_WRITTEN_OFF_MINOR + 1));

    expect(Result.isFailure(checked) ? checked.failure : null).toMatchObject({
      reason: "capital_left",
      row: 2,
    });
  });

  test("is refused on any row but the last, however small the gap", () => {
    const [first, second] = closing(5000, 1);

    if (first === undefined || second === undefined) {
      throw new Error("The invented schedule has two rows.");
    }

    // The second row writes off one cent, then a third follows it.
    const checked = checkSchedule([
      first,
      second,
      { ...second, dueOn: "2034-07-05", capitalMinor: 0, capitalLeftMinor: 0 },
    ]);

    expect(Result.isFailure(checked) ? checked.failure : null).toMatchObject({
      reason: "capital_left",
      row: 2,
    });
  });

  test("is refused when the last row's capital left is not 0 and not the chain", () => {
    const [first, last] = closing(5000, 0);

    if (first === undefined || last === undefined) {
      throw new Error("The invented schedule has two rows.");
    }

    const checked = checkSchedule([first, { ...last, capitalLeftMinor: 1 }]);

    expect(Result.isFailure(checked) ? checked.failure : null).toMatchObject({
      reason: "capital_left",
      row: 2,
    });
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
        const borrowed = owedBeforeFirst(rows);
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

/**
 * A schedule whose last row writes off `gap` cents: every row before it chains to the cent. Two
 * rows at least: what was borrowed is the first row's, so a lone row has no gap to tell.
 */
const anyRoundedSchedule = (gaps: fc.Arbitrary<number>, minRows = 2) =>
  fc
    .tuple(
      fc.array(fc.record({ interest: anyPart, capital: anyPart }), {
        minLength: minRows,
        maxLength: 60,
      }),
      gaps,
    )
    .map(([parts, gap]) => {
      let left = parts.reduce((total, part) => total + part.capital, 0) + gap;

      return parts.map((part, index): WrittenRow => {
        left -= part.capital;

        return {
          dueOn: new Date(Date.UTC(2026, index, 10)).toISOString().slice(0, 10),
          instalmentMinor: part.interest + part.capital,
          interestMinor: part.interest,
          insuranceMinor: 0,
          capitalMinor: part.capital,
          // Only the last row says 0.00 left, though `gap` is still owed by the chain.
          capitalLeftMinor: index === parts.length - 1 ? 0 : left,
        };
      });
    });

describe("a schedule that writes off a rounding gap on its last row", () => {
  test("is kept as printed, names the gap and its day, and owes nothing once its last row is due", () => {
    fc.assert(
      fc.property(
        anyRoundedSchedule(fc.integer({ min: 1, max: MAX_WRITTEN_OFF_MINOR })),
        (rows) => {
          const checked = checkSchedule(rows);
          const kept = Result.isSuccess(checked) ? checked.success : [];
          const last = rows.at(-1);

          const gap =
            owedBeforeFirst(rows) - rows.reduce((total, row) => total + row.capitalMinor, 0);

          expect(kept.map((row) => row.capitalLeftMinor)).toEqual(
            rows.map((row) => row.capitalLeftMinor),
          );

          expect(writtenOffOf(kept)).toEqual({ dueOn: last?.dueOn, minor: gap });
          expect(scheduledBalanceAt(kept, last?.dueOn ?? "")).toBe(0);
        },
      ),
    );
  });

  test("is refused, at its last row, once the gap passes the bound", () => {
    fc.assert(
      fc.property(
        anyRoundedSchedule(fc.integer({ min: MAX_WRITTEN_OFF_MINOR + 1, max: 100_000 })),
        (rows) => {
          const checked = checkSchedule(rows);

          expect(Result.isFailure(checked) ? checked.failure : null).toMatchObject({
            reason: "capital_left",
            row: rows.length,
          });
        },
      ),
    );
  });

  test("is refused when a row before the last is the one that does not chain", () => {
    fc.assert(
      fc.property(
        anyRoundedSchedule(fc.integer({ min: 0, max: MAX_WRITTEN_OFF_MINOR }), 3),
        fc.nat(),
        (rows, pick) => {
          // Neither the first row, which says what was borrowed, nor the last, which may write off.
          const at = 1 + (pick % (rows.length - 2));

          const broken = rows.map((row, index) =>
            index === at ? { ...row, capitalLeftMinor: row.capitalLeftMinor + 1 } : row,
          );

          const checked = checkSchedule(broken);

          expect(Result.isFailure(checked) ? checked.failure : null).toMatchObject({
            reason: "capital_left",
            row: at + 1,
          });
        },
      ),
    );
  });
});

// The invented table of #396: a home loan of 150,000.00 EUR taken in 2023, whose bank hands out in
// 2026 the instalments still to come, from the 38th.
const MID_LOAN = [
  "N°;Date;Mensualité;Intérêts;Assurance;Capital amorti;Capital restant dû",
  "38;05/09/2026;720,00;376,56;42,00;301,44;132 418,70",
  "39;05/10/2026;720,00;375,71;42,00;302,29;132 116,41",
].join("\n");

const tableRead = (text: string) => Effect.runSync(tableOf(text, "EUR"));

/** The first row's number of a one-row table whose number column is named `header`. */
const named = (header: string, first = "7") =>
  tableRead(
    [`${header};date;interest;capital;capital left`, `${first};2026-09-05;1;1;9`].join("\n"),
  ).firstNumber;

describe("a table that starts mid-loan (#396)", () => {
  test("repays what was borrowed less what is owed when the loan's figure is known (#509)", () => {
    const { rows } = tableRead(MID_LOAN);
    const owedNow = -scheduledBalanceAt(rows, "2026-09-05");

    // 150,000.00 borrowed, 132,418.70 owed: 17,581.30 repaid, not the first row's 301.44 alone.
    expect(repaidOf(15_000_000, owedNow, 30_144)).toEqual({
      minor: 15_000_000 - 13_241_870,
      sinceTableStart: false,
    });
  });

  test("repays, with no loan's figure, what its rows repaid since the table's start (#509)", () => {
    expect(repaidOf(null, 13_241_870, 30_144)).toEqual({ minor: 30_144, sinceTableStart: true });
  });

  test("its number column says which instalment the first row is", () => {
    expect(tableRead(MID_LOAN).firstNumber).toBe(38);
    expect(tableRead(BANK_CSV).firstNumber).toBe(1);
    expect(tableRead(PASTED).firstNumber).toBeNull();
  });

  test("the number column goes by its English and French names, and a number unread is none", () => {
    expect(
      ["No.", "Number", "Instalment no", "Numéro", "Échéance n°", "Rang"].map((header) =>
        named(header),
      ),
    ).toEqual([7, 7, 7, 7, 7, 7]);

    expect(named("N°", "")).toBeNull();
    expect(named("N°", "7a")).toBeNull();
  });

  test("starts mid-loan when its first row is not instalment 1, or when the user says so", () => {
    expect(startsMidLoan(38, false)).toBe(true);
    expect(startsMidLoan(1, false)).toBe(false);
    expect(startsMidLoan(null, false)).toBe(false);
    expect(startsMidLoan(null, true)).toBe(true);
    expect(startsMidLoan(1, true)).toBe(true);
  });

  test("owes before its first row the capital that row starts from, never called borrowed", () => {
    const { rows } = tableRead(MID_LOAN);

    expect(owedBeforeFirst(rows)).toBe(13_272_014);
    expect(scheduledBalanceAt(rows, "2026-09-04")).toBe(-13_272_014);
    expect(scheduledBalanceAt(rows, "2026-09-05")).toBe(-13_241_870);
  });

  test("dates that capital the instalment before its first: a period earlier, the period its rows keep", () => {
    expect(dayBeforeFirst(tableRead(MID_LOAN).rows)).toBe("2026-08-05");

    const row = { interestMinor: 0, insuranceMinor: 0, capitalMinor: 1, capitalLeftMinor: 1 };

    // One row: a month before. Quarterly rows: three. The day held to the month's last.
    expect(dayBeforeFirst([{ ...row, dueOn: "2026-09-05" }])).toBe("2026-08-05");
    expect(
      dayBeforeFirst([
        { ...row, dueOn: "2026-01-10" },
        { ...row, dueOn: "2026-04-10" },
      ]),
    ).toBe("2025-10-10");
    expect(dayBeforeFirst([{ ...row, dueOn: "2026-03-31" }])).toBe("2026-02-28");
    expect(dayBeforeFirst([])).toBeNull();
  });

  test("dates it on a day of the calendar before the first row's, whatever the rows' days", () => {
    const anyDay = fc
      .date({
        min: new Date(Date.UTC(1990, 0, 1)),
        max: new Date(Date.UTC(2090, 11, 31)),
        noInvalidDate: true,
      })
      .map((date) => date.toISOString().slice(0, 10));

    fc.assert(
      fc.property(fc.array(anyDay, { minLength: 1, maxLength: 4 }), (days) => {
        const sorted = [...new Set(days)].toSorted();

        const rows = sorted.map((dueOn) => ({
          dueOn,
          interestMinor: 0,
          insuranceMinor: 0,
          capitalMinor: 0,
          capitalLeftMinor: 0,
        }));

        const before = dayBeforeFirst(rows);

        expect(before).not.toBeNull();
        expect(scheduleDayOf(before ?? "")).toBe(before);
        expect((before ?? "") < (sorted[0] ?? "")).toBe(true);
      }),
    );
  });

  test("still writes off the rounding gap of its last row, from the capital owed before its first", () => {
    const { rows } = tableRead(
      [
        "no;date;interest;capital;capital left",
        "239;05/05/2034;0,00;91,05;91,47",
        "240;05/06/2034;0,00;91,08;0,00",
      ].join("\n"),
    );

    expect(writtenOffOf(rows)).toEqual({ dueOn: "2034-06-05", minor: 39 });
  });
});
