import { describe, expect, test } from "vite-plus/test";

import type { MonthFlag, Money } from "../month";
import type { CalendarItem } from "../subscriptions/detection";
import { plannedFlagsOf } from "./month";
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

const detected = (name: string, day: string, kind: "paid" | "due", minor: number) => ({
  id: `${name}:${kind}:${day}`,
  day,
  kind,
  name,
  subscriptionId: name,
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

const MORGAN_RECURRING: ReadonlyArray<CalendarItem> = [
  detected("Glycine Homes", "2026-12-05", "paid", 69_000),
  detected("Riverside Gym", "2026-12-17", "due", 3500),
  detected("Riverside Gym", "2027-01-17", "due", 3500),
];

describe("stillToComeOf", () => {
  test("planned, detected and a loan's instalment in one list by day, each spent or set aside", () => {
    const coming = stillToComeOf(MORGAN, MORGAN_RECURRING, [], eur(189_866), "EUR");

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
    const coming = stillToComeOf(MORGAN, MORGAN_RECURRING, [], eur(189_866), "EUR");

    expect(coming.afterPlanned).toEqual(eur(83_089));
  });

  test("an income to come is received, never spent, and counts in after what is planned", () => {
    const coming = stillToComeOf(
      planned([occurrence("Freelance", "2026-12-20", 50_000, { kind: "income" })]),
      [],
      [],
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
      [],
      [],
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
      [],
      [],
      eur(10_000),
      "EUR",
    );

    expect(coming.payments.map((each) => each.name)).toEqual(["Canteen pass"]);
    expect(coming.toSpend).toEqual(eur(0));
    expect(coming.afterPlanned).toEqual(eur(10_000));
  });

  test("what was paid this month folds under it, by day: planned, a loan's and detected alike", () => {
    const coming = stillToComeOf(MORGAN, MORGAN_RECURRING, [], eur(189_866), "EUR");

    expect(coming.paid.map((each) => [each.name, each.day, each.warning])).toEqual([
      ["Salary", "2026-12-02", null],
      ["Glycine Homes", "2026-12-05", null],
    ]);
  });

  test("another currency is listed, never summed nor converted", () => {
    const coming = stillToComeOf(
      planned([
        occurrence("Hosting", "2026-12-20", 1200, { amount: { minor: 1200, currency: "USD" } }),
      ]),
      [],
      [],
      eur(10_000),
      "EUR",
    );

    expect(coming.payments).toHaveLength(1);
    expect(coming.toSpend).toEqual(eur(0));
    expect(coming.afterPlanned).toEqual(eur(10_000));
  });

  test("a past month has nothing still to come, and no figure after what is planned", () => {
    const november = { ...MORGAN, month: "2026-11" };
    const coming = stillToComeOf(november, MORGAN_RECURRING, [], eur(10_000), "EUR");

    expect(coming.payments).toEqual([]);
    expect(coming.afterPlanned).toBeNull();
  });

  test("each account's expected end of month is planned's", () => {
    const coming = stillToComeOf(MORGAN, MORGAN_RECURRING, [], eur(189_866), "EUR");

    expect(coming.accounts.map((each) => [each.account, each.expected.minor])).toEqual([
      ["Current account", 342_958],
    ]);
  });
});

// Issue #515: each of the review's warnings beside the row it is about, from the month's flags.

const stopped = (id: string, expectedOn: string, minor: number): MonthFlag => ({
  kind: "stopped",
  subscriptionId: id,
  merchant: "Streamly",
  merchantId: "streamly",
  look: LOOK,
  expectedOn,
  lastOn: "2026-11-05",
  last: eur(minor),
});

const INSURANCE = occurrence("Car insurance", "2026-12-04", 64_000, {
  state: "changed",
  paidBy: {
    id: "insurance-line",
    label: "CAR INSURANCE",
    bookedOn: "2026-12-04",
    amount: eur(65_210),
    difference: eur(1210),
    byUser: false,
  },
});

const PHONE = occurrence("Phone", "2026-12-01", 999, { state: "late" });

const RISEN: CalendarItem = {
  ...detected("Cloudbox", "2026-12-03", "paid", 1199),
  priceRise: { beforeMinor: 999 },
};

const RISE: MonthFlag = {
  kind: "price-rise",
  subscriptionId: "Cloudbox",
  merchant: "Cloudbox",
  merchantId: "Cloudbox",
  look: LOOK,
  from: eur(999),
  to: eur(1199),
};

const warnedMonth = () => {
  const read = planned([PHONE, INSURANCE]);

  const flags = [
    RISE,
    stopped("plan-a", "2026-12-02", 999),
    stopped("plan-b", "2026-12-03", 499),
    ...plannedFlagsOf(read.occurrences),
  ];

  return stillToComeOf(read, [RISEN], flags, eur(10_000), "EUR");
};

describe("stillToComeOf, the warnings (#515)", () => {
  test("a late payment and each stopped subscription are rows with their warning, never summed", () => {
    const coming = warnedMonth();

    expect(
      coming.missed.map((each) => [each.dueOn, each.name, each.amount.minor, each.warning.kind]),
    ).toEqual([
      ["2026-12-01", "Phone", 999, "late"],
      ["2026-12-02", "Streamly", 999, "stopped"],
      ["2026-12-03", "Streamly", 499, "stopped"],
    ]);
    expect(new Set(coming.missed.map((each) => each.id)).size).toBe(3);
    expect(coming.payments).toEqual([]);
    expect(coming.toSpend).toEqual(eur(0));
    expect(coming.afterPlanned).toEqual(eur(10_000));
  });

  test("a price rise and another amount warn on the paid row each is about", () => {
    const coming = warnedMonth();

    expect(coming.paid.map((each) => [each.name, each.warning?.kind])).toEqual([
      ["Cloudbox", "price-rise"],
      ["Car insurance", "changed"],
    ]);
  });

  test("a month over keeps its warnings: what did not come, and what was paid", () => {
    // Read in a later month: the same rows, whose own days are December's.
    const read = { ...planned([PHONE, INSURANCE]), today: "2027-01-20" };

    const coming = stillToComeOf(
      read,
      [RISEN],
      [RISE, stopped("plan-a", "2026-12-02", 999), ...plannedFlagsOf(read.occurrences)],
      eur(10_000),
      "EUR",
    );

    expect(coming.missed.map((each) => each.warning.kind)).toEqual(["late", "stopped"]);
    expect(coming.paid.flatMap((each) => each.warning?.kind ?? [])).toEqual([
      "price-rise",
      "changed",
    ]);
    expect(coming.afterPlanned).toBeNull();
  });
});
