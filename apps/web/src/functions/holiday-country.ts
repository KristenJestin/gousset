import { holidayCountries, setHolidayCountry } from "@gousset/core";
import { createServerFn } from "@tanstack/react-start";
import { Effect, Schema } from "effect";

import { runCore } from "@/services";

import { signedIn } from "./mcp";

/**
 * An ISO 3166-1 alpha-2 code, as `auth_user.holiday_country` holds one; packages/core keeps only a
 * country whose holidays it knows.
 */
export const HolidayCountry = Schema.String.check(
  Schema.isPattern(/^[A-Z]{2}$/, { message: "A country is an ISO 3166-1 alpha-2 code, as FR." }),
);

/** The countries the settings offer, by code: the browser names them in its language. */
export const getHolidayCountries = createServerFn({ method: "GET" })
  .middleware([signedIn])
  .handler(async () => [...(await Effect.runPromise(holidayCountries))]);

/**
 * Keeps the signed-in user's holidays' country (#278): the one whose public holidays move their
 * planned payments' days. The next page they open reads it back (`getViewer`).
 */
export const setUserHolidayCountry = createServerFn({ method: "POST" })
  .middleware([signedIn])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ country: HolidayCountry })))
  .handler(async ({ context, data }) => {
    await runCore(setHolidayCountry(context.userId, data.country));
  });
