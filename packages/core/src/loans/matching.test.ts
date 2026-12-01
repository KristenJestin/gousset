import { describe, expect, test } from "vite-plus/test";

import { matchInstalments } from "./matching";
import type { DueInstalment, PayingLine } from "./matching";

const march: DueInstalment = {
  id: "march",
  accountId: "home-loan",
  currency: "EUR",
  dueOn: "2026-03-10",
  totalMinor: 64_000,
};

const line = (id: string, bookedOn: string, amountMinor = -64_000): PayingLine => ({
  id,
  accountId: "current",
  currency: "EUR",
  bookedOn,
  amountMinor,
});

describe("matching a loan's instalments to the lines that pay them", () => {
  test("the line of the instalment's amount on its day pays it", () => {
    expect(matchInstalments([march], [line("ech-pret", "2026-03-10")])).toEqual([
      { instalmentId: "march", lineId: "ech-pret" },
    ]);
  });

  test("a line booked the next working day, or a few days early, pays it too", () => {
    expect(matchInstalments([march], [line("monday", "2026-03-15")])).toHaveLength(1);
    expect(matchInstalments([march], [line("early", "2026-03-05")])).toHaveLength(1);
    expect(matchInstalments([march], [line("late", "2026-03-16")])).toEqual([]);
  });

  test("a line of another amount, currency or the loan's own account pays nothing", () => {
    expect(matchInstalments([march], [line("less", "2026-03-10", -63_999)])).toEqual([]);
    expect(matchInstalments([march], [line("in", "2026-03-10", 64_000)])).toEqual([]);

    expect(matchInstalments([march], [{ ...line("usd", "2026-03-10"), currency: "USD" }])).toEqual(
      [],
    );

    expect(
      matchInstalments([march], [{ ...line("own", "2026-03-10"), accountId: "home-loan" }]),
    ).toEqual([]);
  });

  test("two lines that may pay one instalment, or one line two, are left to the user", () => {
    const twoLines = [line("first", "2026-03-10"), line("second", "2026-03-11")];
    const april = { ...march, id: "april", dueOn: "2026-03-14" };

    expect(matchInstalments([march], twoLines)).toEqual([]);
    expect(matchInstalments([march, april], [line("one", "2026-03-12")])).toEqual([]);
  });

  test("each month's line pays its own month", () => {
    const april = { ...march, id: "april", dueOn: "2026-04-10" };

    expect(
      matchInstalments(
        [march, april],
        [line("april-line", "2026-04-10"), line("march-line", "2026-03-10")],
      ),
    ).toEqual([
      { instalmentId: "march", lineId: "march-line" },
      { instalmentId: "april", lineId: "april-line" },
    ]);
  });

  test("an instalment of nothing is paid by no line", () => {
    expect(
      matchInstalments([{ ...march, totalMinor: 0 }], [line("zero", "2026-03-10", 0)]),
    ).toEqual([]);
  });
});
