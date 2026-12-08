import { describe, expect, test } from "vite-plus/test";

import type { Money } from "../month";
import type { SubscriptionCalendar } from "../subscriptions/subscriptions";
import type { MonthOccurrence, PlannedInMonth } from "./month";
import { stillToComeOf } from "./still-to-come";

// Issue #508, decision 7: one list of what is still to come in the month, planned, detected and a
// loan's instalment together, each saying what it will be, and its two sums.

const TODAY = "2026-12-07";

const eur = (minor: number): Money => ({ minor, currency: "EUR" });

const LOOK = { color: null, logo: null };

function occurrence(
  name: string,
  dueOn: string,
  minor: number,
  more: Partial<MonthOccurrence> = {},
): MonthOccurrence {
  return {
    id: `planned:${name}:${dueOn}`,
    source: "planned",
    plannedPaymentId: name,
    name,
    kind: "expense",
    account: { id: "current", name: "Current account", kind: "current" },
    occursOn: dueOn,
    dueOn,
    amount: eur(minor),
    setAside: eur(0),
    state: "to_come",
    paidBy: null,
    ...more,
  };
}

function planned(occurrences: ReadonlyArray<MonthOccurrence>): PlannedInMonth {
  return {
    month: "2026-12",
    today: TODAY,
    occurrences,
    toCome: {
      incomes: eur(0),
      expenses: eur(0),
      elsewhere: [],
      accounts: [
        {
          accountId: "current",
          account: "Current account",
          balance: eur(400_000),
          toCome: eur(-57_042),
          expected: eur(342_958),
        },
      ],
    },
    flags: [],
  };
}

function calendar(items: SubscriptionCalendar["items"]): SubscriptionCalendar {
  return { month: "2026-12", from: "2026-12-01", to: "2027-01-31", asOf: TODAY, items };
}

const detected = (name: string, day: string, kind: "paid" | "due", minor: number) => ({
  id: `${name}:${kind}:${day}`,
  day,
  kind,
  name,
  merchantId: name,
  look: LOOK,
  amount: eur(minor),
  priceRise: null,
});

const MORGAN = planned([
  occurrence("Salary", "2026-12-02", 291_100, {
    kind: "income",
    state: "paid",
    paidBy: {
      id: "salary-line",
      label: "SALARY",
      bookedOn: "2026-12-02",
      amount: eur(291_100),
      difference: eur(0),
      byUser: false,
    },
  }),
  occurrence("Mortgage", "2026-12-10", 102_328, {
    id: "loan:december",
    source: "loan",
    plannedPaymentId: null,
    account: null,
    setAside: eur(59_686),
  }),
  occurrence("Streamly", "2026-12-15", 949),
  occurrence("Weekly magazine", "2026-12-03", 450, { state: "late" }),
  // The next month's, which the calendar holds too: never this month's.
  occurrence("Streamly", "2027-01-15", 949),
]);

const MORGAN_CALENDAR = calendar([
  detected("Glycine Homes", "2026-12-05", "paid", 69_000),
  detected("Riverside Gym", "2026-12-17", "due", 3500),
  detected("Riverside Gym", "2027-01-17", "due", 3500),
]);

describe("stillToComeOf", () => {
  test("planned, detected and a loan's instalment in one list by day, each spent or set aside", () => {
    const coming = stillToComeOf(MORGAN, MORGAN_CALENDAR, eur(189_866), "EUR");

    expect(
      coming.payments.map((each) => [
        each.dueOn,
        each.name,
        each.source,
        each.amount.minor,
        each.spent.minor,
        each.setAside.minor,
      ]),
    ).toEqual([
      ["2026-12-10", "Mortgage", "loan", 102_328, 42_642, 59_686],
      ["2026-12-15", "Streamly", "planned", 949, 949, 0],
      ["2026-12-17", "Riverside Gym", "detected", 3500, 3500, 0],
    ]);

    expect(coming.toSpend).toEqual(eur(47_091));
    expect(coming.toSetAside).toEqual(eur(59_686));
    expect(coming.toReceive).toEqual(eur(0));
  });

  test("after what is planned: what is left once the planned is spent and set aside", () => {
    const coming = stillToComeOf(MORGAN, MORGAN_CALENDAR, eur(189_866), "EUR");

    expect(coming.afterPlanned).toEqual(eur(83_089));
  });

  test("an income to come is received, never spent, and counts in after what is planned", () => {
    const coming = stillToComeOf(
      planned([occurrence("Freelance", "2026-12-20", 50_000, { kind: "income" })]),
      calendar([]),
      eur(10_000),
      "EUR",
    );

    expect(coming.payments[0]?.spent).toEqual(eur(0));
    expect(coming.toReceive).toEqual(eur(50_000));
    expect(coming.afterPlanned).toEqual(eur(60_000));
  });

  // Issue #508, review: a credit to a meal card is restricted money (decision 4), so is one planned.
  test("an income planned to a benefit account is listed, never counted after what is planned", () => {
    const coming = stillToComeOf(
      planned([
        occurrence("Meal credit", "2026-12-20", 22_000, {
          kind: "income",
          account: { id: "meals", name: "Meal card", kind: "benefit" },
        }),
      ]),
      calendar([]),
      eur(10_000),
      "EUR",
    );

    expect(coming.payments.map((each) => each.name)).toEqual(["Meal credit"]);
    expect(coming.toReceive).toEqual(eur(0));
    expect(coming.afterPlanned).toEqual(eur(10_000));
  });

  // Issue #508, the maintainer's decision: what a benefit card pays is no free money's spending.
  test("an expense planned on a benefit account is listed, never to spend from free money", () => {
    const coming = stillToComeOf(
      planned([
        occurrence("Canteen pass", "2026-12-20", 6000, {
          account: { id: "meals", name: "Meal card", kind: "benefit" },
        }),
      ]),
      calendar([]),
      eur(10_000),
      "EUR",
    );

    expect(coming.payments.map((each) => each.name)).toEqual(["Canteen pass"]);
    expect(coming.toSpend).toEqual(eur(0));
    expect(coming.afterPlanned).toEqual(eur(10_000));
  });

  test("what was paid this month folds under it, by day: planned, a loan's and detected alike", () => {
    const coming = stillToComeOf(MORGAN, MORGAN_CALENDAR, eur(189_866), "EUR");

    expect(coming.paid).toEqual([
      { name: "Salary", day: "2026-12-02" },
      { name: "Glycine Homes", day: "2026-12-05" },
    ]);
  });

  test("another currency is listed, never summed nor converted", () => {
    const coming = stillToComeOf(
      planned([
        occurrence("Hosting", "2026-12-20", 1200, { amount: { minor: 1200, currency: "USD" } }),
      ]),
      calendar([]),
      eur(10_000),
      "EUR",
    );

    expect(coming.payments).toHaveLength(1);
    expect(coming.toSpend).toEqual(eur(0));
    expect(coming.afterPlanned).toEqual(eur(10_000));
  });

  test("a past month has nothing still to come, and no figure after what is planned", () => {
    const november = { ...MORGAN, month: "2026-11" };
    const coming = stillToComeOf(november, MORGAN_CALENDAR, eur(10_000), "EUR");

    expect(coming.payments).toEqual([]);
    expect(coming.afterPlanned).toBeNull();
  });

  test("each account's expected end of month is planned's", () => {
    const coming = stillToComeOf(MORGAN, MORGAN_CALENDAR, eur(189_866), "EUR");

    expect(coming.accounts.map((each) => [each.account, each.expected.minor])).toEqual([
      ["Current account", 342_958],
    ]);
  });
});
