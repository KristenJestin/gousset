import fc from "fast-check";
import { Result } from "effect";
import { describe, expect, test } from "vite-plus/test";

import {
  MAX_SHARES,
  PROPOSALS_SHOWN,
  REFUND_DAYS,
  comesFromOwnAccount,
  minorOfDecimal,
  netOf,
  refundGroup,
  refundProposals,
  refundsByPurchase,
  roleOf,
  sharesOf,
} from "./parts";
import type { OtherSide, ProposalLine } from "./parts";

// Every amount, label and account here is invented.

describe("an expense's net cost", () => {
  test("a 75 expense paid 25 + 50 on two accounts counts 75 once", () => {
    expect(
      netOf([
        { role: "payment", amountMinor: 2500 },
        { role: "payment", amountMinor: 5000 },
      ]),
    ).toBe(7500);
  });

  test("a refund of 20 makes it 55", () => {
    expect(
      netOf([
        { role: "payment", amountMinor: 2500 },
        { role: "payment", amountMinor: 5000 },
        { role: "refund", amountMinor: 2000 },
      ]),
    ).toBe(5500);
  });

  test("is its payments less its refunds, in any order", () => {
    const part = fc.record({
      role: fc.constantFrom("payment" as const, "refund" as const),
      amountMinor: fc.integer({ min: 1, max: 1_000_000_000 }),
    });

    fc.assert(
      fc.property(fc.array(part, { maxLength: 30 }), (parts) => {
        const paid = parts.reduce(
          (sum, each) => sum + (each.role === "payment" ? each.amountMinor : 0),
          0,
        );

        const refunded = parts.reduce(
          (sum, each) => sum + (each.role === "refund" ? each.amountMinor : 0),
          0,
        );

        expect(netOf(parts)).toBe(paid - refunded);
        expect(netOf(parts.toReversed())).toBe(netOf(parts));
      }),
    );
  });
});

describe("a part's role", () => {
  test("money out pays an expense and refunds an income; money in the other way round", () => {
    expect(roleOf("expense", -2500)).toBe("payment");
    expect(roleOf("expense", 2000)).toBe("refund");
    expect(roleOf("income", 300_000)).toBe("payment");
    expect(roleOf("income", -1500)).toBe("refund");
  });
});

describe("an amount typed in major units", () => {
  test("reads a decimal in the currency's minor units, either separator", () => {
    expect(minorOfDecimal("12.5", 2)).toBe(1250);
    expect(minorOfDecimal("12,50", 2)).toBe(1250);
    expect(minorOfDecimal(" 40 ", 2)).toBe(4000);
    expect(minorOfDecimal("1500", 0)).toBe(1500);
    expect(minorOfDecimal("1.234", 3)).toBe(1234);
  });

  test("refuses what is no positive amount of the currency", () => {
    for (const [text, digits] of [
      ["", 2],
      ["-12", 2],
      ["+12", 2],
      ["12.345", 2],
      ["12.5", 0],
      ["twelve", 2],
      ["1e3", 2],
      ["123456789012", 2],
    ] as const) {
      expect(minorOfDecimal(text, digits), text).toBeUndefined();
    }
  });
});

