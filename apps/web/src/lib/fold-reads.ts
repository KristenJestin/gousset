// What the investments page has read of its folds of operations (#511), outside React so that its
// order of events can be tested: a fold read when it first opens, a page at a time; every fold read
// again after a write, and an answer of a read started before that dropped.

import type { OperationRead } from "@gousset/core";

/** A fold's id and the days it covers, both included. */
export type FoldPeriod = {
  readonly id: string;
  readonly from: string;
  readonly to: string;
};

/** A page of a fold's operations, newest first, and the one to read after when more remain. */
export type FoldPage = {
  readonly operations: ReadonlyArray<OperationRead>;
  readonly next: string | null;
};

/** A fold's rows as read so far, whether more remain, and whether its last read failed. */
export type FoldRead = FoldPage & {
  readonly loading: boolean;
  readonly failed: boolean;
};

/** The folds read of one account; `readPage` rejects when the page could not be read. */
export function foldReads(
  readPage: (period: FoldPeriod, after: string | null) => Promise<FoldPage>,
) {
  let reads: ReadonlyMap<string, FoldRead> = new Map();
  let readAt: number | undefined;
  const listeners = new Set<() => void>();

  function put(id: string, read: FoldRead) {
    reads = new Map(reads).set(id, read);

    for (const listener of listeners) {
      listener();
    }
  }

  /** The pages after `after` until there are `wanted` rows or no more, at least one of them. */
  async function pages(
    period: FoldPeriod,
    after: string | null,
    wanted: number,
  ): Promise<FoldPage> {
    const page = await readPage(period, after);

    if (page.next === null || page.operations.length >= wanted) {
      return page;
    }

    const rest = await pages(period, page.next, wanted - page.operations.length);

    return { operations: [...page.operations, ...rest.operations], next: rest.next };
  }

  /**
   * Reads a fold: `shown` stays while it does, and the answer follows `kept`. Only the latest read
   * of a fold answers: `pending` is no longer there once another started.
   */
  function read(
    period: FoldPeriod,
    shown: FoldPage,
    from: { readonly kept: ReadonlyArray<OperationRead>; readonly after: string | null },
    wanted: number,
    failed: FoldPage,
  ) {
    const pending = { ...shown, loading: true, failed: false };

    const answer = (next: FoldRead) => {
      if (reads.get(period.id) === pending) {
        put(period.id, next);
      }
    };

    put(period.id, pending);
    void pages(period, from.after, wanted).then(
      (page) =>
        answer({
          operations: [...from.kept, ...page.operations],
          next: page.next,
          loading: false,
          failed: false,
        }),
      () => answer({ ...failed, loading: false, failed: true }),
    );
  }

  const nothing: FoldPage = { operations: [], next: null };

  /** The page after what a fold shows, or its first one; also what "Try again" does. */
  function more(period: FoldPeriod, shown: FoldPage & { readonly loading?: boolean } = nothing) {
    if (shown.loading === true) {
      return;
    }

    const { operations, next } = shown;
    const page = { operations, next };

    read(period, page, { kept: operations, after: next }, 1, page);
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    get: () => reads,
    more,
    /** A fold opened: read it unless it was. */
    open: (period: FoldPeriod) => {
      if (!reads.has(period.id)) {
        more(period);
      }
    },
    /**
     * The account's operations were read at `at`: when that is a new reading, every fold read is
     * read again, as far as it was (whole when it was whole). A fold with no operation left keeps
     * no row, and is read again should it come back: the list keeps it open.
     */
    refresh: (at: number, periods: ReadonlyArray<FoldPeriod>) => {
      const again = readAt !== undefined && readAt !== at;

      readAt = at;

      if (!again) {
        return;
      }

      for (const [id, { operations, next }] of reads) {
        const period = periods.find((each) => each.id === id);

        if (period === undefined) {
          put(id, { ...nothing, loading: false, failed: false });
          continue;
        }

        read(
          period,
          { operations, next },
          { kept: [], after: null },
          next === null && operations.length > 0 ? Number.POSITIVE_INFINITY : operations.length,
          // The rows before the write may no longer be: none rather than stale ones.
          nothing,
        );
      }
    },
  };
}
