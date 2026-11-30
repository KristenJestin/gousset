import { Effect, Layer, Result } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, test } from "vite-plus/test";

import { parseIsin } from "../investments/isin";
import { fakePriceSource, noFakeCalls } from "./fake";
import type { FakeAnswers, FakeCalls } from "./fake";
import { LOOKUP_AGAIN_DAYS, fetchPrices } from "./fetch";
import { DEFAULT_PRICE_SOURCE } from "./source";
import type { PriceQuote } from "./source";
import { memoryPriceStore, memoryPrices, symbolKey } from "./store-memory";
import type { MemoryPrices } from "./store-memory";

// Issue #251, "How to verify": the daily fetch on a fake source, which never reaches a network,
// and an in-memory store. Every ISIN is invented (country code XX), its check digit valid.

const WORLD = "XX0000000002";
const EMERGING = "XX0000000010";
const BONDS = "XX0000000028";

const NOW = Date.parse("2026-11-30T05:17:00Z");
const DAY_MS = 86_400_000;

const quote = (price: string, currency = "EUR", day = "2026-11-27"): PriceQuote => ({
  day,
  price,
  currency,
});

/** Runs the fetch at `at` on `rows`, the fake answering `answers` and writing its calls. */
function run(rows: MemoryPrices, answers: FakeAnswers, calls: FakeCalls, at = NOW) {
  return Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(at);

      return yield* fetchPrices;
    }).pipe(
      Effect.provide(
        Layer.mergeAll(memoryPriceStore(rows), fakePriceSource(answers, calls), TestClock.layer()),
      ),
    ),
  );
}

const symbolOf = (rows: MemoryPrices, isin: string) =>
  rows.symbols.get(symbolKey(DEFAULT_PRICE_SOURCE, isin));