describe("a line split across categories", () => {
  test("a split line sums to the line", () => {
    const shares = sharesOf(-7500, 2, ["30", "45.00"]);

    expect(shares).toEqual(Result.succeed([3000, 4500]));
  });

  test("shares that do not sum to the line are refused", () => {
    expect(sharesOf(-7500, 2, ["30", "40"])).toEqual(Result.fail({ reason: "sum" }));
    expect(sharesOf(-7500, 2, ["30", "50"])).toEqual(Result.fail({ reason: "sum" }));
  });

  test("a share of nothing, of no amount or of more decimals than the currency is refused", () => {
    expect(sharesOf(-7500, 2, ["75", "0"])).toEqual(Result.fail({ reason: "amount", index: 1 }));
    expect(sharesOf(-7500, 2, ["x", "75"])).toEqual(Result.fail({ reason: "amount", index: 0 }));
    expect(sharesOf(-7500, 2, ["74.995", "0.005"])).toEqual(
      Result.fail({ reason: "amount", index: 0 }),
    );
  });

  test(`no share, or more than ${MAX_SHARES}, is refused`, () => {
    expect(sharesOf(-7500, 2, [])).toEqual(Result.fail({ reason: "count" }));

    expect(
      sharesOf(
        -2100,
        2,
        Array.from({ length: MAX_SHARES + 1 }, () => "1"),
      ),
    ).toEqual(Result.fail({ reason: "count" }));
  });

  test("any cut of a line into positive shares sums to the line, and nothing else does", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 10_000_000 }),
        fc.boolean(),
        fc.integer({ min: 1, max: MAX_SHARES - 1 }),
        fc.integer({ min: -3, max: 3 }),
        (whole, out, cuts, drift) => {
          // Cut points strictly inside the line give shares of at least one minor unit each.
          const points = [
            ...new Set(
              Array.from({ length: Math.min(cuts, whole - 1) }, (_, index) =>
                Math.max(1, Math.floor((whole * (index + 1)) / (cuts + 1))),
              ),
            ),
          ].toSorted((a, b) => a - b);

          const bounds = [0, ...points, whole];
          const amounts = bounds.slice(1).map((bound, index) => bound - (bounds[index] ?? 0));
          const typed = amounts.map((minor) => (minor / 100).toFixed(2));
          const line = out ? -whole : whole;

          expect(sharesOf(line, 2, typed)).toEqual(Result.succeed(amounts));

          const last = amounts.at(-1) ?? 0;

          if (drift !== 0 && last + drift > 0) {
            const drifted = [...typed.slice(0, -1), ((last + drift) / 100).toFixed(2)];

            expect(sharesOf(line, 2, drifted)).toEqual(Result.fail({ reason: "sum" }));
          }
        },
      ),
    );
  });
});

describe("a cancellation proposed as a refund", () => {
  const purchase: ProposalLine = {
    id: "purchase",
    currency: "EUR",
    bookedOn: "2026-10-12",
    amountMinor: -5600,
    merchantId: "corner-bistro",
    key: "CORNER BISTRO",
    netMinor: 5600,
  };

  const cancelled: ProposalLine = {
    id: "cancelled",
    currency: "EUR",
    bookedOn: "2026-10-15",
    amountMinor: 5600,
    merchantId: "corner-bistro",
    key: "CORNER BISTRO",
    netMinor: 5600,
  };

  test("a later line of the opposite sign, the same merchant and amount, is proposed", () => {
    expect(refundProposals(cancelled, [purchase])).toEqual([purchase]);
  });

  test("a smaller amount is proposed: a part returned", () => {
    expect(refundProposals({ ...cancelled, amountMinor: 2000 }, [purchase])).toEqual([purchase]);
  });

  test("the same merchant read from two labels that differ is proposed", () => {
    const returned = { ...cancelled, merchantId: null, key: "AVOIR CORNER BISTRO" };

    expect(refundProposals(returned, [purchase])).toEqual([purchase]);
  });

  test("another merchant, a bigger amount, an earlier day, another currency or the same sign are not", () => {
    for (const other of [
      { ...purchase, merchantId: "harbor-books", key: "HARBOR BOOKS" },
      { ...purchase, amountMinor: -5000, netMinor: 5000 },
      { ...purchase, netMinor: 3000 },
      { ...purchase, bookedOn: "2026-10-16" },
      { ...purchase, currency: "USD" },
      { ...purchase, amountMinor: 5600 },
      { ...purchase, id: "cancelled" },
    ]) {
      expect(refundProposals(cancelled, [other]), JSON.stringify(other)).toEqual([]);
    }
  });

  test(`a purchase more than ${REFUND_DAYS} days before is not`, () => {
    expect(refundProposals(cancelled, [{ ...purchase, bookedOn: "2026-08-15" }])).toEqual([]);
    expect(refundProposals(cancelled, [{ ...purchase, bookedOn: "2026-08-16" }])).toHaveLength(1);
  });

  test("a merchant's key of a few letters names no merchant", () => {
    const short = { ...purchase, merchantId: null, key: "BAR" };

    expect(refundProposals({ ...cancelled, merchantId: null, key: "BAR SOLEIL" }, [short])).toEqual(
      [],
    );
  });

  test(`the exact amount first, then the nearest day; ${PROPOSALS_SHOWN} at most`, () => {
    const older = { ...purchase, id: "older", bookedOn: "2026-10-01" };
    const bigger = { ...purchase, id: "bigger", amountMinor: -8000, netMinor: 8000 };
    const nearest = { ...purchase, id: "nearest", bookedOn: "2026-10-14" };
    const oldest = { ...purchase, id: "oldest", bookedOn: "2026-09-20" };

    expect(
      refundProposals(cancelled, [older, bigger, oldest, nearest, purchase]).map((each) => each.id),
    ).toEqual(["nearest", "purchase", "older"]);
  });
});

