import { describe, expect, test } from "vite-plus/test";

import { listedBy } from "./values";

// The planned payments a list shows, by state and account, the next due first (#282): read once, by
// the list page and by an account's block.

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
