import { describe, expect, test } from "vite-plus/test";

import { addMonths } from "../values";
import {
  MAX_INSTALMENTS,
  instalmentNumberOf,
  instalmentsOfMonth,
  namesCreditIntermediary,
  recurringOf,
  seriesPaidOn,
} from "./instalments";
import type { InstalmentCharge } from "./instalments";

// Purchases paid in instalments, told apart from subscriptions (#269). Every merchant, label and
// amount here is invented.

let made = 0;

/**
 * An expense paid to Bigshop, with what its label says of instalments, as `chargesOf` reads it;
 * `marked` is the count the user gave when it is the first of a plan they marked, `refused` that
 * the user said the series it starts is no plan.
 */
function charge(
  day: string,
  amountMinor: number,
  label: string,
  marked: number | "unknown" | null = null,
  refused = false,
): InstalmentCharge {
  made += 1;

  const numbered = instalmentNumberOf(label);
  const viaCredit = namesCreditIntermediary(label);

  return {
    id: `charge-${String(made).padStart(6, "0")}`,
    merchantId: "merchant-bigshop",
    merchant: "Bigshop",
    look: { color: null, logo: null },
    day,
    amountMinor,
    currency: "EUR",
    instalment:
      numbered === null && !viaCredit && marked === null && !refused
        ? undefined
        : { numbered, viaCredit, marked, refused },
  };
}

const MONTHS = ["2026-06", "2026-07", "2026-08", "2026-09"];

/** The issue's invented lines: a purchase in four instalments, and a monthly membership. */
const INSTALMENTS = MONTHS.map((month, index) =>
  charge(`${month}-05`, 4972, `BIGSHOP INSTALMENT ${index + 1}/4 VIA EASYCREDIT`),
);

const MEMBERSHIP = MONTHS.map((month) => charge(`${month}-12`, 699, "BIGSHOP MEMBERSHIP"));

describe("instalmentNumberOf", () => {
  test("reads n/N, the nth of N instalments", () => {
    expect(instalmentNumberOf("BIGSHOP INSTALMENT 1/4 VIA EASYCREDIT")).toEqual({ n: 1, of: 4 });
    expect(instalmentNumberOf("BIGSHOP ECH 03 / 10")).toEqual({ n: 3, of: 10 });
  });

  test("reads no full date, no month and year, no number past its count, and none of one", () => {
    expect(instalmentNumberOf("CB BIGSHOP 12/03/26")).toBeNull();
    expect(instalmentNumberOf("PRLV INSURER ECHEANCE 11/26")).toBeNull();
    expect(instalmentNumberOf("PRLV INSURER ECHEANCE 01/27")).toBeNull();
    expect(instalmentNumberOf("BIGSHOP 5/4")).toBeNull();
    expect(instalmentNumberOf("BIGSHOP 1/1")).toBeNull();
    expect(instalmentNumberOf("BIGSHOP MEMBERSHIP")).toBeNull();
  });
});

describe("namesCreditIntermediary", () => {
  test("finds a known credit intermediary among a label's words, never inside a word", () => {
    expect(namesCreditIntermediary("PRLV KLARNA*BIGSHOP")).toBe(true);
    expect(namesCreditIntermediary("BIGSHOP PAYMENT ONEY 3X")).toBe(true);
    expect(namesCreditIntermediary("CB ALMANAC BOOKS")).toBe(false);
  });
});

