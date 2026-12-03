import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";

import { addDays } from "../balances";
import {
  categoryOfMatch,
  matchOccurrences,
  mayBeLinked,
  mayPay,
  withinTolerance,
} from "./matching";
import type { ExpectedOccurrence, MatchingLine } from "./matching";
import { occurrencesBetween, stateOf } from "./occurrences";
import type { Schedule } from "./occurrences";

// Which imported line paid which occurrence of a planned payment (#279; docs/data-model.md, "v0.7:
// Planned payments"). The invented March of #277, read on 2026-03-20: the salary still to come,
// the car insurance paid 652.10 (amount changed, +12.10), the phone late. Every name and amount is
// invented.

const NONE = () => false;
const TODAY = "2026-03-20";

const MONTHLY: Schedule = {
  rhythm: "monthly",
  every: 1,
  dayRule: "start_day",
  shift: "none",
  startsOn: "2026-01-01",
  endsOn: null,
  count: null,
  endedOn: null,
};

const SALARY = {
  paymentId: "salary",
  rhythm: "monthly",
  accountId: "current",
  kind: "income",
  amountMinor: 215_000,
  tolerance: { kind: "percent", percent: 5 },
  merchantId: "example-corp",
  labelPattern: null,
} as const;

const PHONE = {
  paymentId: "phone",
  rhythm: "monthly",
  accountId: "current",
  kind: "expense",
  amountMinor: 999,
  tolerance: { kind: "exact" },
  merchantId: "mobileco",
  labelPattern: null,
} as const;

const INSURANCE = {
  paymentId: "insurance",
  rhythm: "yearly",
  accountId: "current",
  kind: "expense",
  amountMinor: 64_000,
  tolerance: { kind: "percent", percent: 5 },
  merchantId: null,
  labelPattern: "car insurance",
} as const;

const expected = (
  payment: Omit<ExpectedOccurrence, "occursOn" | "dueOn">,
  occursOn: string,
  dueOn = occursOn,
): ExpectedOccurrence => ({ ...payment, occursOn, dueOn });

const line = (
  id: string,
  bookedOn: string,
  amountMinor: number,
  more: Partial<MatchingLine> = {},
): MatchingLine => ({
  id,
  accountId: "current",
  bookedOn,
  amountMinor,
  merchantId: null,
  label: `CARD ${id.toUpperCase()}`,
  ...more,
});

describe("the invented March of #277, read on 2026-03-20", () => {
  const salary: Schedule = { ...MONTHLY, dayRule: "last_business_day" };
  const phone: Schedule = MONTHLY;

  const insurance: Schedule = {
    ...MONTHLY,
    rhythm: "yearly",
    startsOn: "2026-03-15",
    shift: "after",
  };

  const [salaryMarch] = occurrencesBetween(salary, "2026-03-01", "2026-03-31", NONE);
  const [phoneMarch] = occurrencesBetween(phone, "2026-03-01", "2026-03-31", NONE);
  const [insuranceMarch] = occurrencesBetween(insurance, "2026-03-01", "2026-03-31", NONE);

  if (salaryMarch === undefined || phoneMarch === undefined || insuranceMarch === undefined) {
    throw new Error("March has one occurrence of each.");
  }

  const occurrences = [
    expected(SALARY, salaryMarch.occursOn, salaryMarch.dueOn),
    expected(PHONE, phoneMarch.occursOn, phoneMarch.dueOn),
    expected(INSURANCE, insuranceMarch.occursOn, insuranceMarch.dueOn),
  ];

  const lines = [
    line("insurance", "2026-03-16", -65_210, { label: "DIRECT DEBIT CAR INSURANCE EXAMPLE" }),
    line("groceries", "2026-03-02", -999, { merchantId: "corner-shop" }),
  ];

  const matches = matchOccurrences(occurrences, lines, new Set());
  const paid = new Map(matches.map((match) => [`${match.paymentId}:${match.occursOn}`, match]));
  const none = { skipped: new Set<string>(), pausedSince: null };

  test("the car insurance is paid 652.10, its amount changed by +12.10", () => {
    expect(matches).toEqual([
      { paymentId: "insurance", occursOn: "2026-03-15", lineId: "insurance" },
    ]);

    expect(paid.has("insurance:2026-03-15")).toBe(true);

    expect(
      stateOf(
        insuranceMarch,
        { ...none, paid: new Map([["2026-03-15", 65_210 - 64_000]]) },
        TODAY,
        "yearly",
      ),
    ).toBe("changed");
  });

  test("the salary is still to come, the phone is late: its window has passed with no line", () => {
    expect(stateOf(salaryMarch, none, TODAY, "monthly")).toBe("to_come");
    expect(stateOf(phoneMarch, none, TODAY, "monthly")).toBe("late");
  });

  test("the phone is still to come within its window, paid when its line came", () => {
    expect(stateOf(phoneMarch, none, "2026-03-08", "monthly")).toBe("to_come");
    expect(stateOf(phoneMarch, none, "2026-03-09", "monthly")).toBe("late");

    expect(
      stateOf(phoneMarch, { ...none, paid: new Map([["2026-03-01", 0]]) }, TODAY, "monthly"),
    ).toBe("paid");
  });
});

