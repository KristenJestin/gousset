import { Effect, Layer, Option } from "effect";

import { DEFAULT_PRICE_SOURCE, PriceSource, PriceSourceDown } from "./source";
import type { PriceQuote } from "./source";

// A price source that answers from what it is given, with no network: for the unit tests and the
// end-to-end tests, which never call a real source (#251). It stands in for the default source, so
// that what it answers is kept as the source the settings name would have it.

/** What the fake answers. */
export type FakeAnswers = {
  /** The symbol of each ISIN it knows; any other ISIN has none, unless `others` says down. */
  readonly symbols?: ReadonlyMap<string, string>;
  /**
   * What it answers of an ISIN it does not know: no symbol (the default), or down, so that a run
   * keeps nothing of the ISINs a test does not name.
   */
  readonly others?: "none" | "down";
  /** The last price of each symbol it knows; asked for another, it fails as a source down does. */
  readonly quotes?: ReadonlyMap<string, PriceQuote>;
  /** ISINs and symbols whose call fails, as a source down; every call when `everything`. */
  readonly down?: ReadonlySet<string> | "everything";
};

/** What the fake was asked, in order: the ISINs looked up and the symbols priced. */
export type FakeCalls = { readonly lookups: Array<string>; readonly prices: Array<string> };

/** A record of no call yet, for `fakePriceSource` to fill. */
export const noFakeCalls = (): FakeCalls => ({ lookups: [], prices: [] });

/** A call that fails as a source down does. */
const down = () => Effect.fail(new PriceSourceDown({ reason: "unreachable" }));

/** The fake as `PriceSource`, writing each call it gets into `calls`. */
export function fakePriceSource(
  answers: FakeAnswers,
  calls: FakeCalls = noFakeCalls(),
): Layer.Layer<PriceSource> {
  const isDown = (asked: string) =>
    answers.down === "everything" || (answers.down?.has(asked) ?? false);

  return Layer.succeed(PriceSource, {
    id: DEFAULT_PRICE_SOURCE,

    lookupSymbol: (isin) =>
      Effect.suspend(() => {
        calls.lookups.push(isin);

        const symbol = answers.symbols?.get(isin);

        if (isDown(isin) || (symbol === undefined && answers.others === "down")) {
          return down();
        }

        return Effect.succeed(Option.fromNullishOr(symbol));
      }),

    latestPrice: (symbol) =>
      Effect.suspend(() => {
        calls.prices.push(symbol);

        const quote = answers.quotes?.get(symbol);

        return isDown(symbol) || quote === undefined ? down() : Effect.succeed(quote);
      }),
  });
}
