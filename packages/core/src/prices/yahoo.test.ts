import { Effect, Layer, Option } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, test } from "vite-plus/test";

import { fetchPrices } from "./fetch";
import { PriceHttp, PriceSource } from "./source";
import type { PriceRequest, PriceResponse, PriceSourceCalls, PriceSourceDown } from "./source";
import { memoryPriceStore, memoryPrices } from "./store-memory";
import type { MemoryPrices } from "./store-memory";
import { YAHOO_HEADERS, YAHOO_ORIGIN, yahooPriceSource } from "./yahoo";

// Issue #251: Yahoo Finance as a source, on an HTTP client that records each request and answers
// it with a body of the shape Yahoo gives, never reaching the network. What leaves the server is
// an ISIN or a symbol and Yahoo's fixed parameters and headers: no account, quantity, amount, user,
// cookie or authorization. Every ISIN and symbol is invented.

const WORLD = "XX0000000002";
const EMERGING = "XX0000000010";

const searchBody = (symbol: string | null) =>
  JSON.stringify({
    explains: [],
    count: symbol === null ? 0 : 1,
    quotes: symbol === null ? [] : [{ exchange: "PAR", symbol, quoteType: "ETF", score: 20_000 }],
    news: [],
  });

// 2026-11-26 at 23:30 UTC, past midnight in Paris (UTC+1): the exchange's day is the 27th. The
// last bar, the day under way, has no close yet.
const chartBody = (currency: string | null = "EUR") =>
  JSON.stringify({
    chart: {
      result: [
        {
          meta: { currency, symbol: "XWLD.PA", gmtoffset: 3600, priceHint: 4 },
          timestamp: [1_795_593_600, 1_795_735_800, 1_795_852_800],
          indicators: { quote: [{ close: [111.9, 112.45189666748047, null] }] },
        },
      ],
      error: null,
    },
  });

/** An HTTP client that records every request and answers each from `answer`. */
function recording(answer: (request: PriceRequest) => PriceResponse) {
  const sent: Array<PriceRequest> = [];

  const layer = Layer.succeed(PriceHttp, {
    get: (request) =>
      Effect.sync(() => {
        sent.push(request);

        return answer(request);
      }),
  });

  return { sent, layer };
}

const ok = (body: string): PriceResponse => ({ status: 200, body });

/** Yahoo's answers to a search of `WORLD` and to the chart of its symbol. */
const yahoo = (request: PriceRequest): PriceResponse => {
  const url = new URL(request.url);

  if (url.pathname === "/v1/finance/search") {
    return ok(searchBody(url.searchParams.get("q") === WORLD ? "XWLD.PA" : null));
  }

  return ok(chartBody());
};

function withSource<A, E>(
  http: Layer.Layer<PriceHttp>,
  call: (source: PriceSourceCalls) => Effect.Effect<A, E>,
) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const source = yield* PriceSource;

      return yield* call(source);
    }).pipe(Effect.provide(yahooPriceSource.pipe(Layer.provide(http)))),
  );
}

/** What a request carries: its address without its query, its query, its headers. */
function carried(request: PriceRequest) {
  const url = new URL(request.url);

  return {
    at: `${url.origin}${url.pathname}`,
    query: [...url.searchParams.entries()],
    headers: request.headers,
  };
}

/** Why the source is down when Yahoo answers `response` to a price, or `answered`. */
function reasonOf(response: PriceResponse) {
  return withSource(recording(() => response).layer, (source) =>
    source.latestPrice("XWLD.PA").pipe(
      Effect.map(() => "answered"),
      Effect.catchTag("PriceSourceDown", (down: PriceSourceDown) => Effect.succeed(down.reason)),
    ),
  );
}

