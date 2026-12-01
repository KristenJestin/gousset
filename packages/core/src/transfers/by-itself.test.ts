import { describe, expect, test } from "vite-plus/test";

import { pairsByItself, pairsMadeByItself } from "./by-itself";
import type { WeighedLine } from "./by-itself";

// Which clear pairs the automatic pairing makes by itself (#211). Every name, label and amount is
// invented.

const line = (
  id: string,
  amountMinor: number,
  label: string,
  more: Partial<WeighedLine> = {},
): WeighedLine => ({
  id,
  accountId: `account-${id}`,
  accountKind: "current",
  currency: "EUR",
  bookedOn: "2026-03-10",
  valueOn: null,
  amountMinor,
  label,
  counterpartyName: null,
  accountName: "Current account",
  institution: "Riverside Bank",
  ...more,
});

const meal = {
  accountKind: "benefit",
  accountName: "MealCard",
  institution: "MealCard",
} satisfies Partial<WeighedLine>;

const perks = {
  accountKind: "benefit",
  accountName: "Works council",
  institution: "PerksHub",
} satisfies Partial<WeighedLine>;

const savings = {
  accountKind: "savings",
  accountName: "Savings account",
  institution: "Riverside Bank",
} satisfies Partial<WeighedLine>;

const card = {
  accountKind: "card",
  accountName: "Deferred card",
  institution: "Riverside Bank",
} satisfies Partial<WeighedLine>;

const paypal = {
  accountKind: "current",
  accountName: "PayPal",
  institution: "PayPal",
} satisfies Partial<WeighedLine>;

const toSavings = line("out", -25_000, "SEPA TRF TO MY SAVINGS");
const intoSavings = line("in", 25_000, "SEPA TRF FROM MY CURRENT", savings);
const fromJane = line("jane", 3000, "INSTANT TRANSFER FROM JANE DOE");

describe("what the automatic pairing makes by itself", () => {
  test("a benefit card's purchase and a third person's transfer of the same amount", () => {
    const purchase = line("purchase", -3000, "GREENMARKET DRIVE", meal);

    expect(pairsByItself(purchase, fromJane)).toBe(false);
    expect(pairsByItself(fromJane, purchase)).toBe(false);
  });

  test("a card payment, with a line on an account that is no card", () => {
    const paid = line("paid", -4200, "CB CORNER CAFE 0310");
    const back = line("back", 4200, "SEPA TRF FROM A FRIEND", savings);
    const cardIn = line("in", 4200, "CARD PAYMENT TO CORNER CAFE");

    expect(pairsByItself(paid, back)).toBe(false);
    expect(pairsByItself(paid, cardIn)).toBe(false);
  });

  test("a card payment that names the other account, the user's PayPal account", () => {
    const paid = line("paid", -2760, "CB PAYPAL *EXAMPLETRAVEL 05/10");
    const funding = line("funding", 2760, "General Card Deposit", paypal);

    expect(pairsByItself(paid, funding)).toBe(true);
  });

  test("a purchase on the card account itself, with a third person's transfer", () => {
    const purchase = line("purchase", -3000, "CB HILLSIDE PHARMACY", card);

    expect(pairsByItself(purchase, fromJane)).toBe(false);
  });

  test("a deferred card's monthly debit, read as a card's words, with the card", () => {
    const debit = line("debit", -4500, "FACTURE CARTE DU 280226");
    const paid = line("paid", 4500, "PAYMENT RECEIVED THANK YOU", card);

    expect(pairsByItself(debit, paid)).toBe(true);
  });

  test("money out of a benefit account whose other side names its issuer", () => {
    const out = line("out", -8000, "REFUND SPORTS CLUB 0042", perks);
    const named = line("in", 8000, "VIR PERKSHUB REFUND 0042");
    const party = line("in", 8000, "VIR SEPA", { counterpartyName: "Perks Hub" });

    expect(pairsByItself(out, named)).toBe(true);
    expect(pairsByItself(out, party)).toBe(true);
  });

  test("money out of a benefit account that names the other account", () => {
    const out = line("out", -5000, "WITHDRAWAL TO RIVERSIDE BANK", meal);
    const into = line("in", 5000, "SEPA CREDIT 0007");

    expect(pairsByItself(out, into)).toBe(true);
  });

  test("money into a benefit account, as before", () => {
    const out = line("out", -5000, "SEPA TRF 0007");
    const into = line("in", 5000, "TOP-UP 0007", meal);

    expect(pairsByItself(out, into)).toBe(true);
  });

  test("a transfer between two of the user's accounts", () => {
    expect(pairsByItself(toSavings, intoSavings)).toBe(true);
  });

  test("the pairs kept are those made by itself, the others wait for the user", () => {
    const purchase = line("purchase", -3000, "GREENMARKET DRIVE", meal);
    const lines = [purchase, fromJane, toSavings, intoSavings];

    const pairs = [
      { outLineId: "purchase", inLineId: "jane" },
      { outLineId: "out", inLineId: "in" },
    ];

    expect(pairsMadeByItself(pairs, lines)).toEqual([{ outLineId: "out", inLineId: "in" }]);
  });
});
