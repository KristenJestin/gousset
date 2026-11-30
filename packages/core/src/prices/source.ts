import { Context, Effect, Layer, Schema } from "effect";
import type { Option } from "effect";

// Where the daily prices come from (#251; docs/data-model.md, v0.6): a source answers two
// questions, the symbol it knows an ISIN by and that symbol's last price. It is told an ISIN or a
// symbol and nothing else: no account, no quantity, no amount, no user. Yahoo Finance is the one
// shipped (`./yahoo`); a fake answers the tests (`./fake`). Another is one more implementation of
// `PriceSource` and one more id in `PRICE_SOURCES`.

/** Yahoo Finance (`./yahoo`). */
export const YAHOO = "yahoo";

/** The sources the administrator may choose from. */
export const PRICE_SOURCES = [YAHOO] as const;

/** A source's id, as `installation_settings.price_source` and `security_price.source` keep it. */
export type PriceSourceId = (typeof PRICE_SOURCES)[number];

/** The source of an installation whose administrator chose none. */
export const DEFAULT_PRICE_SOURCE = YAHOO;

/** A source's id, checked. */
export const PriceSourceIdSchema = Schema.Literals(PRICE_SOURCES);

/**
 * A symbol's last price as the source gives it: the market day it is for (`YYYY-MM-DD`, the
 * exchange's day, not the day it was asked), the price as an exact decimal written with a point,
 * and the currency code the source quotes it in, which may be no ISO 4217 code (`GBp`, pence).
 */
export type PriceQuote = {
  readonly day: string;
  readonly price: string;
  readonly currency: string;
};

/**
 * The source did not answer, or answered what cannot be read: down, slow past its time limit, a
 * status other than 200, a body that is not what it should be. Only a reason from a closed set is
 * kept, never the body or the ISIN.
 */
export class PriceSourceDown extends Schema.TaggedError<PriceSourceDown>()("PriceSourceDown", {
  reason: Schema.Literals(["unreachable", "timeout", "status", "unreadable"]),
}) {}

/** What a price source does. */
export type PriceSourceCalls = {
  /** Its id, which the rows it gives are kept under. */
  readonly id: PriceSourceId;
  /** The symbol it knows this ISIN by; none when it has none. */
  readonly lookupSymbol: (isin: string) => Effect.Effect<Option.Option<string>, PriceSourceDown>;
  /** The symbol's last price. */
  readonly latestPrice: (symbol: string) => Effect.Effect<PriceQuote, PriceSourceDown>;
};

/** The source the daily prices are fetched from. */
export class PriceSource extends Context.Service<PriceSource, PriceSourceCalls>()(
  "@gousset/core/PriceSource",
) {}

/** One request a source sends: a URL and its headers, nothing else; never a body. */
export type PriceRequest = {
  readonly url: string;
  readonly headers: ReadonlyArray<readonly [string, string]>;
};

/** What came back: its status and its body as text. */
export type PriceResponse = { readonly status: number; readonly body: string };

/**
 * How a source reaches the network: a GET, and its answer. Given to the source rather than called
 * directly, so that a test records every request it would send and answers it, with no network.
 */
export class PriceHttp extends Context.Service<
  PriceHttp,
  { readonly get: (request: PriceRequest) => Effect.Effect<PriceResponse, PriceSourceDown> }
>()("@gousset/core/PriceHttp") {}

/** How long one request to a source may take before it counts as down. */
export const PRICE_REQUEST_TIMEOUT_MS = 10_000;

/** What `fetch` throws when `AbortSignal.timeout` aborts it. */
const isTimeout = (error: Error) => error.name === "TimeoutError";

/**
 * `PriceHttp` on the platform's `fetch`: no cookie, no credential, nothing but the request's own
 * URL and headers; past `PRICE_REQUEST_TIMEOUT_MS`, the source counts as down.
 */
export const fetchPriceHttp = Layer.succeed(PriceHttp, {
  get: (request) =>
    Effect.tryPromise({
      try: async () => {
        const headers = new Headers();

        for (const [name, value] of request.headers) {
          headers.set(name, value);
        }

        const response = await fetch(request.url, {
          method: "GET",
          headers,
          credentials: "omit",
          signal: AbortSignal.timeout(PRICE_REQUEST_TIMEOUT_MS),
        });

        return { status: response.status, body: await response.text() };
      },
      catch: (error) =>
        new PriceSourceDown({
          reason: error instanceof Error && isTimeout(error) ? "timeout" : "unreachable",
        }),
    }),
});
