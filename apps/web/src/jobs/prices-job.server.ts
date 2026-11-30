import {
  PriceSource,
  databasePriceStore,
  fetchPriceHttp,
  fetchPrices,
  priceSettings,
  yahooPriceSource,
} from "@gousset/core";
import type { PriceSourceCalls, PriceSourceId } from "@gousset/core";
import { annotate, withSpan } from "@gousset/telemetry";
import { Effect, Layer, Option, Schema } from "effect";

import { db } from "../database.server";
import { JobFailed, defineJob } from "./define";

// The daily prices (#251; docs/architecture.md, "Background jobs"): `fetchPrices` of
// `packages/core`, on the source the settings name, as the app's own role. Nothing but an ISIN or
// a symbol leaves the server (the README's "Prices"). A failure of the source fails one ISIN and
// no one's request; the job is not retried: the next day's run tries again.

/** The source of each id, reaching the network through the platform's `fetch`. */
function sourceOf(id: PriceSourceId): Layer.Layer<PriceSource> {
  switch (id) {
    case "yahoo": {
      return yahooPriceSource.pipe(Layer.provide(fetchPriceHttp));
    }
  }
}

/** Marks the current price call's span as failed. */
const failed = () => annotate({ "gousset.price.outcome": "failed" });

/**
 * The source, each call in a span of its own: its source, which call and how it ended, its
 * duration the span's (docs/architecture.md, "Telemetry": price calls succeeded, failed, and their
 * duration). Never the ISIN, the symbol or the price.
 */
function observed(source: PriceSourceCalls): PriceSourceCalls {
  const span = (call: "symbol" | "price") =>
    withSpan("price call", { "gousset.price.source": source.id, "gousset.price.call": call });

  return {
    id: source.id,
    lookupSymbol: (isin) =>
      source.lookupSymbol(isin).pipe(
        Effect.tap((found) =>
          annotate({ "gousset.price.outcome": Option.isSome(found) ? "succeeded" : "noSymbol" }),
        ),
        Effect.tapError(failed),
        span("symbol"),
      ),
    latestPrice: (symbol) =>
      source.latestPrice(symbol).pipe(
        Effect.tap(() => annotate({ "gousset.price.outcome": "succeeded" })),
        Effect.tapError(failed),
        span("price"),
      ),
  };
}

/** The source the settings name, observed. */
const observedSource = (id: PriceSourceId) =>
  Layer.effect(
    PriceSource,
    Effect.gen(function* () {
      return observed(yield* PriceSource);
    }),
  ).pipe(Layer.provide(sourceOf(id)));

const store = databasePriceStore(db);

/** Fetches every held ISIN's price once a day, early in the morning (UTC), after the closes. */
export const pricesJob = defineJob({
  name: "fetch-prices",
  input: Schema.Struct({}),
  steps: ["fetch"],
  retries: { limit: 0, delaySeconds: 0, backoff: false },
  timeoutSeconds: 3600,
  schedule: "17 5 * * *",
  run: () =>
    Effect.gen(function* () {
      const settings = yield* priceSettings;

      yield* fetchPrices.pipe(Effect.provide(observedSource(settings.source)));

      return { months: [] };
    }).pipe(
      Effect.provide(store),
      Effect.mapError(() => new JobFailed({ code: "QUERY_FAILED", retry: false })),
    ),
});