describe("recurringOf", () => {
  test("the invented lines give one monthly subscription and one instalment plan of 4", () => {
    const found = recurringOf([...INSTALMENTS, ...MEMBERSHIP], "2026-09-20");
    const subscriptions = found.subscriptions.map((each) => [each.cadence, each.usualMinor]);

    expect(subscriptions).toEqual([["monthly", 699]]);
    expect(found.instalments).toMatchObject([
      {
        merchant: "Bigshop",
        amountMinor: 4972,
        count: 4,
        paid: 4,
        confirmed: false,
        firstOn: "2026-06-05",
        lastOn: "2026-09-05",
        nextOn: null,
        endsOn: "2026-09-05",
      },
    ]);

    const plan = found.instalments[0]?.charges.map((each) => each.id);

    expect(plan).toEqual(INSTALMENTS.map((each) => each.id));
  });

  test("two purchases of one price paid on the same days stay two plans, not one of the sum", () => {
    const second = ["2026-07", "2026-08", "2026-09"].map((month, index) =>
      charge(`${month}-05`, 4972, `BIGSHOP INSTALMENT ${index + 1}/3 VIA EASYCREDIT`),
    );

    const found = recurringOf([...second, ...INSTALMENTS, ...MEMBERSHIP], "2026-09-20");

    expect(found.instalments.map((each) => [each.firstOn, each.count, each.paid])).toEqual([
      ["2026-06-05", 4, 4],
      ["2026-07-05", 3, 3],
    ]);
    expect(found.subscriptions.map((each) => each.usualMinor)).toEqual([699]);
  });

  test("a plan halfway has its next instalment and its end, and is never stopped", () => {
    const found = recurringOf([...INSTALMENTS.slice(0, 2), ...MEMBERSHIP], "2026-12-20");

    expect(found.instalments).toMatchObject([
      { count: 4, paid: 2, nextOn: "2026-08-05", endsOn: "2026-09-05" },
    ]);
    // The membership that did not come stops; the plan has no stop to show.
    expect(found.subscriptions.map((each) => [each.usualMinor, each.stoppedOn])).toEqual([
      [699, "2026-10-12"],
    ]);
  });

  test("a monthly series with no n/N and no credit intermediary stays a subscription", () => {
    const plain = MONTHS.map((month) => charge(`${month}-05`, 4972, "BIGSHOP DIRECT DEBIT"));
    const found = recurringOf(plain, "2026-09-20");

    expect(found.instalments).toEqual([]);
    expect(found.subscriptions.map((each) => [each.cadence, each.usualMinor])).toEqual([
      ["monthly", 4972],
    ]);
  });

  test("a card's dates in its labels number no plan: their second number changes", () => {
    const dated = MONTHS.map((month) =>
      charge(`${month}-05`, 4972, `CB 05/${month.slice(5)} BIGSHOP`),
    );

    const found = recurringOf(dated, "2026-09-20");

    expect(found.instalments).toEqual([]);
    expect(found.subscriptions.map((each) => each.usualMinor)).toEqual([4972]);
  });

  test("a bill's month and year in its labels number no plan: it stays a subscription", () => {
    const periods = [
      ...["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11"].map((month) =>
        charge(`2026-${month}-10`, 3150, `PRLV INSURER ECHEANCE ${month}/26`),
      ),
      charge("2027-01-10", 3150, "PRLV INSURER ECHEANCE 01/27"),
    ];

    const found = recurringOf(periods.slice(0, 11), "2026-11-20");

    expect(found.instalments).toEqual([]);
    expect(found.subscriptions.map((each) => [each.cadence, each.usualMinor])).toEqual([
      ["monthly", 3150],
    ]);
    expect(recurringOf(periods, "2027-01-20").instalments).toEqual([]);
  });

  test("a series the user said is no plan is never proposed as one", () => {
    const numbered = MONTHS.map((month, index) =>
      charge(`${month}-05`, 4972, `BIGSHOP INSTALMENT ${index + 1}/4`, null, index === 0),
    );

    const found = recurringOf([...numbered, ...MEMBERSHIP], "2026-09-20");
    const subscriptions = found.subscriptions.map((each) => each.usualMinor);

    expect(found.instalments).toEqual([]);
    expect(subscriptions).toEqual([4972, 699]);
    expect(found.answered).toEqual(new Set([numbered[0]?.id]));
  });

  test("a plan confirmed from labels numbered past its first counts them paid by their number", () => {
    const late = ["2026-06", "2026-07", "2026-08"].map((month, index) =>
      charge(`${month}-05`, 4972, `BIGSHOP INSTALMENT ${index + 3}/10`, index === 0 ? 10 : null),
    );

    const found = recurringOf(late, "2026-08-20");

    expect(found.instalments).toMatchObject([
      { count: 10, paid: 5, confirmed: true, nextOn: "2026-09-05", endsOn: "2027-01-05" },
    ]);
  });

  test("a series the user marked is a plan of their count, the membership left a subscription", () => {
    const plain = MONTHS.map((month, index) =>
      charge(`${month}-05`, 4972, "BIGSHOP DIRECT DEBIT", index === 0 ? 4 : null),
    );

    const found = recurringOf([...plain, ...MEMBERSHIP], "2026-12-20");

    expect(found.instalments).toMatchObject([
      { count: 4, paid: 4, confirmed: true, nextOn: null, endsOn: "2026-09-05" },
    ]);
    expect(found.subscriptions.map((each) => each.usualMinor)).toEqual([699]);
  });

  test("a series marked with its count unknown takes each next instalment as it comes (#576)", () => {
    // The issue's invented series: 41.30 on the 15th, March to May, then June's.
    const nordtech = ["2026-03", "2026-04", "2026-05", "2026-06"].map((month, index) =>
      charge(`${month}-15`, 4130, "CARTE NORDTECH.COM", index === 0 ? "unknown" : null),
    );

    const three = recurringOf(nordtech.slice(0, 3), "2026-06-10");

    expect(three.instalments).toMatchObject([
      { count: null, paid: 3, totalMinor: 12_390, confirmed: true, nextOn: "2026-06-15" },
    ]);
    expect(three.subscriptions).toEqual([]);
    expect(three.answered.has(nordtech[0]?.id ?? "")).toBe(true);

    // Long past the day the fourth was due, it is still a plan, never a stopped subscription.
    expect(recurringOf(nordtech.slice(0, 3), "2026-11-20").subscriptions).toEqual([]);

    const four = recurringOf(nordtech, "2026-06-20");

    expect(four.instalments).toMatchObject([
      { count: null, paid: 4, totalMinor: 16_520, endsOn: null, nextOn: "2026-07-15" },
    ]);
  });

  test("a count unknown stops at 36 instalments, so that its first stays within the three years read (#576)", () => {
    // 38 monthly debits of one price from January 2023, the first marked with its count unknown.
    const series = Array.from({ length: 38 }, (_, index) =>
      charge(
        `${addMonths("2023-01", index)}-15`,
        2500,
        "CARTE NORDTECH.COM",
        index === 0 ? "unknown" : null,
      ),
    );

    const [plan] = recurringOf(series, "2026-03-20").instalments;

    expect(plan).toMatchObject({
      count: null,
      paid: MAX_INSTALMENTS,
      totalMinor: MAX_INSTALMENTS * 2500,
      firstOn: "2023-01-15",
      lastOn: "2025-12-15",
      nextOn: null,
    });
    expect(plan?.charges).toHaveLength(MAX_INSTALMENTS);
  });

  test("a plan's total so far is what its instalments paid", () => {
    const { instalments } = recurringOf(INSTALMENTS.slice(0, 3), "2026-08-20");

    expect(instalments).toMatchObject([{ paid: 3, totalMinor: 3 * 4972 }]);
  });

  test("a series through a credit intermediary is proposed as a plan of unknown count", () => {
    const credit = MONTHS.map((month) => charge(`${month}-05`, 4972, "KLARNA BIGSHOP"));
    const found = recurringOf([...credit, ...MEMBERSHIP], "2026-09-20");

    expect(found.instalments).toMatchObject([
      { count: null, paid: 4, confirmed: false, nextOn: "2026-10-05", endsOn: null },
    ]);
    expect(found.subscriptions.map((each) => each.usualMinor)).toEqual([699]);
  });
});

