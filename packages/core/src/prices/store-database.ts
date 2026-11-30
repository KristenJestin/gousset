import type { Database } from "@gousset/db";
import { security } from "@gousset/db/schema/investments";
import { securityPrice, securitySymbol } from "@gousset/db/schema/prices";
import { installationSettings } from "@gousset/db/schema/settings";
import { QueryFailed } from "@gousset/db/user-data";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { Effect, Layer, Option, Schema } from "effect";

import { DEFAULT_PRICE_SOURCE, PriceSourceIdSchema } from "./source";
import { PriceStore } from "./store";
import type { KnownSymbol, PriceSettings } from "./store";

// `PriceStore` on the app's database, as the app's own role (`gousset_app`), outside any user's
// transaction: the installation's settings, which it owns, the prices and symbols, which only it
// writes, and the column `isin` of every user's `security`, the one column of a user's table it
// is granted (docs/data-model.md, "Ownership and isolation"; migration `*_prices_isolation`).

const SETTINGS_ROW = 1;

// Drizzle wraps the driver's error, keeping it as the cause.
const SqlState = Schema.Struct({ code: Schema.String });
const sqlState = Schema.decodeUnknownOption(SqlState);
const wrappedSqlState = Schema.decodeUnknownOption(Schema.Struct({ cause: SqlState }));

/** A query of the app's, its failure as Postgres's code alone (never its message). */
function query<A>(work: () => Promise<A>): Effect.Effect<A, QueryFailed> {
  return Effect.tryPromise({
    try: work,
    catch: (error) =>
      new QueryFailed({
        code: sqlState(error).pipe(
          Option.orElse(() => Option.map(wrappedSqlState(error), (wrapped) => wrapped.cause)),
          Option.match({ onNone: () => "UNKNOWN", onSome: (state) => state.code }),
        ),
      }),
  });
}

const isSource = Schema.is(PriceSourceIdSchema);

/** `PriceStore` on `db`, the app's handle (`createDb`). */
export function databasePriceStore(db: Database): Layer.Layer<PriceStore> {
  return Layer.succeed(PriceStore, {
    settings: query(async (): Promise<PriceSettings> => {
      const [row] = await db
        .select({
          enabled: installationSettings.pricesEnabled,
          source: installationSettings.priceSource,
          succeededAt: installationSettings.pricesSucceededAt,
          failedAt: installationSettings.pricesFailedAt,
        })
        .from(installationSettings)
        .where(eq(installationSettings.id, SETTINGS_ROW));

      return {
        enabled: row?.enabled ?? true,
        // A source no longer shipped is read as the default.
        source: row !== undefined && isSource(row.source) ? row.source : DEFAULT_PRICE_SOURCE,
        succeededAt: row?.succeededAt ?? null,
        failedAt: row?.failedAt ?? null,
      };
    }),

    changeSettings: (change) =>
      query(async () => {
        await db
          .insert(installationSettings)
          .values({ id: SETTINGS_ROW, pricesEnabled: change.enabled, priceSource: change.source })
          .onConflictDoUpdate({
            target: installationSettings.id,
            set: { pricesEnabled: change.enabled, priceSource: change.source },
          });
      }),

    isins: query(async () => {
      // Only the column granted: `security_isins_for_prices` lets the app's role see every row.
      const rows = await db
        .selectDistinct({ isin: security.isin })
        .from(security)
        .where(isNotNull(security.isin));

      return rows.flatMap((row) => (row.isin === null ? [] : [row.isin]));
    }),

    symbols: (source, isins) =>
      query(async () => {
        if (isins.length === 0) {
          return new Map<string, KnownSymbol>();
        }

        const rows = await db
          .select({
            isin: securitySymbol.isin,
            symbol: securitySymbol.symbol,
            lookedUpAt: securitySymbol.lookedUpAt,
          })
          .from(securitySymbol)
          .where(and(eq(securitySymbol.source, source), inArray(securitySymbol.isin, [...isins])));

        return new Map(
          rows.map((row): [string, KnownSymbol] => [
            row.isin,
            { symbol: row.symbol, lookedUpAt: row.lookedUpAt },
          ]),
        );
      }),

    markSeen: (source, isins) =>
      query(async () => {
        if (isins.length === 0) {
          return;
        }

        await db
          .update(securitySymbol)
          .set({ seenAt: sql`now()` })
          .where(and(eq(securitySymbol.source, source), inArray(securitySymbol.isin, [...isins])));
      }),

    keepSymbol: (source, isin, symbol) =>
      query(async () => {
        const looked = {
          symbol,
          lookedUpAt: sql`now()`,
          seenAt: sql`now()`,
          failedAt: null,
        };

        await db
          .insert(securitySymbol)
          .values({ source, isin, ...looked })
          .onConflictDoUpdate({
            target: [securitySymbol.source, securitySymbol.isin],
            set: looked,
          });
      }),

    keepPrice: (price) =>
      query(async () => {
        await db.transaction(async (transaction) => {
          await transaction
            .insert(securityPrice)
            .values({ ...price, fetchedAt: sql`now()` })
            .onConflictDoUpdate({
              target: [securityPrice.isin, securityPrice.day],
              set: {
                price: price.price,
                currency: price.currency,
                source: price.source,
                fetchedAt: sql`now()`,
              },
            });

          await transaction
            .update(securitySymbol)
            .set({ failedAt: null })
            .where(
              and(eq(securitySymbol.source, price.source), eq(securitySymbol.isin, price.isin)),
            );
        });
      }),

    priceFailed: (source, isin) =>
      query(async () => {
        await db
          .update(securitySymbol)
          .set({ failedAt: sql`now()` })
          .where(and(eq(securitySymbol.source, source), eq(securitySymbol.isin, isin)));
      }),

    recordRun: (outcome) =>
      query(async () => {
        const at = sql`now()`;

        const change =
          outcome === "succeeded" ? { pricesSucceededAt: at } : { pricesFailedAt: at };

        await db
          .insert(installationSettings)
          .values({ id: SETTINGS_ROW, ...change })
          .onConflictDoUpdate({ target: installationSettings.id, set: change });
      }),
  });
}