describe("which line may pay an occurrence", () => {
  const phoneMarch = expected(PHONE, "2026-03-01");

  test("its account, its kind's direction, its amount, its merchant, within its window", () => {
    const mobileco = { merchantId: "mobileco" };

    expect(mayPay(line("ok", "2026-03-02", -999, mobileco), phoneMarch)).toBe(true);
    expect(mayPay(line("early", "2026-02-22", -999, mobileco), phoneMarch)).toBe(true);
    expect(mayPay(line("too-early", "2026-02-21", -999, mobileco), phoneMarch)).toBe(false);
    expect(mayPay(line("last-day", "2026-03-08", -999, mobileco), phoneMarch)).toBe(true);
    expect(mayPay(line("too-late", "2026-03-09", -999, mobileco), phoneMarch)).toBe(false);
    expect(mayPay(line("money-in", "2026-03-02", 999, mobileco), phoneMarch)).toBe(false);
    expect(mayPay(line("cent-off", "2026-03-02", -1000, mobileco), phoneMarch)).toBe(false);
    expect(mayPay(line("no-merchant", "2026-03-02", -999), phoneMarch)).toBe(false);

    expect(
      mayPay(
        line("other-account", "2026-03-02", -999, { ...mobileco, accountId: "savings" }),
        phoneMarch,
      ),
    ).toBe(false);
  });

  test("with no merchant set, the label must contain the pattern, any case or accent", () => {
    const insurance = expected(INSURANCE, "2026-03-15", "2026-03-16");

    expect(
      mayPay(line("a", "2026-03-16", -64_000, { label: "Prlv Car Insurance" }), insurance),
    ).toBe(true);

    expect(
      mayPay(line("b", "2026-03-16", -64_000, { label: "PRLV CAR ÏNSURANCE" }), insurance),
    ).toBe(true);

    expect(
      mayPay(line("c", "2026-03-16", -64_000, { label: "PRLV HOME INSURANCE" }), insurance),
    ).toBe(false);
  });

  test("with neither a merchant nor a pattern, the amount and the day are the proof", () => {
    const loan = expected(
      { ...PHONE, paymentId: "loan", amountMinor: 61_240, merchantId: null },
      "2026-03-10",
    );

    expect(mayPay(line("any", "2026-03-10", -61_240), loan)).toBe(true);
  });

  test("a yearly window is wider than a monthly one, which is wider than a weekly one", () => {
    const weekly = expected({ ...PHONE, rhythm: "weekly", merchantId: null }, "2026-03-04");
    const yearly = expected({ ...PHONE, rhythm: "yearly", merchantId: null }, "2026-03-04");

    expect(mayPay(line("w", "2026-03-06", -999), weekly)).toBe(true);
    expect(mayPay(line("w", "2026-03-07", -999), weekly)).toBe(false);
    expect(mayPay(line("y", "2026-03-19", -999), yearly)).toBe(true);
    expect(mayPay(line("y", "2026-03-20", -999), yearly)).toBe(false);
  });
});

describe("which line the user may link to a payment", () => {
  test("on the payment's account and going its kind's way, whatever the amount or the day", () => {
    const phone = { accountId: "current", kind: "expense" as const };

    expect(mayBeLinked({ accountId: "current", amountMinor: -1 }, phone)).toBe(true);
    expect(mayBeLinked({ accountId: "current", amountMinor: -123_456 }, phone)).toBe(true);
    expect(mayBeLinked({ accountId: "current", amountMinor: 999 }, phone)).toBe(false);
    expect(mayBeLinked({ accountId: "savings", amountMinor: -999 }, phone)).toBe(false);
    expect(
      mayBeLinked({ accountId: "current", amountMinor: 999 }, { ...phone, kind: "income" }),
    ).toBe(true);
    expect(
      mayBeLinked({ accountId: "current", amountMinor: -999 }, { ...phone, kind: "income" }),
    ).toBe(false);
  });
});

describe("the tolerance", () => {
  test("exact matches only exactly; a percentage or an amount around the planned one", () => {
    expect(withinTolerance(999, { kind: "exact" }, 999)).toBe(true);
    expect(withinTolerance(999, { kind: "exact" }, 998)).toBe(false);
    expect(withinTolerance(64_000, { kind: "percent", percent: 5 }, 67_200)).toBe(true);
    expect(withinTolerance(64_000, { kind: "percent", percent: 5 }, 67_201)).toBe(false);
    expect(withinTolerance(64_000, { kind: "percent", percent: 5 }, 60_800)).toBe(true);
    expect(withinTolerance(64_000, { kind: "amount", minor: 1500 }, 65_500)).toBe(true);
    expect(withinTolerance(64_000, { kind: "amount", minor: 1500 }, 62_499)).toBe(false);
  });

  test("an approximate amount out of its tolerance never matches", () => {
    const insurance = expected(INSURANCE, "2026-03-15", "2026-03-16");

    expect(mayPay(line("dear", "2026-03-16", -70_000, { label: "CAR INSURANCE" }), insurance)).toBe(
      false,
    );
  });
});