/** A line of PixelPlay's, coming back when `amountMinor` is positive. */
const backOf = (id: string, bookedOn: string, amountMinor: number): ProposalLine => ({
  id,
  currency: "EUR",
  bookedOn,
  amountMinor,
  merchantId: "pixelplay",
  key: "PIXELPLAY STORE",
  netMinor: 0,
});

/** A purchase of PixelPlay's, costing all it paid. */
const purchaseOf = (id: string, bookedOn: string, amountMinor: number): ProposalLine => ({
  ...backOf(id, bookedOn, -amountMinor),
  netMinor: amountMinor,
});

const idsOf = (lines: ReadonlyArray<ProposalLine>) => lines.map((line) => line.id);

const totalOf = (lines: ReadonlyArray<ProposalLine>) =>
  lines.reduce((sum, line) => sum + line.amountMinor, 0);

describe("refunds of one purchase proposed together (#207)", () => {
  test("two refunds of 30.00 against a 90.00 purchase are proposed together, from either", () => {
    const first = backOf("first", "2026-10-04", 3000);
    const second = backOf("second", "2026-10-04", 3000);

    expect(idsOf(refundGroup(first, [second], 9000))).toEqual(["first", "second"]);
    expect(idsOf(refundGroup(second, [first], 9000))).toEqual(["second", "first"]);
  });

  test("three refunds of 40.00 against a 90.00 purchase are never proposed all together", () => {
    const lines = ["a", "b", "c"].map((id) => backOf(id, "2026-10-04", 4000));

    for (const line of lines) {
      const group = refundGroup(
        line,
        lines.filter((other) => other.id !== line.id),
        9000,
      );

      expect(group, line.id).toHaveLength(2);
      expect(group[0], line.id).toBe(line);
      expect(totalOf(group), line.id).toBe(8000);
    }
  });

  test("the line first, then the oldest; one that would pass the cost is left out, a smaller later one kept", () => {
    const line = backOf("line", "2026-10-09", 2000);
    const oldest = backOf("oldest", "2026-10-04", 5000);
    const middle = backOf("middle", "2026-10-05", 4000);
    const latest = backOf("latest", "2026-10-08", 1000);

    expect(idsOf(refundGroup(line, [latest, middle, oldest], 9000))).toEqual([
      "line",
      "oldest",
      "latest",
    ]);
  });

  test("the line alone when no other fits, and never twice", () => {
    const line = backOf("line", "2026-10-04", 6000);
    const other = backOf("other", "2026-10-04", 4000);

    expect(idsOf(refundGroup(line, [other, line], 9000))).toEqual(["line"]);
  });

  test("a refund goes along with its likeliest purchase only, never one it refunds less exactly", () => {
    // Purchases P (100.00) and Q (30.00); A (50.00) may only cancel P, B (30.00) cancels Q exactly.
    const p = purchaseOf("p", "2026-10-01", 10_000);
    const q = purchaseOf("q", "2026-10-05", 3000);
    const a = backOf("a", "2026-10-10", 5000);
    const b = backOf("b", "2026-10-12", 3000);

    const backs = [a, b].map((line) => ({
      line,
      purchases: idsOf(refundProposals(line, [p, q])),
      classifiedBy: "default" as const,
    }));

    expect(backs.map((each) => each.purchases)).toEqual([["p"], ["q", "p"]]);

    const byPurchase = refundsByPurchase(backs);

    expect(idsOf(byPurchase.get("p") ?? [])).toEqual(["a"]);
    expect(idsOf(byPurchase.get("q") ?? [])).toEqual(["b"]);
    expect(idsOf(refundGroup(a, byPurchase.get("p") ?? [], p.netMinor))).toEqual(["a"]);
  });

  test("a refund a rule or the user classified is never linked along with another", () => {
    const first = backOf("first", "2026-10-04", 3000);
    const second = backOf("second", "2026-10-04", 3000);

    for (const classifiedBy of ["rule", "user"] as const) {
      const byPurchase = refundsByPurchase([
        { line: first, purchases: ["purchase"], classifiedBy: "default" },
        { line: second, purchases: ["purchase"], classifiedBy },
      ]);

      const group = refundGroup(first, byPurchase.get("purchase") ?? [], 9000);

      expect(idsOf(group), classifiedBy).toEqual(["first"]);
    }
  });

  test("whatever the refunds, a group keeps the line first and never passes the net cost", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000 }),
        fc.array(fc.integer({ min: 1, max: 100_000 }), { maxLength: 12 }),
        fc.integer({ min: 0, max: 100_000 }),
        (own, amounts, extra) => {
          const line = backOf("line", "2026-10-04", own);

          const others = amounts.map((amount, index) => {
            const day = String(5 + (index % 20)).padStart(2, "0");

            return backOf(`other-${index}`, `2026-10-${day}`, amount);
          });

          const net = own + extra;
          const group = refundGroup(line, others, net);

          expect(group[0]).toBe(line);
          expect(totalOf(group)).toBeLessThanOrEqual(net);
          expect(new Set(idsOf(group)).size).toBe(group.length);

          // Nothing left out would still fit.
          const left = others.filter((other) => !group.includes(other));

          expect(left.every((other) => totalOf(group) + other.amountMinor > net)).toBe(true);
        },
      ),
    );
  });
});

