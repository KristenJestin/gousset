import { isHeldForPasswordChange } from "@gousset/auth";
import { settleDefaultNames } from "@gousset/core/default-categories";
import { getLocale } from "@gousset/i18n/runtime";
import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeaders } from "@tanstack/react-start/server";
import { Effect, Schema } from "effect";

import { monthOfDay } from "@/lib/month";
import { E2E_DAY_COOKIE, localDay, today } from "@/lib/today";
import { auth, runCore } from "@/services";

import { ColorSchemeChoice } from "./color-scheme";
import { UserCurrency } from "./currency";
import { HolidayCountry } from "./holiday-country";

/**
 * Who is looking, whether the installation has its administrator yet, and, signed in, the current
 * month on the server's clock: the one a month's screen shows when its address names none.
 */
export const getViewer = createServerFn({ method: "GET" }).handler(() =>
  Effect.runPromise(
    Effect.gen(function* () {
      const session = yield* Effect.promise(() =>
        auth.api.getSession({ headers: getRequestHeaders() }),
      );

      if (session) {
        const { user } = session;
        const day = yield* today(getCookie(E2E_DAY_COOKIE));

        // A user made before #195, or by the administrator: the defaults they never touched take
        // the language of this page, once (packages/core, `settleDefaultNames`). A failure leaves
        // them as they are, for the next page to try again; the page itself opens. A session held
        // for a password change writes nothing: the settling waits for the user's own password.
        if (user.defaultCategoriesSettled !== true && !isHeldForPasswordChange(session)) {
          yield* Effect.promise(() =>
            runCore(settleDefaultNames(user.id, getLocale())).catch(() => undefined),
          );
        }

        return {
          hasUsers: true,
          currentMonth: monthOfDay(day),
          user: {
            name: user.name,
            email: user.email,
            // One of the three, whatever the column holds: it goes into the page's inline script.
            colorScheme: Schema.is(ColorSchemeChoice)(user.colorScheme)
              ? user.colorScheme
              : "system",
            isAdmin: user.role === "admin",
            mustChangePassword: user.mustChangePassword === true,
            // The day the password was reset, on the server's calendar: the same text on the
            // server and in the browser, whatever their time zones.
            passwordResetOn: user.passwordResetAt ? localDay(user.passwordResetAt) : null,
            // By the administrator, or from the server when the administrator's was recovered.
            passwordResetFromServer: user.passwordResetBy === "server",
            singleKeyShortcuts: user.singleKeyShortcuts !== false,
            // The currency fixed benchmarks are written in: euros if the column holds no code.
            currency: Schema.is(UserCurrency)(user.currency) ? user.currency : "EUR",
            // The country whose holidays move planned payments' days: France if the column holds
            // no code Gousset knows.
            holidayCountry: Schema.is(HolidayCountry)(user.holidayCountry)
              ? user.holidayCountry
              : "FR",
          },
        };
      }

      const context = yield* Effect.promise(() => auth.$context);
      const users = yield* Effect.promise(() => context.adapter.count({ model: "user" }));

      return { hasUsers: users > 0, user: null };
    }),
  ),
);

export type Viewer = Awaited<ReturnType<typeof getViewer>>;