describe("the Yahoo source", () => {
  test("looks an ISIN up by the ISIN alone, with Yahoo's fixed parameters", async () => {
    const { sent, layer } = recording(yahoo);

    expect(await withSource(layer, (source) => source.lookupSymbol(WORLD))).toEqual(
      Option.some("XWLD.PA"),
    );

    expect(sent.map(carried)).toEqual([
      {
        at: `${YAHOO_ORIGIN}/v1/finance/search`,
        query: [
          ["q", WORLD],
          ["quotesCount", "1"],
          ["newsCount", "0"],
          ["listsCount", "0"],
          ["enableFuzzyQuery", "false"],
        ],
        headers: YAHOO_HEADERS,
      },
    ]);
  });

  test("finds no symbol when Yahoo has none", async () => {
    const { layer } = recording(yahoo);

    expect(await withSource(layer, (source) => source.lookupSymbol(EMERGING))).toEqual(
      Option.none(),
    );
  });

  test("reads a symbol's last close, on the exchange's day, with its decimals", async () => {
    const { sent, layer } = recording(yahoo);

    expect(await withSource(layer, (source) => source.latestPrice("XWLD.PA"))).toEqual({
      day: "2026-11-27",
      price: "112.4519",
      currency: "EUR",
    });

    expect(sent.map(carried)).toEqual([
      {
        at: `${YAHOO_ORIGIN}/v8/finance/chart/XWLD.PA`,
        query: [
          ["range", "5d"],
          ["interval", "1d"],
        ],
        headers: YAHOO_HEADERS,
      },
    ]);
  });

  test("an answer other than 200, or one it cannot read, is the source down", async () => {
    expect(await reasonOf({ status: 429, body: "Too Many Requests" })).toBe("status");
    expect(await reasonOf(ok("<html>"))).toBe("unreadable");
    expect(await reasonOf(ok(chartBody(null)))).toBe("unreadable");
    expect(await reasonOf(ok(JSON.stringify({ chart: { result: null, error: {} } })))).toBe(
      "unreadable",
    );
  });

  test("a whole fetch sends nothing but ISINs, symbols and Yahoo's fixed parameters", async () => {
    const { sent, layer } = recording(yahoo);
    const rows = memoryPrices({ isins: [WORLD, EMERGING] });

    await fetchOn(rows, layer);

    expect(sent).toHaveLength(3);

    for (const request of sent) {
      const { at, query, headers } = carried(request);

      expect(at.startsWith(`${YAHOO_ORIGIN}/`)).toBe(true);
      expect(headers).toEqual(YAHOO_HEADERS);

      // The only value that is not Yahoo's own: the ISIN, in a search, or the symbol, in the path.
      const variable = query.flatMap(([key, value]) => (key === "q" ? [value] : []));

      expect(variable.every((value) => value === WORLD || value === EMERGING)).toBe(true);
      expect(query.map(([key]) => key).toSorted()).toEqual(
        at.endsWith("/search")
          ? ["enableFuzzyQuery", "listsCount", "newsCount", "q", "quotesCount"]
          : ["interval", "range"],
      );
    }

    // No cookie nor authorization goes with them, and no address names the user, their accounts
    // or their holdings, in any form.
    const names = sent.flatMap((request) => request.headers.map(([name]) => name.toLowerCase()));

    expect(names.filter((name) => name === "cookie" || name === "authorization")).toEqual([]);

    const addresses = sent.map((request) => request.url.toLowerCase()).join(" ");

    for (const word of ["user", "account", "quantity", "amount", "owner"]) {
      expect(addresses).not.toContain(word);
    }
  });

  test("with fetching switched off, no request is sent", async () => {
    const { sent, layer } = recording(yahoo);
    const rows = memoryPrices({ isins: [WORLD] });

    rows.settings = { ...rows.settings, enabled: false };

    await fetchOn(rows, layer);

    expect(sent).toEqual([]);
  });
});

/** Runs the fetch on `rows`, through Yahoo on `http`. */
function fetchOn(rows: MemoryPrices, http: Layer.Layer<PriceHttp>) {
  return Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-30T05:17:00Z"));

      return yield* fetchPrices;
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          memoryPriceStore(rows),
          yahooPriceSource.pipe(Layer.provide(http)),
          TestClock.layer(),
        ),
      ),
    ),
  );
}