describe("fetchPrices", () => {
  test("its ISINs are invented with a valid check digit", () => {
    for (const isin of [WORLD, EMERGING, BONDS]) {
      expect(Result.isSuccess(parseIsin(isin)), isin).toBe(true);
    }
  });

  test("a price fetched: the symbol mapped once and kept, the price kept by its market day", async () => {
    const rows = memoryPrices({ isins: [WORLD, WORLD] });
    const calls = noFakeCalls();

    const answers: FakeAnswers = {
      symbols: new Map([[WORLD, "XWLD.PA"]]),
      quotes: new Map([["XWLD.PA", quote("112.4519")]]),
    };

    expect(await run(rows, answers, calls)).toEqual({
      ran: true,
      isins: 1,
      lookedUp: 1,
      noSymbol: 0,
      priced: 1,
      failed: 0,
    });

    expect(calls).toEqual({ lookups: [WORLD], prices: ["XWLD.PA"] });
    expect(symbolOf(rows, WORLD)?.symbol).toBe("XWLD.PA");

    expect([...rows.prices.values()]).toEqual([
      {
        isin: WORLD,
        day: "2026-11-27",
        price: "112.4519",
        currency: "EUR",
        source: DEFAULT_PRICE_SOURCE,
        fetchedAt: new Date(NOW),
      },
    ]);

    expect(rows.settings.succeededAt).toEqual(new Date(NOW));
    expect(rows.settings.failedAt).toBeNull();

    // The next day, the symbol kept is read: only its price is asked.
    await run(rows, answers, calls, NOW + DAY_MS);

    expect(calls).toEqual({ lookups: [WORLD], prices: ["XWLD.PA", "XWLD.PA"] });
  });

  test("a price in pence is kept in pounds", async () => {
    const rows = memoryPrices({ isins: [WORLD] });

    await run(
      rows,
      {
        symbols: new Map([[WORLD, "XWLD.L"]]),
        quotes: new Map([["XWLD.L", quote("8512.5", "GBp")]]),
      },
      noFakeCalls(),
    );

    expect([...rows.prices.values()].map((each) => [each.price, each.currency])).toEqual([
      ["85.125", "GBP"],
    ]);
  });

  test("a missing symbol: kept as none, not looked up again within a week, then again", async () => {
    const rows = memoryPrices({ isins: [BONDS] });
    const calls = noFakeCalls();

    const summary = await run(rows, {}, calls);

    expect(summary).toMatchObject({ lookedUp: 1, noSymbol: 1, priced: 0, failed: 0 });
    expect(symbolOf(rows, BONDS)).toEqual({
      symbol: null,
      lookedUpAt: new Date(NOW),
      seenAt: new Date(NOW),
      failedAt: null,
    });

    expect(rows.prices.size).toBe(0);
    // No symbol is no failure of the source.
    expect(rows.runs.map((each) => each.outcome)).toEqual(["succeeded"]);

    await run(rows, {}, calls, NOW + (LOOKUP_AGAIN_DAYS - 1) * DAY_MS);

    expect(calls.lookups).toEqual([BONDS]);

    // A week later, it may be listed since: asked again, and found this time.
    await run(
      rows,
      {
        symbols: new Map([[BONDS, "XBND.DE"]]),
        quotes: new Map([["XBND.DE", quote("98.1")]]),
      },
      calls,
      NOW + LOOKUP_AGAIN_DAYS * DAY_MS,
    );

    expect(calls.lookups).toEqual([BONDS, BONDS]);
    expect(symbolOf(rows, BONDS)?.symbol).toBe("XBND.DE");
    expect(rows.prices.size).toBe(1);
  });

  test("a source down: nothing else fails, no mapping kept, the failure's time recorded", async () => {
    const rows = memoryPrices({ isins: [WORLD, EMERGING] });
    const calls = noFakeCalls();

    const summary = await run(
      rows,
      {
        symbols: new Map([
          [WORLD, "XWLD.PA"],
          [EMERGING, "XEMG.PA"],
        ]),
        quotes: new Map([["XEMG.PA", quote("24.55")]]),
        down: new Set([WORLD]),
      },
      calls,
    );

    expect(summary).toMatchObject({ isins: 2, lookedUp: 2, priced: 1, failed: 1 });
    // The ISIN after the one that failed is fetched all the same.
    expect(calls.lookups).toEqual([WORLD, EMERGING]);
    expect(symbolOf(rows, WORLD)).toBeUndefined();
    expect(symbolOf(rows, EMERGING)?.symbol).toBe("XEMG.PA");
    expect([...rows.prices.values()].map((each) => each.isin)).toEqual([EMERGING]);
    expect(rows.settings.failedAt).toEqual(new Date(NOW));
    expect(rows.settings.succeededAt).toBeNull();

    // Down for every call: nothing kept at all, and the next run looks it up again.
    const nothing = memoryPrices({ isins: [WORLD] });

    await run(nothing, { down: "everything" }, noFakeCalls());

    expect(nothing.symbols.size).toBe(0);
    expect(nothing.prices.size).toBe(0);
    expect(nothing.runs.map((each) => each.outcome)).toEqual(["failed"]);
  });

  test("a price fetch that fails marks its mapping, until a price is kept again", async () => {
    const rows = memoryPrices({ isins: [WORLD] });
    const symbols = new Map([[WORLD, "XWLD.PA"]]);

    await run(rows, { symbols, down: new Set(["XWLD.PA"]) }, noFakeCalls());

    expect(symbolOf(rows, WORLD)).toMatchObject({ symbol: "XWLD.PA", failedAt: new Date(NOW) });

    // A quote in no ISO 4217 code fails that ISIN as the source down does.
    await run(
      rows,
      { symbols, quotes: new Map([["XWLD.PA", quote("12", "ZAc")]]) },
      noFakeCalls(),
      NOW + DAY_MS,
    );

    expect(symbolOf(rows, WORLD)?.failedAt).toEqual(new Date(NOW + DAY_MS));
    expect(rows.prices.size).toBe(0);

    await run(
      rows,
      { symbols, quotes: new Map([["XWLD.PA", quote("113")]]) },
      noFakeCalls(),
      NOW + 2 * DAY_MS,
    );

    expect(symbolOf(rows, WORLD)?.failedAt).toBeNull();
    expect(rows.prices.size).toBe(1);
  });

  test("every run marks the mappings of the ISINs it finds held as seen", async () => {
    const rows = memoryPrices({ isins: [WORLD, BONDS] });

    const answers: FakeAnswers = {
      symbols: new Map([[WORLD, "XWLD.PA"]]),
      quotes: new Map([["XWLD.PA", quote("112")]]),
    };

    await run(rows, answers, noFakeCalls());
    await run(rows, answers, noFakeCalls(), NOW + DAY_MS);

    expect(symbolOf(rows, WORLD)?.seenAt).toEqual(new Date(NOW + DAY_MS));
    // Not looked up again, seen all the same.
    expect(symbolOf(rows, BONDS)).toMatchObject({
      lookedUpAt: new Date(NOW),
      seenAt: new Date(NOW + DAY_MS),
    });

    // Fetched again, the day's price is replaced and its fetch time moves.
    expect(rows.prices.get(`${WORLD} 2026-11-27`)?.fetchedAt).toEqual(new Date(NOW + DAY_MS));
  });

  test("fetching switched off: no call, nothing kept, nothing recorded", async () => {
    const rows = memoryPrices({ isins: [WORLD] });
    const calls = noFakeCalls();

    rows.settings = { ...rows.settings, enabled: false };

    expect(await run(rows, { symbols: new Map([[WORLD, "XWLD.PA"]]) }, calls)).toMatchObject({
      ran: false,
    });

    expect(calls).toEqual({ lookups: [], prices: [] });
    expect(rows.symbols.size).toBe(0);
    expect(rows.runs).toEqual([]);
  });

  test("no ISIN held: the source is asked nothing, and no run is recorded", async () => {
    const rows = memoryPrices();
    const calls = noFakeCalls();

    expect(await run(rows, {}, calls)).toMatchObject({ ran: true, isins: 0 });
    expect(calls).toEqual({ lookups: [], prices: [] });
    expect(rows.runs).toEqual([]);
  });
});
