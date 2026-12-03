import { describe, expect, test } from "vite-plus/test";

import type { Charge } from "../subscriptions/detection";
import { plannedOfSeries, startOfSeries } from "./from-subscription";
import type { SeriesToPlan } from "./from-subscription";

// A detected subscription made planned (#280): what its series prefills, on #277's invented
// phone bill, "Mobileco", 9.99 on the 1st of each month.

const ACCOUNT = "0190a7f0-0000-7000-8000-000000000001";

const charge = (day: string, amountMinor: number): Charge => ({
  id: `entry-${day}`,
  merchantId: "mobileco",
  merchant: "Mobileco",
  look: { color: null, logo: null },
  day,
  amountMinor,
  currency: "EUR",
});

const PHONE: SeriesToPlan = {
  merchantId: "mobileco",
  merchant: "Mobileco",
  cadence: "monthly",
  charges: [charge("2026-01-01", 999), charge("2026-02-01", 999), charge("2026-03-01", 999)],
  usualMinor: 999,
  priceRise: null,
  nextOn: "2026-04-01",
};

describe("plannedOfSeries", () => {
  test("prefills the merchant, the account, the exact price, the rhythm and the day", () => {
    expect(plannedOfSeries(PHONE, ACCOUNT)).toEqual({
      name: "Mobileco",
      accountId: ACCOUNT,
      kind: "expense",
      amountMinor: 999,
      tolerance: { kind: "exact" },
      categoryId: null,
      merchantId: "mobileco",
      labelPattern: null,
      rhythm: "monthly",
      every: 1,
      dayRule: "start_day",
      shift: "none",
      startsOn: "2026-01-01",
      endsOn: null,
      count: null,
    });
  });

  test("is approximate within the spread of the series' amounts around its usual price", () => {
    const varied: SeriesToPlan = {
      ...PHONE,
      charges: [charge("2026-01-01", 1020), charge("2026-02-01", 999), charge("2026-03-01", 985)],
    };

    expect(plannedOfSeries(varied, ACCOUNT).tolerance).toEqual({ kind: "amount", minor: 21 });
  });

  test("takes the new price after a rise, within the old one", () => {
    const risen: SeriesToPlan = {
      ...PHONE,
      charges: [charge("2026-01-01", 999), charge("2026-02-01", 999), charge("2026-03-01", 1299)],
      priceRise: { fromMinor: 999, toMinor: 1299 },
    };

    expect(plannedOfSeries(risen, ACCOUNT)).toMatchObject({
      amountMinor: 1299,
      tolerance: { kind: "amount", minor: 300 },
    });
  });
});

describe("startOfSeries", () => {
  test("puts the first occurrence on the next expected day's date, at the first payment", () => {
    // Billed on the 3rd once, then on the 1st: the next expected day says the 1st.
    expect(startOfSeries("2026-01-03", "2026-04-01", "monthly")).toBe("2026-01-01");
  });

  test("never starts more than the matching window before the first payment", () => {
    // 2026-01-28 is eight days before the first payment: past a monthly window of seven.
    expect(startOfSeries("2026-02-05", "2026-05-28", "monthly")).toBe("2026-02-28");
  });

  test("steps whole weeks and years", () => {
    expect(startOfSeries("2026-01-05", "2026-03-02", "weekly")).toBe("2026-01-05");
    expect(startOfSeries("2024-03-16", "2027-03-15", "yearly")).toBe("2024-03-15");
  });

  test("skips a month that has not the day", () => {
    // No 30 February: the 30th of January is the first.
    expect(startOfSeries("2026-01-30", "2026-04-30", "monthly")).toBe("2026-01-30");
    expect(startOfSeries("2026-02-27", "2026-04-30", "monthly")).toBe("2026-03-30");
  });
});
