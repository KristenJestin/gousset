import { Clock, Effect, Layer } from "effect";

import { DEFAULT_PRICE_SOURCE } from "./source";
import type { PriceSourceId } from "./source";
import { PriceStore } from "./store";
import type { PriceRunOutcome, PriceSettings, StoredPrice } from "./store";

// An in-memory `PriceStore`, for tests: the rows the database keeps, in maps a test reads after the
// run, its times read from Effect's `Clock` (a `TestClock` in a test). A restart forgets them.

/** A mapping of the memory store, as `security_symbol` keeps it. */
export type MemorySymbol = {
  readonly symbol: string | null;
  readonly lookedUpAt: Date;
  readonly seenAt: Date;
  readonly failedAt: Date | null;
};

/** A price of the memory store, with when it was fetched. */
export type MemoryPrice = StoredPrice & { readonly fetchedAt: Date };

/** The rows of the memory store, which the test reads and changes. */
export type MemoryPrices = {
  settings: PriceSettings;
  /** The ISINs of every user's securities, as the database would give them. */
  isins: ReadonlyArray<string>;
  /** By `<source> <isin>`. */
  readonly symbols: Map<string, MemorySymbol>;
  /** By `<isin> <day>`. */
  readonly prices: Map<string, MemoryPrice>;
  /** Every run recorded, in order. */
  readonly runs: Array<{ readonly outcome: PriceRunOutcome; readonly at: Date }>;
};

/** Rows of no price yet, fetching on with the default source; `change` sets what a test needs. */
export function memoryPrices(change: Partial<MemoryPrices> = {}): MemoryPrices {
  return {
    settings: { enabled: true, source: DEFAULT_PRICE_SOURCE, succeededAt: null, failedAt: null },
    isins: [],
    symbols: new Map(),
    prices: new Map(),
    runs: [],
    ...change,
  };
}

/** The key of a mapping in `MemoryPrices.symbols`. */
export const symbolKey = (source: PriceSourceId, isin: string) => `${source} ${isin}`;

const now = Effect.map(Clock.currentTimeMillis, (millis) => new Date(millis));

/** `PriceStore` on `rows`. */
export function memoryPriceStore(rows: MemoryPrices): Layer.Layer<PriceStore> {
  /** Changes the mapping of `isin`, when there is one. */
  const changeSymbol = (
    source: PriceSourceId,
    isin: string,
    change: (symbol: MemorySymbol) => MemorySymbol,
  ) => {
    const key = symbolKey(source, isin);
    const current = rows.symbols.get(key);

    if (current !== undefined) {
      rows.symbols.set(key, change(current));
    }
  };

  return Layer.succeed(PriceStore, {
    settings: Effect.sync(() => rows.settings),

    changeSettings: (change) =>
      Effect.sync(() => {
        rows.settings = { ...rows.settings, ...change };
      }),

    isins: Effect.sync(() => [...new Set(rows.isins)]),

    symbols: (source, isins) =>
      Effect.sync(() => {
        const found = new Map<string, { symbol: string | null; lookedUpAt: Date }>();

        for (const isin of isins) {
          const known = rows.symbols.get(symbolKey(source, isin));

          if (known !== undefined) {
            found.set(isin, { symbol: known.symbol, lookedUpAt: known.lookedUpAt });
          }
        }

        return found;
      }),

    markSeen: (source, isins) =>
      Effect.map(now, (at) => {
        for (const isin of isins) {
          changeSymbol(source, isin, (symbol) => ({ ...symbol, seenAt: at }));
        }
      }),

    keepSymbol: (source, isin, symbol) =>
      Effect.map(now, (at) => {
        rows.symbols.set(symbolKey(source, isin), {
          symbol,
          lookedUpAt: at,
          seenAt: at,
          failedAt: null,
        });
      }),

    keepPrice: (price) =>
      Effect.map(now, (at) => {
        rows.prices.set(`${price.isin} ${price.day}`, { ...price, fetchedAt: at });
        changeSymbol(price.source, price.isin, (symbol) => ({ ...symbol, failedAt: null }));
      }),

    priceFailed: (source, isin) =>
      Effect.map(now, (at) => {
        changeSymbol(source, isin, (symbol) => ({ ...symbol, failedAt: at }));
      }),

    recordRun: (outcome) =>
      Effect.map(now, (at) => {
        rows.runs.push({ outcome, at });

        rows.settings =
          outcome === "succeeded"
            ? { ...rows.settings, succeededAt: at }
            : { ...rows.settings, failedAt: at };
      }),
  });
}
