import {
  MAX_INSTALMENTS,
  clearInstalmentPlan,
  markInstalmentPlan,
  markSubscription,
  subscriptionToPlan,
} from "@gousset/core";
import { createServerFn } from "@tanstack/react-start";
import { Effect, Schema } from "effect";

import { runCore } from "@/services";

import { signedIn, slowedInDevelopment } from "./month";

// The user's answers on what recurs (#324), from the review and a merchant's page, through the
// core functions MCP's `merchants` `edit` calls (`subscription`, `paid_on` with `instalments` or
// `clear_instalments`, #34 and #269). A refusal comes back as a code the page translates; a
// failure of the server itself is thrown.

/** Why an answer was refused: the merchant is gone, or no series of it was paid on that day. */
export type SubscriptionRefusalCode = "MERCHANT_NOT_FOUND" | "SERIES_NOT_FOUND";

const refused = (code: SubscriptionRefusalCode) => Effect.succeed({ ok: false as const, code });

const done = () => ({ ok: true as const });

/** A merchant's id as the page gives it; one that names none is not found. */
const MerchantId = Schema.String.check(Schema.isMaxLength(100));

/** A day one payment of the series was made, `YYYY-MM-DD`. */
const PaidOn = Schema.String.check(
  Schema.isPattern(/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/),
);

/**
 * A plan's count, 2 to `MAX_INSTALMENTS`, or "unknown" when the user does not know it (#576); null
 * says the series is no plan.
 */
const Count = Schema.NullOr(
  Schema.Union([
    Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: MAX_INSTALMENTS })),
    Schema.Literal("unknown"),
  ]),
);

const DismissInput = Schema.Struct({ merchantId: MerchantId, dismissed: Schema.Boolean });

const MarkInput = Schema.Struct({ merchantId: MerchantId, paidOn: PaidOn, count: Count });

const ClearInput = Schema.Struct({ merchantId: MerchantId, paidOn: PaidOn });

/**
 * Says a merchant's payments are no subscription (`dismissed`), so that none is proposed again, or
 * takes it back.
 */
export const setSubscriptionDismissed = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(DismissInput))
  .handler(({ data, context }) =>
    runCore(
      markSubscription(context.owner, data.merchantId, data.dismissed).pipe(
        Effect.map(done),
        Effect.catchTags({ MerchantNotFound: () => refused("MERCHANT_NOT_FOUND") }),
      ),
    ),
  );

/**
 * Says the merchant's series paid on `paidOn` is a purchase in `count` monthly instalments, of a
 * count unknown ("unknown", #576), or no plan (`count` null).
 */
export const markInstalments = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(MarkInput))
  .handler(({ data, context }) =>
    runCore(
      markInstalmentPlan(context.owner, data.merchantId, data.paidOn, data.count).pipe(
        Effect.map(done),
        Effect.catchTags({ InstalmentSeriesNotFound: () => refused("SERIES_NOT_FOUND") }),
      ),
    ),
  );

/** Takes back the user's answer on the merchant's series paid on `paidOn`, a plan or none. */
export const clearInstalments = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(ClearInput))
  .handler(({ data, context }) =>
    runCore(
      clearInstalmentPlan(context.owner, data.merchantId, data.paidOn).pipe(
        Effect.map(done),
        Effect.catchTags({ InstalmentSeriesNotFound: () => refused("SERIES_NOT_FOUND") }),
      ),
    ),
  );

// A subscription made planned (#280): what it prefills, read when its menu item is pressed; #282's
// create sheet shows it whole, and keeps it through `createPlanned` (./planned.ts).

/** Why reading what a subscription prefills was refused: no subscription of it was paid that day. */
export type PlannedRefusalCode = "SERIES_NOT_FOUND";

const refusedPlanned = (code: PlannedRefusalCode) => Effect.succeed({ ok: false as const, code });

const PlanInput = Schema.Struct({ merchantId: MerchantId, paidOn: PaidOn });

/** What the merchant's subscription paid on `paidOn` prefills as a planned payment. */
export const getSubscriptionToPlan = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(PlanInput))
  .handler(({ data, context }) =>
    runCore(
      subscriptionToPlan(context.owner, data.merchantId, data.paidOn).pipe(
        Effect.map((toPlan) => ({ ok: true as const, toPlan })),
        Effect.catchTags({ SubscriptionSeriesNotFound: () => refusedPlanned("SERIES_NOT_FOUND") }),
      ),
    ),
  );