describe("two lines, two occurrences", () => {
  const phoneMarch = expected({ ...PHONE, merchantId: null }, "2026-03-01");

  test("two lines in one window: the nearest day pays it, the other stays as it is", () => {
    expect(
      matchOccurrences(
        [phoneMarch],
        [line("later", "2026-03-04", -999), line("nearer", "2026-03-02", -999)],
        new Set(),
      ),
    ).toEqual([{ paymentId: "phone", occursOn: "2026-03-01", lineId: "nearer" }]);
  });

  test("two lines as near: the nearest amount pays it", () => {
    const salaryMarch = expected({ ...SALARY, merchantId: null }, "2026-03-31");

    expect(
      matchOccurrences(
        [salaryMarch],
        [line("bonus", "2026-03-30", 220_000), line("pay", "2026-04-01", 215_500)],
        new Set(),
      ),
    ).toEqual([{ paymentId: "salary", occursOn: "2026-03-31", lineId: "pay" }]);
  });

  test("two lines as near and of one amount: no guess, the user links one", () => {
    expect(
      matchOccurrences(
        [phoneMarch],
        [line("before", "2026-02-28", -999), line("after", "2026-03-02", -999)],
        new Set(),
      ),
    ).toEqual([]);
  });

  test("one line pays one occurrence at most: the nearest wins", () => {
    const streaming = expected(
      { ...PHONE, paymentId: "streaming", merchantId: null },
      "2026-03-03",
    );

    expect(
      matchOccurrences([phoneMarch, streaming], [line("one", "2026-03-03", -999)], new Set()),
    ).toEqual([{ paymentId: "streaming", occursOn: "2026-03-03", lineId: "one" }]);
  });

  test("two payments of one amount on one day: the line is neither's", () => {
    const other = { ...phoneMarch, paymentId: "streaming" };

    expect(
      matchOccurrences([phoneMarch, other], [line("one", "2026-03-01", -999)], new Set()),
    ).toEqual([]);
  });

  test("each month's line pays its own month", () => {
    expect(
      matchOccurrences(
        [phoneMarch, expected({ ...PHONE, merchantId: null }, "2026-04-01")],
        [line("april", "2026-04-01", -999), line("march", "2026-03-02", -999)],
        new Set(),
      ),
    ).toEqual([
      { paymentId: "phone", occursOn: "2026-03-01", lineId: "march" },
      { paymentId: "phone", occursOn: "2026-04-01", lineId: "april" },
    ]);
  });

  test("a line the user unlinked from a payment is never matched to it again", () => {
    expect(
      matchOccurrences(
        [phoneMarch],
        [line("unlinked", "2026-03-01", -999)],
        new Set(["phone:unlinked"]),
      ),
    ).toEqual([]);
  });
});

describe("the category a matched line takes", () => {
  test("the planned payment's, like a rule, only over a classification by default", () => {
    expect(categoryOfMatch("default", "phone-category")).toBe("phone-category");
    expect(categoryOfMatch("default", null)).toBe(null);
  });

  test("a line classified by hand, or by a rule placed before, keeps its category", () => {
    expect(categoryOfMatch("user", "phone-category")).toBe(null);
    expect(categoryOfMatch("rule", "phone-category")).toBe(null);
  });
});

// Properties, on occurrences and lines made up by fast-check.

const dayOf = fc
  .integer({ min: Date.UTC(2020, 0, 1) / 86_400_000, max: Date.UTC(2030, 11, 31) / 86_400_000 })
  .map((days) => new Date(days * 86_400_000).toISOString().slice(0, 10));

describe("properties", () => {
  test("a line pays one occurrence at most, an occurrence one line at most, each one it may pay", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(dayOf, fc.constantFrom("a", "b")), {
          maxLength: 8,
          selector: ([day, paymentId]) => `${paymentId}:${day}`,
        }),
        fc.array(fc.tuple(fc.integer({ min: -40, max: 40 }), fc.constantFrom(-999, -1000, 999)), {
          maxLength: 12,
        }),
        (days, offsets) => {
          const occurrences = days.map(([day, paymentId]) =>
            expected({ ...PHONE, paymentId, merchantId: null }, day),
          );

          const lines = offsets.map(([offset, amount], index) =>
            line(
              `l${index}`,
              addDays(days[index % Math.max(days.length, 1)]?.[0] ?? "2026-01-01", offset),
              amount,
            ),
          );

          const matches = matchOccurrences(occurrences, lines, new Set());
          const byLine = new Set(matches.map((match) => match.lineId));

          const byOccurrence = new Set(
            matches.map((match) => `${match.paymentId}:${match.occursOn}`),
          );

          expect(byLine.size).toBe(matches.length);
          expect(byOccurrence.size).toBe(matches.length);

          for (const match of matches) {
            const occurrence = occurrences.find(
              (each) => each.paymentId === match.paymentId && each.occursOn === match.occursOn,
            );

            const paying = lines.find((each) => each.id === match.lineId);

            expect(
              occurrence !== undefined && paying !== undefined && mayPay(paying, occurrence),
            ).toBe(true);
          }
        },
      ),
    );
  });
});
