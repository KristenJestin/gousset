import { Effect, Layer, Option, Schema } from "effect";

import { PriceHttp, PriceSource, PriceSourceDown, YAHOO } from "./source";
import type { PriceQuote, PriceRequest } from "./source";

// Yahoo Finance as a price source (#251): its API is unofficial and may change, so tests never call
// it (`./yahoo.test.ts` answers its requests from recorded shapes). Two calls, and nothing in them
// but an ISIN or a symbol and Yahoo's fixed parameters, as the README's "Prices" says:
// - the symbol of an ISIN: `GET /v1/finance/search?q=<ISIN>`, its first quote's symbol;
// - a symbol's last close: `GET /v8/finance/chart/<symbol>?range=5d&interval=1d`, the last day
//   with a close, as the exchange dates it.

/** Yahoo's API host. */
export const YAHOO_ORIGIN = "https://query2.finance.yahoo.com";

/**
 * The headers of every request: fixed, the same for every installation and every call. Yahoo
 * answers a request with no browser-like agent with 429 more often.
 */
export const YAHOO_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ["Accept", "application/json"],
  ["User-Agent", "Mozilla/5.0 (compatible; Gousset)"],
];

/** The decimals a close is written with when Yahoo gives no `priceHint`. */
const DEFAULT_DECIMALS = 4;

/** The most decimals a price keeps (`packages/core`, decimal). */
const MAX_DECIMALS = 10;

const SearchAnswer = Schema.Struct({
  quotes: Schema.optional(Schema.Array(Schema.Struct({ symbol: Schema.optional(Schema.String) }))),
});

const ChartAnswer = Schema.Struct({
  chart: Schema.Struct({
    result: Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          meta: Schema.Struct({
            currency: Schema.NullOr(Schema.String),
            gmtoffset: Schema.optional(Schema.Number),
            priceHint: Schema.optional(Schema.Number),
          }),
          timestamp: Schema.optional(Schema.Array(Schema.Number)),
          indicators: Schema.Struct({
            quote: Schema.Array(
              Schema.Struct({ close: Schema.optional(Schema.Array(Schema.NullOr(Schema.Number))) }),
            ),
          }),
        }),
      ),
    ),
  }),
});

type Chart = NonNullable<(typeof ChartAnswer.Type)["chart"]["result"]>[number];

const decodeSearch = Schema.decodeUnknownEffect(Schema.fromJsonString(SearchAnswer));

const decodeChart = Schema.decodeUnknownEffect(Schema.fromJsonString(ChartAnswer));

const unreadable = () => new PriceSourceDown({ reason: "unreadable" });

/** The request for `path`, with Yahoo's fixed headers. */
function requestOf(path: string, query: ReadonlyArray<readonly [string, string]>): PriceRequest {
  const search = new URLSearchParams(query.map(([key, value]) => [key, value]));

  return { url: `${YAHOO_ORIGIN}${path}?${search.toString()}`, headers: YAHOO_HEADERS };
}

/** The search for an ISIN: the ISIN, and parameters that ask for one quote and nothing else. */
export const searchRequest = (isin: string): PriceRequest =>
  requestOf("/v1/finance/search", [
    ["q", isin],
    ["quotesCount", "1"],
    ["newsCount", "0"],
    ["listsCount", "0"],
    ["enableFuzzyQuery", "false"],
  ]);

/** The chart of a symbol: its daily closes of the last five days. */
export const chartRequest = (symbol: string): PriceRequest =>
  requestOf(`/v8/finance/chart/${encodeURIComponent(symbol)}`, [
    ["range", "5d"],
    ["interval", "1d"],
  ]);

/** A body, once its status says it is an answer. */
const bodyOf = (status: number, body: string) =>
  status === 200 ? Effect.succeed(body) : Effect.fail(new PriceSourceDown({ reason: "status" }));

/** A day of the exchange's calendar: the bar's instant moved by the exchange's offset to UTC. */
function exchangeDay(seconds: number, offsetSeconds: number): string {
  return new Date((seconds + offsetSeconds) * 1000).toISOString().slice(0, 10);
}

/** The last day with a close, written with the decimals Yahoo says the symbol is quoted with. */
function lastClose(chart: Chart): Option.Option<PriceQuote> {
  const timestamps = chart.timestamp ?? [];
  const closes = chart.indicators.quote[0]?.close ?? [];
  const currency = chart.meta.currency;

  if (currency === null) {
    return Option.none();
  }

  const decimals = Math.min(
    Math.max(Math.trunc(chart.meta.priceHint ?? DEFAULT_DECIMALS), 0),
    MAX_DECIMALS,
  );

  for (let at = Math.min(timestamps.length, closes.length) - 1; at >= 0; at -= 1) {
    const close = closes[at];
    const seconds = timestamps[at];

    if (close !== undefined && close !== null && seconds !== undefined && Number.isFinite(close)) {
      return Option.some({
        day: exchangeDay(seconds, chart.meta.gmtoffset ?? 0),
        price: close.toFixed(decimals),
        currency,
      });
    }
  }

  return Option.none();
}

/** Yahoo Finance as `PriceSource`, on the `PriceHttp` it is given. */
export const yahooPriceSource = Layer.effect(
  PriceSource,
  Effect.gen(function* () {
    const http = yield* PriceHttp;

    return {
      id: YAHOO,

      lookupSymbol: (isin) =>
        Effect.gen(function* () {
          const response = yield* http.get(searchRequest(isin));
          const body = yield* bodyOf(response.status, response.body);
          const answer = yield* decodeSearch(body).pipe(Effect.mapError(unreadable));
          const symbol = (answer.quotes ?? []).find((quote) => quote.symbol !== undefined)?.symbol;

          return symbol === undefined || symbol === "" ? Option.none() : Option.some(symbol);
        }),

      latestPrice: (symbol) =>
        Effect.gen(function* () {
          const response = yield* http.get(chartRequest(symbol));
          const body = yield* bodyOf(response.status, response.body);
          const answer = yield* decodeChart(body).pipe(Effect.mapError(unreadable));
          const [chart] = answer.chart.result ?? [];
          const quote = chart === undefined ? Option.none() : lastClose(chart);

          return yield* Option.match(quote, {
            onNone: () => Effect.fail(unreadable()),
            onSome: (found) => Effect.succeed(found),
          });
        }),
    };
  }),
);
