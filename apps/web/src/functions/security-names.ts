import { Imports } from "@gousset/core";
import { createServerFn } from "@tanstack/react-start";
import { Effect, Schema } from "effect";

import { runCore } from "@/services";

import { signedIn } from "./month";

// The ISINs the user gave for securities a broker's file names without one (#472), read, changed and
// forgotten from the investments settings through `@gousset/core`, as the MCP door's `imports` does.

/** The ISINs given, by the name as compared, in the names' order. */
export const getSecurityNames = createServerFn({ method: "GET" })
  .middleware([signedIn])
  .handler(({ context }) =>
    runCore(Imports.use((imports) => imports.securityNames(context.owner))),
  );

/**
 * Gives a name another ISIN, answering what is saved under the one it had that a file repeating it
 * would add again, if anything. Refused: an ISIN that is none, a name forgotten meanwhile.
 */
export const changeSecurityName = createServerFn({ method: "POST" })
  .middleware([signedIn])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ name: Schema.String, isin: Schema.String })))
  .handler(({ data, context }) =>
    runCore(
      Imports.use((imports) => imports.changeSecurityNames(context.owner, [data])).pipe(
        Effect.map(({ repeatable }) => ({
          ok: true as const,
          repeatable: repeatable[0] ?? null,
        })),
        Effect.catchTags({
          InvalidIsin: () => Effect.succeed({ ok: false as const, code: "INVALID_ISIN" as const }),
          SecurityNameNotAnswered: () =>
            Effect.succeed({ ok: false as const, code: "GONE" as const }),
        }),
      ),
    ),
  );

/** Forgets a name's ISIN: the next file naming it asks again. */
export const forgetSecurityName = createServerFn({ method: "POST" })
  .middleware([signedIn])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ name: Schema.String })))
  .handler(({ data, context }) =>
    runCore(
      Imports.use((imports) => imports.forgetSecurityName(context.owner, data.name)).pipe(
        Effect.as({ ok: true as const }),
        Effect.catchTags({
          // Forgotten already: what was asked is done.
          SecurityNameNotAnswered: () => Effect.succeed({ ok: true as const }),
        }),
      ),
    ),
  );
