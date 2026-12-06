import { describe, expect, test } from "vite-plus/test";

import { listedBy, termsShown } from "./values";

// The planned payments a list shows, by state and account, the next due first (#282): read once, by
// the list page and by an account's block.

const euros = (minor: number) => ({ minor, currency: "EUR" });

const row = (
  id: string,
  accountId: string,
  status: "active" | "paused" | "ended",
  next: string | null,
) => ({
  payment: { id, account: { id: accountId } },
  status,
  next: next === null ? null : { dueOn: next },
});

const ROWS = [
  row("c", "a1", "active", null),
  row("b", "a1", "active", "2026-04-02"),
  row("a", "a2", "active", "2026-03-01"),
  row("p", "a1", "paused", "2026-03-15"),
  row("e", "a1", "ended", null),
];

describe("listedBy", () => {
  test("the active ones, the next due first, those with none last", () => {
    expect(
      listedBy(ROWS, { status: "active", accountId: undefined }).map((r) => r.payment.id),
    ).toEqual(["a", "b", "c"]);
  });

  test("on an account", () => {
    expect(listedBy(ROWS, { status: "active", accountId: "a1" }).map((r) => r.payment.id)).toEqual([
      "b",
      "c",
    ]);
  });

  test("paused and ended are their own", () => {
    expect(listedBy(ROWS, { status: "paused", accountId: undefined })).toHaveLength(1);
    expect(listedBy(ROWS, { status: "ended", accountId: undefined })).toHaveLength(1);
  });
});

describe("termsShown", () => {
  const exact = { kind: "exact" } as const;

  /** 29.99 from April 2027: not yet the price of what comes next. */
  const netco = {
    amount: euros(2999),
    tolerance: exact,
    amounts: [
      { from: "2023-01-05", amount: euros(2499), tolerance: exact },
      { from: "2027-04-05", amount: euros(2999), tolerance: exact },
    ],
  } as const;

  test("a row says what its next occurrence expects, not a change still to come", () => {
    expect(termsShown(netco, { occursOn: "2027-01-05" }).amount).toEqual(euros(2499));
    expect(termsShown(netco, { occursOn: "2027-04-05" }).amount).toEqual(euros(2999));
  });

  test("with nothing to come, the latest amount", () => {
    expect(termsShown(netco, null).amount).toEqual(euros(2999));
  });
});
