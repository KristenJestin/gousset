import type { QueryFailed } from "@gousset/db/user-data";
import { Context } from "effect";
import type { Effect } from "effect";

import type { PriceSourceId } from "./source";

// What the daily prices read and write (#251; docs/data-model.md, v0.6), as the app's own role:
// the price settings of the installation, the ISINs of every user's securities and nothing else of
// them, the symbols and the prices. The database's (`./store-database`) and an in-memory one for
// the tests (`./store-memory`). Every time it writes is its own clock's: the database's `now()`.

/** The price settings, as the settings page shows them. */
export type PriceSettings = {
  /** Fetching is on: the daily job runs. Off, prices are entered by hand. */
  readonly enabled: boolean;
  /** The source the administrator chose, or the default. */
  readonly source: PriceSourceId;
  /** When the job last ended with every call to the source answered; null for never. */
  readonly succeededAt: Date | null;
  /** When the job last ended with a call to the source failed; null for never. */
  readonly failedAt: Date | null;
};

/** What the administrator changes. */
export type PriceSettingsChange = { readonly enabled: boolean; readonly source: PriceSourceId };

/** A day's price of an ISIN, as `security_price` keeps it. */
export type StoredPrice = {
  readonly isin: string;
  readonly day: string;
  /** As Postgres writes a `numeric`: a point, no trailing zero. */
  readonly price: string;
  /** ISO 4217. */
  readonly currency: string;
  readonly source: PriceSourceId;
};

/** An ISIN's mapping kept: its symbol, null for none, and when it was looked up. */
export type KnownSymbol = { readonly symbol: string | null; readonly lookedUpAt: Date };

/** How a run of the price job ended, which the settings page shows. */
export type PriceRunOutcome = "succeeded" | "failed";

/** The prices' rows, as the app's own role reaches them. */
export class PriceStore extends Context.Service<
  PriceStore,
  {
    /** The settings, their defaults when the administrator never changed any. */
    readonly settings: Effect.Effect<PriceSettings, QueryFailed>;
    readonly changeSettings: (change: PriceSettingsChange) => Effect.Effect<void, QueryFailed>;
    /** Every ISIN of every user's securities, once each: what the job prices. */
    readonly isins: Effect.Effect<ReadonlyArray<string>, QueryFailed>;
    /** The mappings `source` keeps of these ISINs, by ISIN; one never looked up is not there. */
    readonly symbols: (
      source: PriceSourceId,
      isins: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyMap<string, KnownSymbol>, QueryFailed>;
    /** The run saw these ISINs held: their mappings' `seen_at` is now. */
    readonly markSeen: (
      source: PriceSourceId,
      isins: ReadonlyArray<string>,
    ) => Effect.Effect<void, QueryFailed>;
    /** Keeps an ISIN's symbol, or that it has none, looked up and seen now; no failure left. */
    readonly keepSymbol: (
      source: PriceSourceId,
      isin: string,
      symbol: string | null,
    ) => Effect.Effect<void, QueryFailed>;
    /**
     * Keeps a day's price of an ISIN, replacing the one of that day, fetched now; its mapping's
     * failure is cleared.
     */
    readonly keepPrice: (price: StoredPrice) => Effect.Effect<void, QueryFailed>;
    /** The symbol's price fetch failed: its mapping's `failed_at` is now. */
    readonly priceFailed: (source: PriceSourceId, isin: string) => Effect.Effect<void, QueryFailed>;
    /** Records that a run ended now, and how. */
    readonly recordRun: (outcome: PriceRunOutcome) => Effect.Effect<void, QueryFailed>;
  }
>()("@gousset/core/PriceStore") {}
