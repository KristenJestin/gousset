import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";

import { addDays } from "./balances";
import { balanceMovements } from "./balance-movements";

/** Any amount a ledger holds, kept small enough that thousands of them add up exactly. */
const anyMinor = fc.integer({ min: -1_000_000_000, max: 1_000_000_000 });

/** A day of 2026. */
const anyDay = fc.integer({ min: 0, max: 364 }).map((offset) => addDays("2026-01-01", offset));

describe("balanceMovements", () => {
  test("a balance going from 120 to 80 with a transfer of 50 in gives an expense of 90", () => {
    expect(
      balanceMovements(
        0,
        [
          { day: "2026-09-30", minor: 12_000 },
          { day: "2026-10-31", minor: 8000 },
        ],
        [{ bookedOn: "2026-10-12", amountMinor: 5000 }],
      ),
    ).toEqual([
      { day: "2026-09-30", minor: 12_000 },
      { day: "2026-10-31", minor: -9000 },
    ]);
  });

  test("the first noted balance moves from the opening balance, less every line before it", () => {
    expect(
      balanceMovements(
        2000,
        [{ day: "2026-10-31", minor: 8000 }],
        [
          { bookedOn: "2026-09-01", amountMinor: 1000 },
          { bookedOn: "2026-10-31", amountMinor: 3000 },
        ],
      ),
    ).toEqual([{ day: "2026-10-31", minor: 2000 }]);
  });

  test("a line booked on a noted balance's day is in it; one after the last is in none", () => {
    expect(
      balanceMovements(
        0,
        [
          { day: "2026-10-01", minor: 1000 },
          { day: "2026-11-01", minor: 1000 },
        ],
        [
          { bookedOn: "2026-10-01", amountMinor: 400 },
          { bookedOn: "2026-11-01", amountMinor: -300 },
          { bookedOn: "2026-11-02", amountMinor: 9999 },
        ],
      ),
    ).toEqual([
      { day: "2026-10-01", minor: 600 },
      { day: "2026-11-01", minor: 300 },
    ]);
  });

  test("a wrong note removed leaves no movement on its day, and the closing's is 0.00 from 2,010.00", () => {
    // #274's savings book: opened with 2,000.00, 300.00 out, closed with 1,710.00 out, and a note
    // of 0.00 on 2015-06-30 taken by mistake.
    const transfers = [
      { bookedOn: "2015-05-10", amountMinor: -30_000 },
      { bookedOn: "2020-01-20", amountMinor: -171_000 },
    ];

    const wrong = { day: "2015-06-30", minor: 0 };
    const closing = { day: "2020-01-20", minor: 0 };

    expect(balanceMovements(200_000, [wrong, closing], transfers)).toEqual([
      { day: "2015-06-30", minor: -170_000 },
      { day: "2020-01-20", minor: 171_000 },
    ]);

    expect(balanceMovements(201_000, [closing], transfers)).toEqual([closing]);
  });

  test("no noted balance makes no movement", () => {
    expect(balanceMovements(500, [], [{ bookedOn: "2026-10-01", amountMinor: 400 }])).toEqual([]);
  });

  test("the opening balance, the lines and the movements always add up to each noted balance", () => {
    fc.assert(
      fc.property(
        anyMinor,
        fc.uniqueArray(fc.record({ day: anyDay, minor: anyMinor }), {
          selector: (noted) => noted.day,
          maxLength: 12,
        }),
        fc.array(fc.record({ bookedOn: anyDay, amountMinor: anyMinor }), { maxLength: 30 }),
        (opening, unsorted, lines) => {
          const noted = unsorted.toSorted((a, b) => a.day.localeCompare(b.day));
          const movements = balanceMovements(opening, noted, lines);

          expect(movements.map((each) => each.day)).toEqual(noted.map((each) => each.day));

          for (const balance of noted) {
            const linesUpTo = lines
              .filter((line) => line.bookedOn <= balance.day)
              .reduce((total, line) => total + line.amountMinor, 0);

            const movedUpTo = movements
              .filter((movement) => movement.day <= balance.day)
              .reduce((total, movement) => total + movement.minor, 0);

            expect(opening + linesUpTo + movedUpTo).toBe(balance.minor);
          }
        },
      ),
    );
  });
});