describe("money coming back from one of the user's own accounts (#273)", () => {
  const back: ProposalLine = {
    id: "back",
    currency: "EUR",
    bookedOn: "2026-10-03",
    amountMinor: 5000,
    merchantId: null,
    key: "SHOP X",
    netMinor: 0,
  };

  const joint: OtherSide = {
    ...back,
    id: "joint",
    bookedOn: "2026-10-02",
    amountMinor: -5000,
    key: "CB GREEN GROCER",
    accountNames: ["Joint account", "Riverside Bank"],
  };

  test("an opposite amount on another account, by chance, takes no refund away", () => {
    expect(comesFromOwnAccount(back, ["SHOP X", null], [joint])).toBe(false);
    expect(comesFromOwnAccount(back, ["SHOP X", null], [])).toBe(false);
  });

  test("a line naming the other side's account, by institution or name, is own money", () => {
    const fromCard = { ...joint, accountNames: ["Lunch vouchers", "PerksHub"] };

    expect(comesFromOwnAccount(back, ["VIR PERKSHUB RETRAIT", null], [fromCard])).toBe(true);
    expect(comesFromOwnAccount(back, ["VIR", "Joint account"], [joint])).toBe(true);
  });

  test("the other side of the same merchant is own money", () => {
    expect(comesFromOwnAccount(back, ["SHOP X", null], [{ ...joint, key: "SHOP X" }])).toBe(true);
  });
});