describe("instalmentsOfMonth", () => {
  test("shows a plan from its first payment to its last instalment", () => {
    const { instalments } = recurringOf(INSTALMENTS, "2026-09-20");

    expect(instalmentsOfMonth(instalments, "2026-05")).toEqual([]);
    expect(instalmentsOfMonth(instalments, "2026-06")).toHaveLength(1);
    expect(instalmentsOfMonth(instalments, "2026-09")).toHaveLength(1);
    expect(instalmentsOfMonth(instalments, "2026-10")).toEqual([]);
  });
});

describe("seriesPaidOn", () => {
  test("finds a series by one of its payments, a plan or a subscription, by its first charge", () => {
    const found = recurringOf([...INSTALMENTS, ...MEMBERSHIP], "2026-09-20");
    const plan = seriesPaidOn(found, "merchant-bigshop", "2026-07-05");

    expect(plan?.first.id).toBe(INSTALMENTS[0]?.id);
    expect(seriesPaidOn(found, "merchant-bigshop", "2026-08-12")).toMatchObject({
      first: { id: MEMBERSHIP[0]?.id },
      plan: null,
    });
    expect(seriesPaidOn(found, "merchant-bigshop", "2026-08-20")).toBeNull();
    expect(seriesPaidOn(found, "merchant-other", "2026-07-05")).toBeNull();
  });
});
