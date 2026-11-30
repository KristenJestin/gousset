import { security } from "@gousset/db/schema/investments";
import { securityManualPrice } from "@gousset/db/schema/prices";
import { UserData } from "@gousset/db/user-data";
import type { QueryFailed, UserTransaction } from "@gousset/db/user-data";
import { and, eq } from "drizzle-orm";
import { Context, Effect, Layer, Result, Schema } from "effect";

import { Day } from "../account-values";
import { isId } from "../imports/rows";
import { today } from "../today";
import { ZERO, compareDecimals, formatDecimal, parseDecimal } from "./decimal";
import { InvalidQuantity, SecurityNotFound } from "./errors";
import type { UnitAmount } from "./rows";

// Prices entered by hand (#251; docs/data-model.md, v0.6, `security_manual_price`): one user's own,
// for any of their securities, whether prices are fetched or not; in the security's currency, one a
// day, a later one of that day replacing it; never for a day after today. They count in a
// position's value beside the fetched prices: the later day wins, and on one day the hand's.

/** A price as given: its day, and one unit's price as written (`112,4519`). */
export type HandPriceInput = { readonly day: string; readonly price: string };

/** A price entered by hand, as it is read. */
export type HandPrice = {
  readonly securityId: string;
  readonly day: string;
  /** One unit's price, exact, in the security's currency. */
  readonly price: UnitAmount;
};

/**
 * A price entered by hand that cannot be kept: its day is no `YYYY-MM-DD` of the calendar
 * (`day`), or after today (`future`).
 */
export class HandPriceRefused extends Schema.TaggedError<HandPriceRefused>()("HandPriceRefused", {
  reason: Schema.Literals(["day", "future"]),
}) {}

/** No price entered by hand on this day for this security. */
export class HandPriceNotFound extends Schema.TaggedError<HandPriceNotFound>()(
  "HandPriceNotFound",
  { securityId: Schema.String, day: Schema.String },
) {}

const isDay = Schema.is(Day);

/** A price entered by hand that holds: its day, and its price as Postgres writes a `numeric`. */
export type CheckedHandPrice = { readonly day: string; readonly price: string };

/**
 * Checks a price entered by hand on `todayDay`: a day of the calendar, not after today, and a price
 * as a quantity is checked (an exact decimal, at most 10 decimals) that is above zero.
 */
export function checkHandPrice(
  input: HandPriceInput,
  todayDay: string,
): Result.Result<CheckedHandPrice, HandPriceRefused | InvalidQuantity> {
  if (!isDay(input.day)) {
    return Result.fail(new HandPriceRefused({ reason: "day" }));
  }

  if (input.day > todayDay) {
    return Result.fail(new HandPriceRefused({ reason: "future" }));
  }

  return Result.flatMap(parseDecimal(input.price), (price) =>
    compareDecimals(price, ZERO) > 0
      ? Result.succeed({ day: input.day, price: formatDecimal(price) })
      : Result.fail(new InvalidQuantity({ text: input.price })),
  );
}

/** The user's security of this id, with its currency; undefined for none. */
async function securityIn(transaction: UserTransaction, securityId: string) {
  if (!isId(securityId)) {
    return undefined;
  }

  const [found] = await transaction
    .select({ id: security.id, currency: security.currency })
    .from(security)
    .where(eq(security.id, securityId));

  return found;
}

/** Why a price entered by hand is refused. */
type EnterRefusal = SecurityNotFound | HandPriceRefused | InvalidQuantity;

/** The prices entered by hand of the user `owner` of each call. */
export class HandPrices extends Context.Service<
  HandPrices,
  {
    /** Enters a price on a day, replacing the one of that day. */
    readonly enter: (
      owner: string,
      securityId: string,
      input: HandPriceInput,
    ) => Effect.Effect<HandPrice, EnterRefusal | QueryFailed>;
    /** Deletes the price of a day; the price as it was. */
    readonly remove: (
      owner: string,
      securityId: string,
      day: string,
    ) => Effect.Effect<HandPrice, SecurityNotFound | HandPriceNotFound | QueryFailed>;
  }
>()("@gousset/core/HandPrices") {}

/** `HandPrices` on the database (`UserData`). */
export const handPricesLayer = Layer.effect(
  HandPrices,
  Effect.gen(function* () {
    const userData = yield* UserData;

    return {
      enter: (owner, securityId, input) =>
        Effect.gen(function* () {
          const checked = checkHandPrice(input, yield* today);

          if (Result.isFailure(checked)) {
            return yield* checked.failure;
          }

          const { day, price } = checked.success;

          const entered = yield* userData.transaction(owner, async (transaction) => {
            const found = await securityIn(transaction, securityId);

            if (found === undefined) {
              return undefined;
            }

            await transaction
              .insert(securityManualPrice)
              .values({ userId: owner, securityId: found.id, day, price })
              .onConflictDoUpdate({
                target: [
                  securityManualPrice.userId,
                  securityManualPrice.securityId,
                  securityManualPrice.day,
                ],
                set: { price },
              });

            return { securityId: found.id, day, price: { value: price, currency: found.currency } };
          });

          return entered ?? (yield* new SecurityNotFound({ securityId }));
        }),

      remove: (owner, securityId, day) =>
        Effect.gen(function* () {
          const removed = yield* userData.transaction(owner, async (transaction) => {
            const found = await securityIn(transaction, securityId);

            if (found === undefined) {
              return { noSecurity: securityId };
            }

            const [gone] = isDay(day)
              ? await transaction
                  .delete(securityManualPrice)
                  .where(
                    and(
                      eq(securityManualPrice.securityId, found.id),
                      eq(securityManualPrice.day, day),
                    ),
                  )
                  .returning({ price: securityManualPrice.price })
              : [];

            return gone === undefined
              ? { noPrice: day }
              : {
                  securityId: found.id,
                  day,
                  price: {
                    value: formatDecimal(Result.getOrThrow(parseDecimal(gone.price))),
                    currency: found.currency,
                  },
                };
          });

          if ("noSecurity" in removed) {
            return yield* new SecurityNotFound({ securityId });
          }

          if ("noPrice" in removed) {
            return yield* new HandPriceNotFound({ securityId, day });
          }

          return removed;
        }),
    };
  }),
);

/**
 * Enters a price by hand for one of the user's securities (`HandPrices.enter`), whether prices are
 * fetched or not. Fails with `SecurityNotFound`, `HandPriceRefused` (no day, or a day after today),
 * `InvalidQuantity` (no exact decimal above zero).
 */
export const enterHandPrice = (owner: string, securityId: string, input: HandPriceInput) =>
  Effect.gen(function* () {
    const prices = yield* HandPrices;

    return yield* prices.enter(owner, securityId, input);
  });

/** Deletes a price entered by hand (`HandPrices.remove`). Fails with `SecurityNotFound`, `HandPriceNotFound`. */
export const deleteHandPrice = (owner: string, securityId: string, day: string) =>
  Effect.gen(function* () {
    const prices = yield* HandPrices;

    return yield* prices.remove(owner, securityId, day);
  });
