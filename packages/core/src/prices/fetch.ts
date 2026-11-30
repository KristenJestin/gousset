import type { QueryFailed } from "@gousset/db/user-data";
import { Clock, Effect, Option, Result } from "effect";

import { keptQuote } from "./quote";
import { PriceSource } from "./source";
import { PriceStore } from "./store";
import type { KnownSymbol } from "./store";

// The daily fetch of prices (#251; docs/data-model.md, v0.6), as the price job runs it once a day
// and an end-to-end test runs it on a fake source. Fetching switched off, it does nothing and asks
// the source nothing. Otherwise, for every ISIN of every user's securities, once each:
// - its mapping, when it has one, is marked seen by this run (`seen_at`), so that a user who began
//   holding the ISIN since sees it from now on, and not before (no one learns what others hold);
// - an ISIN never looked up, or found with no symbol more than `LOOKUP_AGAIN_DAYS` ago, is looked up
//   at the source, and the mapping kept, a null one too ("no symbol found");
// - each symbol's last price is kept by its day, fetched now; a fetch that fails marks the mapping
//   (`failed_at`), which the next price kept clears.
// Only an ISIN or a symbol reaches the source. A call that fails (the source down, a quote that
// cannot be kept) fails that ISIN alone, and the next day's run tries it again; a lookup that fails
// keeps nothing.
//
// The run is recorded on the settings: `prices_succeeded_at` when every call to the source was
// answered, `prices_failed_at` when one failed, the others kept all the same. A run with no ISIN to
// price asked the source nothing, and records nothing.

/** Days after which an ISIN the source had no symbol for is looked up again: it may be listed since. */
export const LOOKUP_AGAIN_DAYS = 7;

const DAY_MS = 86_400_000;

/** What one ISIN came to. */
type IsinOutcome = {
  /** Its symbol was looked up in this run. */
  readonly lookedUp: boolean;
  readonly result: "priced" | "noSymbol" | "failed";
};

/** What a run did, counted: never an ISIN, a symbol or a price. */
export type FetchSummary = {
  /** False when fetching is switched off: nothing was asked. */
  readonly ran: boolean;
  /** The ISINs held, once each. */
  readonly isins: number;
  /** The ISINs looked up at the source in this run. */
  readonly lookedUp: number;
  /** The ISINs the source has no symbol for. */
  readonly noSymbol: number;
  /** The ISINs whose price was kept. */
  readonly priced: number;
  /** The ISINs a call failed for. */
  readonly failed: number;
};

const NOTHING: FetchSummary = {
  ran: true,
  isins: 0,
  lookedUp: 0,
  noSymbol: 0,
  priced: 0,
  failed: 0,
};

/** The last price of `symbol`, kept for `isin`; `failed`, and marked so, when it cannot be. */
const priceOf = (isin: string, symbol: string) =>
  Effect.gen(function* () {
    const source = yield* PriceSource;
    const store = yield* PriceStore;
    const failed = Effect.as(store.priceFailed(source.id, isin), "failed" as const);

    return yield* Effect.matchEffect(source.latestPrice(symbol), {
      onFailure: () => failed,
      onSuccess: (quote) => {
        const kept = keptQuote(quote);

        return Result.isFailure(kept)
          ? failed
          : Effect.as(
              store.keepPrice({ isin, ...kept.success, source: source.id }),
              "priced" as const,
            );
      },
    });
  });

/** Whether the ISIN is to be looked up: never asked, or found with no symbol a week ago or more. */
const toLookUp = (known: KnownSymbol | undefined, now: number) =>
  known === undefined ||
  (known.symbol === null && now - known.lookedUpAt.getTime() >= LOOKUP_AGAIN_DAYS * DAY_MS);

/** One ISIN: its symbol, looked up when it is due, then its price. */
function fetchOne(
  isin: string,
  known: KnownSymbol | undefined,
  now: number,
): Effect.Effect<IsinOutcome, QueryFailed, PriceSource | PriceStore> {
  if (known !== undefined && !toLookUp(known, now)) {
    return known.symbol === null
      ? Effect.succeed({ lookedUp: false, result: "noSymbol" })
      : Effect.map(priceOf(isin, known.symbol), (result) => ({ lookedUp: false, result }));
  }

  return Effect.gen(function* () {
    const source = yield* PriceSource;
    const store = yield* PriceStore;

    return yield* Effect.matchEffect(source.lookupSymbol(isin), {
      // Down: nothing kept, so that the next run looks it up again.
      onFailure: () => Effect.succeed<IsinOutcome>({ lookedUp: true, result: "failed" }),
      onSuccess: (found) =>
        Effect.gen(function* () {
          yield* store.keepSymbol(source.id, isin, Option.getOrNull(found));

          const result = Option.isSome(found)
            ? yield* priceOf(isin, found.value)
            : ("noSymbol" as const);

          return { lookedUp: true, result };
        }),
    });
  });
}

/**
 * Fetches the day's prices of every ISIN held on the installation from `PriceSource`, as the
 * settings allow (`PriceStore`). A failure of the source fails one ISIN and never the run; only
 * the database failing fails it.
 */
export const fetchPrices: Effect.Effect<FetchSummary, QueryFailed, PriceSource | PriceStore> =
  Effect.gen(function* () {
    const store = yield* PriceStore;
    const source = yield* PriceSource;
    const settings = yield* store.settings;

    if (!settings.enabled) {
      return { ...NOTHING, ran: false };
    }

    const isins = yield* store.isins;

    if (isins.length === 0) {
      return NOTHING;
    }

    const known = yield* store.symbols(source.id, isins);
    const now = yield* Clock.currentTimeMillis;

    yield* store.markSeen(source.id, isins);

    const outcomes = yield* Effect.forEach(isins, (isin) => fetchOne(isin, known.get(isin), now));

    const count = (result: IsinOutcome["result"]) =>
      outcomes.filter((outcome) => outcome.result === result).length;

    const summary: FetchSummary = {
      ran: true,
      isins: isins.length,
      lookedUp: outcomes.filter((outcome) => outcome.lookedUp).length,
      noSymbol: count("noSymbol"),
      priced: count("priced"),
      failed: count("failed"),
    };

    yield* store.recordRun(summary.failed > 0 ? "failed" : "succeeded");

    return summary;
  });
