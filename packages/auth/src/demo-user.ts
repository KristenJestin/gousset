import { randomBytes, randomUUID } from "node:crypto";

import { recogniseMerchants } from "@gousset/core/merchants";
import { copyDefaultCategories } from "@gousset/core/default-categories";
import type { Database } from "@gousset/db";
import { recentMonths, seedMadeUpData } from "@gousset/db/seed";
import { authAccount, authUser } from "@gousset/db/schema/auth";
import { account } from "@gousset/db/schema/ledger";
import { UserData, userDataLayer } from "@gousset/db/user-data";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { Effect, Schema } from "effect";

/** The demonstration user's address: `example.com` is reserved, no one ever owns it. */
export const DEMO_EMAIL = "demo@example.com";

/** How many months of the invented data the demonstration user gets, up to today. */
const DEMO_MONTHS = 6;

/** better-auth's own defaults (8 to 128): 24 characters of base64url, 144 random bits. */
const GENERATED_PASSWORD_BYTES = 18;

/** The database or the password hashing failed; what was half made is taken back. */
export class DemoUserFailed extends Schema.TaggedError<DemoUserFailed>()("DemoUserFailed", {}) {}

/** What the command found and did, for it to say. `password` is set only when it was drawn here. */
export type DemoUserOutcome =
  | { readonly status: "created"; readonly password: string | undefined }
  | { readonly status: "filled" }
  | { readonly status: "untouched" };

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: () => new DemoUserFailed() });

const attemptEffect = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.mapError(() => new DemoUserFailed()));

/** The invented accounts and months of lines, and their merchants, as `owner`'s own rows. */
const fillWithInventedData = (owner: string, today: string) =>
  Effect.gen(function* () {
    // Every user starts with the default categories, in English here: no request, no language.
    yield* copyDefaultCategories(owner, "en");
    // Classified as the person's review left it: their month has its categories, and the lines
    // the rules were not sure of wait in the review.
    yield* seedMadeUpData(owner, recentMonths(today, DEMO_MONTHS), today, { classified: true });
    // What the app does once at boot, so that the merchants are there without a restart.
    yield* recogniseMerchants(owner);
  });

/**
 * Makes the demonstration user, `demo@example.com`, and fills it with the invented data of
 * `packages/fixture`, the same that `pnpm db:seed` gives in development. Run on the server by
 * whoever runs the installation (docs/install.md, "Trying Gousset with invented data").
 *
 * The user is an ordinary one, made as the app makes them: the same tables, better-auth's own
 * password hashing, its data written under its own row-level security (`UserData`). It signs in
 * at once, with no temporary password: `password` is the one asked for, or one drawn here and
 * given back once, for the command to show; it is kept nowhere but as its hash.
 *
 * Safe to run again: a demonstration user who has accounts is left untouched; one with none (a
 * run cut short, or their data deleted) is filled, their password unchanged. A run that fails
 * after making the user takes them back, so that the next one starts again.
 */
export function createDemoUser(
  database: Database,
  today: string,
  password?: string,
): Effect.Effect<DemoUserOutcome, DemoUserFailed> {
  return Effect.gen(function* () {
    const userData = yield* UserData;

    const [existing] = yield* attempt(() =>
      database.select({ id: authUser.id }).from(authUser).where(eq(authUser.email, DEMO_EMAIL)),
    );

    if (existing !== undefined) {
      const accounts = yield* attemptEffect(
        userData.transaction(existing.id, (transaction) =>
          transaction.select({ id: account.id }).from(account).limit(1),
        ),
      );

      if (accounts.length > 0) {
        return { status: "untouched" } satisfies DemoUserOutcome;
      }

      yield* attemptEffect(fillWithInventedData(existing.id, today));

      return { status: "filled" } satisfies DemoUserOutcome;
    }

    const chosen = password ?? randomBytes(GENERATED_PASSWORD_BYTES).toString("base64url");
    const hash = yield* attempt(() => hashPassword(chosen));
    const id = randomUUID();

    yield* attempt(() =>
      database.transaction(async (transaction) => {
        await transaction.insert(authUser).values({
          id,
          name: "Demo",
          email: DEMO_EMAIL,
          role: "user",
          // The categories are made in English just below: nothing to rename later.
          defaultCategoriesSettled: true,
        });

        await transaction.insert(authAccount).values({
          id: randomUUID(),
          accountId: id,
          providerId: "credential",
          userId: id,
          password: hash,
          updatedAt: new Date(),
        });
      }),
    );

    // The user's rows go with the user (`on delete cascade`), as when the administrator deletes one.
    yield* attemptEffect(fillWithInventedData(id, today)).pipe(
      Effect.tapError(() =>
        Effect.ignore(attempt(() => database.delete(authUser).where(eq(authUser.id, id)))),
      ),
    );

    return {
      status: "created",
      password: password === undefined ? chosen : undefined,
    } satisfies DemoUserOutcome;
  }).pipe(Effect.provide(userDataLayer(database)));
}
