import type { QueryFailed } from "@gousset/db/user-data";
import { Context, Effect, Schema } from "effect";
import type { Layer } from "effect";

import { DEFAULT_PRICE_SOURCE, PriceSourceIdSchema } from "./source";
import type { PriceSourceId } from "./source";
import { PriceStore } from "./store";
import type { PriceSettings, PriceSettingsChange } from "./store";

// The price settings of the installation (#251; docs/data-model.md, v0.6, `installation_settings`):
// whether prices are fetched, from which source, and when the job last worked and last failed. The
// administrator alone changes them (the web app's server functions check it); the job reads them
// at each run.

/** What the administrator gives: fetching on or off, and the source. */
export const PriceSettingsInput = Schema.Struct({
  enabled: Schema.Boolean,
  source: PriceSourceIdSchema,
});

/** The installation's price settings. */
export const priceSettings: Effect.Effect<PriceSettings, QueryFailed, PriceStore> = Effect.gen(
  function* () {
    const store = yield* PriceStore;

    return yield* store.settings;
  },
);

/** Switches fetching on or off, and chooses the source; the settings as they are then. */
export const changePriceSettings = (
  change: PriceSettingsChange,
): Effect.Effect<PriceSettings, QueryFailed, PriceStore> =>
  Effect.gen(function* () {
    const store = yield* PriceStore;

    yield* store.changeSettings(change);

    return yield* store.settings;
  });

/** What a read of positions needs of the settings: why a position may have no price. */
export type FetchingState = { readonly enabled: boolean; readonly source: PriceSourceId };

/**
 * Where the reads of positions learn whether prices are fetched, and from which source: a user's
 * transaction cannot read the installation's settings, which are the app's role's. By default the
 * settings of an installation that never changed them (on, the default source); the web app
 * provides the real ones, read as the app's role (`priceFetchingOf`), as it provides `Today`.
 */
export const PriceFetching = Context.Reference<{ readonly state: Effect.Effect<FetchingState> }>(
  "@gousset/core/PriceFetching",
  {
    defaultValue: () => ({
      state: Effect.succeed({ enabled: true, source: DEFAULT_PRICE_SOURCE }),
    }),
  },
);

/** `PriceFetching` read from the settings of `store`, each time a position is read. */
export function priceFetchingOf(store: Layer.Layer<PriceStore>) {
  return {
    state: priceSettings.pipe(
      Effect.map((settings): FetchingState => ({
        enabled: settings.enabled,
        source: settings.source,
      })),
      Effect.provide(store),
      Effect.orDie,
    ),
  };
}
