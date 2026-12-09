import type { OperationRead } from "@gousset/core";
import { describe, expect, test } from "vite-plus/test";

import { foldReads } from "./fold-reads";
import type { FoldPeriod, FoldPage } from "./fold-reads";

const SEPTEMBER: FoldPeriod = { id: "2026-09", from: "2026-09-01", to: "2026-09-30" };

/** A made-up deposit, told apart by its id and its amount. */
const deposit = (id: string, minor = 10_000): OperationRead => ({
  id,
  lineId: `line-${id}`,
  accountId: "pea",
  label: "",
  source: "manual",
  state: "counted",
  kind: "deposit",
  bookedOn: "2026-09-15",
  valueOn: null,
  amount: { minor, currency: "EUR" },
  security: null,
  quantity: null,
  unitPrice: null,
  fees: { minor: 0, currency: "EUR" },
  paired: false,
  paidByEmployer: false,
});

/** Lets the store take an answer in. */
const settled = () =>
  new Promise<void>((done) => {
    setTimeout(done, 0);
  });

/** A server whose every answer the test gives, when it wants. */
function server() {
  const asked: Array<{
    readonly after: string | null;
    readonly answer: (page: FoldPage) => Promise<void>;
    readonly fail: () => Promise<void>;
  }> = [];

  const store = foldReads((_period, after) => {
    const { promise, resolve, reject } = Promise.withResolvers<FoldPage>();

    asked.push({
      after,
      answer: (page) => {
        resolve(page);

        return settled();
      },
      fail: () => {
        reject(new Error("offline"));

        return settled();
      },
    });

    return promise;
  });

  const call = (index: number) => {
    const each = asked[index];

    if (each === undefined) {
      throw new Error(`No read number ${index}.`);
    }

    return each;
  };

  const shown = () => store.get().get(SEPTEMBER.id);
  const ids = () => shown()?.operations.map((each) => each.id);

  return { store, asked, call, shown, ids };
}

describe("the folds read of an account's operations", () => {
  test("an opened fold is read again when the account's operations are", async () => {
    const { store, asked, call, shown, ids } = server();

    store.refresh(1, [SEPTEMBER]);
    store.open(SEPTEMBER);
    await call(0).answer({ operations: [deposit("a")], next: null });

    store.refresh(2, [SEPTEMBER]);

    // Its rows stay while it is read again.
    expect(ids()).toEqual(["a"]);
    await call(1).answer({ operations: [deposit("a", 12_000)], next: null });
    expect(shown()?.operations[0]?.amount.minor).toBe(12_000);
    expect(shown()?.loading).toBe(false);

    // The same operations again: nothing is read.
    store.refresh(2, [SEPTEMBER]);
    expect(asked).toHaveLength(2);
  });

  test("a late answer of a read started before is dropped", async () => {
    const { store, call, ids } = server();

    store.refresh(1, [SEPTEMBER]);
    store.open(SEPTEMBER);
    store.refresh(2, [SEPTEMBER]);
    await call(1).answer({ operations: [deposit("new")], next: null });
    await call(0).answer({ operations: [deposit("stale")], next: null });

    expect(ids()).toEqual(["new"]);
  });

  test("a failed first read can be tried again", async () => {
    const { store, call, shown, ids } = server();

    store.open(SEPTEMBER);
    await call(0).fail();
    expect(shown()).toMatchObject({ failed: true, loading: false, operations: [] });

    store.more(SEPTEMBER, shown());
    expect(call(1).after).toBeNull();
    await call(1).answer({ operations: [deposit("a")], next: null });
    expect(shown()?.failed).toBe(false);
    expect(ids()).toEqual(["a"]);
  });

  test("more of a fold follows what it shows, and a failure keeps it", async () => {
    const { store, call, shown, ids } = server();
    const first = { operations: [deposit("b")], next: "b", loading: false, failed: false };

    store.more(SEPTEMBER, first);
    await call(0).fail();
    expect(ids()).toEqual(["b"]);

    store.more(SEPTEMBER, shown());
    expect(call(1).after).toBe("b");
    await call(1).answer({ operations: [deposit("a")], next: null });
    expect(ids()).toEqual(["b", "a"]);
  });

  test("a fold is read again as far as it was read, a whole one whole", async () => {
    const { store, asked, call, ids } = server();

    store.refresh(1, [SEPTEMBER]);
    store.open(SEPTEMBER);
    await call(0).answer({ operations: [deposit("b")], next: "b" });
    store.more(SEPTEMBER, store.get().get(SEPTEMBER.id));
    await call(1).answer({ operations: [deposit("a")], next: null });

    // Whole before: every page of it, the one added at its end too.
    store.refresh(2, [SEPTEMBER]);
    await call(2).answer({ operations: [deposit("c")], next: "c" });
    await call(3).answer({ operations: [deposit("b")], next: "b" });
    await call(4).answer({ operations: [deposit("a")], next: null });

    expect(asked).toHaveLength(5);
    expect(ids()).toEqual(["c", "b", "a"]);
  });

  test("a fold gone and back is read again", async () => {
    const { store, call, ids } = server();

    store.refresh(1, [SEPTEMBER]);
    store.open(SEPTEMBER);
    await call(0).answer({ operations: [deposit("a")], next: null });
    store.refresh(2, []);
    store.refresh(3, [SEPTEMBER]);
    await call(1).answer({ operations: [deposit("b")], next: null });

    expect(ids()).toEqual(["b"]);
  });
});
