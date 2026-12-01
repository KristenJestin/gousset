import {
  PRICE_SOURCES,
  PriceSettingsInput,
  STALE_AFTER_DAYS,
  changePriceSettings,
  databasePriceStore,
  priceSettings,
} from "@gousset/core";
import type { PriceSettings } from "@gousset/core";
import { createServerFn } from "@tanstack/react-start";
import { Effect, Schema } from "effect";

import { McpRefusal, signedIn } from "@/functions/mcp";
import { db } from "@/services";

// The price settings of the installation (#251; docs/data-model.md, v0.6, `installation_settings`),
// as the administrator's settings show them, guarded as the MCP door's switch is: every signed-in
// user reads whether prices are fetched (their positions say why one has no price), the
// administrator alone changes it.

const store = databasePriceStore(db);

/**
 * The settings as a page reads them: the times as ISO 8601, null for never; and the days a price
 * stays fresh, which the page says once fetching is off.
 */
function shownOf(settings: PriceSettings, canManage: boolean) {
  return {
    canManage,
    enabled: settings.enabled,
    source: settings.source,
    sources: PRICE_SOURCES,
    succeededAt: settings.succeededAt?.toISOString() ?? null,
    failedAt: settings.failedAt?.toISOString() ?? null,
    staleAfterDays: STALE_AFTER_DAYS,
  };
}

/**
 * Whether prices are fetched, from which source, and when the job last worked and last failed;
 * `canManage` for the administrator.
 */
export const getPriceSettings = createServerFn({ method: "GET" })
  .middleware([signedIn])
  .handler(({ context }) =>
    Effect.runPromise(
      priceSettings.pipe(
        Effect.map((settings) => shownOf(settings, context.isAdmin)),
        Effect.provide(store),
      ),
    ),
  );

/** The administrator switches fetching on or off and chooses the source, for every user at once. */
export const setPriceSettings = createServerFn({ method: "POST" })
  .middleware([signedIn])
  .validator(Schema.toStandardSchemaV1(PriceSettingsInput))
  .handler(({ context, data }) => {
    if (!context.isAdmin) {
      throw new Error(McpRefusal.adminOnly);
    }

    return Effect.runPromise(
      changePriceSettings(data).pipe(
        Effect.map((settings) => shownOf(settings, true)),
        Effect.provide(store),
      ),
    );
  });
