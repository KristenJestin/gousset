import { describe, expect, test } from "vite-plus/test";

import { cardDebitsOf, closingOf } from "./account-blocks";

// #509: a deferred card's first block. Its monthly debit is a transfer in from the current account
// it settles into (docs/data-model.md); any other line is the card's own, a refund included.

const CURRENT = "current-account";

const card = { openingBalanceMinor: 0, settlesIntoAccountId: CURRENT, currency: "EUR" };

/** A line of the card; `from` is the account of its transfer's other side, if it is one. */
const line = (bookedOn: string, amountMinor: number, from: string | null = null) => ({
  bookedOn,
  amountMinor,
  otherSideAccountId: from,
});

const EUR = (minor: number) => ({ minor, currency: "EUR" });

const balanceOf = (lines: ReadonlyArray<{ readonly amountMinor: number }>) =>
  lines.reduce((sum, each) => sum + each.amountMinor, card.openingBalanceMinor);

describe("a deferred card's debits (#509)", () => {
  test("a refund is a line of the card, no debit: in the purchases' figures", () => {
    const lines = [
      line("2026-10-12", -44_035),
      line("2026-10-31", 44_035, CURRENT),
      line("2026-11-03", -4280),
      line("2026-11-05", 1500),
      line("2026-11-20", -2491),
    ];

    const debits = cardDebitsOf(lines, card, balanceOf(lines), "2026-11-01");

    expect(debits.debits).toEqual([{ day: "2026-10-31", amount: EUR(44_035) }]);
    expect(debits.toBeDebited).toEqual(EUR(5271));
    expect(debits.purchases).toBe(2);
    expect(debits.since).toBe("2026-11-01");
    // The month's purchases, net of the refund.
    expect(debits.month).toEqual(EUR(-5271));
  });

  test("a transfer in from another account than the one it settles into is no debit", () => {
    const lines = [line("2026-10-12", -2000), line("2026-10-31", 2000, "savings-account")];
    const debits = cardDebitsOf(lines, card, balanceOf(lines), "2026-11-01");

    expect(debits.debits).toEqual([]);
    expect(debits.since).toBeNull();
  });

  test("purchases between the cut-off and a debit booked later count as what is to be debited", () => {
    // The debit of November 5 pays October's purchases; those of November 2 and 4 wait for the next.
    const lines = [
      line("2026-10-12", -30_000),
      line("2026-10-28", -10_000),
      line("2026-11-02", -2500),
      line("2026-11-04", -1200),
      line("2026-11-05", 40_000, CURRENT),
      line("2026-11-20", -800),
    ];

    const debits = cardDebitsOf(lines, card, balanceOf(lines), "2026-11-01");

    expect(debits.toBeDebited).toEqual(EUR(4500));
    expect(debits.purchases).toBe(3);
    expect(debits.since).toBe("2026-11-02");
  });

  test("the opening balance owed is what the first debit pays first", () => {
    const opening = { ...card, openingBalanceMinor: -49_873 };

    const lines = [
      line("2026-09-30", 49_873, CURRENT),
      line("2026-10-12", -44_035),
      line("2026-10-31", 44_035, CURRENT),
      line("2026-11-03", -4280),
    ];

    const balance = lines.reduce((sum, each) => sum + each.amountMinor, -49_873);
    const debits = cardDebitsOf(lines, opening, balance, "2026-11-01");

    expect(debits.toBeDebited).toEqual(EUR(4280));
    expect(debits.purchases).toBe(1);
    expect(debits.since).toBe("2026-11-01");
    expect(debits.debits.map((each) => each.day)).toEqual(["2026-10-31", "2026-09-30"]);
  });

  test("with debits that pay no purchases' total, counts those booked after the last debit", () => {
    const lines = [
      line("2026-10-12", -30_000),
      line("2026-10-31", 20_000, CURRENT),
      line("2026-11-03", -4280),
    ];

    const debits = cardDebitsOf(lines, card, balanceOf(lines), "2026-11-01");

    expect(debits.toBeDebited).toEqual(EUR(14_280));
    expect(debits.purchases).toBe(1);
    expect(debits.since).toBe("2026-11-01");
  });

  test("with no debit yet, every purchase is to be debited, since none", () => {
    const lines = [line("2026-11-03", -4280), line("2026-11-04", -100)];
    const debits = cardDebitsOf(lines, card, balanceOf(lines), "2026-11-01");

    expect(debits).toEqual({
      toBeDebited: EUR(4380),
      purchases: 2,
      since: null,
      month: EUR(-4380),
      debits: [],
    });
  });
});

// #509: a closed account's first block. The transfer that took its money out is looked for from a
// week before its closing day on, one booked a day or two after it included.
describe("a closed account's closing (#509)", () => {
  const accounts = [{ id: CURRENT, name: "Current account" }];

  test("finds the transfer out booked after its closing day, and nothing left", () => {
    const lines = [
      line("2021-03-02", 50_000),
      line("2026-10-20", 50_000),
      line("2026-11-09", -120_000, CURRENT),
    ];

    expect(closingOf(lines, "2026-11-07", 0, "EUR", accounts)).toEqual({
      left: EUR(0),
      out: {
        day: "2026-11-09",
        amount: EUR(120_000),
        to: { id: CURRENT, name: "Current account" },
      },
      lines: 3,
      first: "2021-03-02",
      last: "2026-11-09",
    });
  });

  test("a transfer out long before its closing is none of its closing", () => {
    const lines = [line("2021-03-02", -5000, CURRENT), line("2026-10-20", 50_000)];

    expect(closingOf(lines, "2026-11-07", 45_000, "EUR", accounts).out).toBeNull();
  });

  test("what is left may be owed: a negative amount", () => {
    const lines = [line("2026-10-20", -3000)];

    expect(closingOf(lines, "2026-11-07", -3000, "EUR", accounts)).toMatchObject({
      left: EUR(-3000),
      out: null,
    });
  });
});
