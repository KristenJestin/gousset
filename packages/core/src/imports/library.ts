import { LIBRARY } from "@gousset/import";
import type { LibraryProfile } from "@gousset/import";
import { Context, Layer } from "effect";

// The library of import profiles (#258, `@gousset/import`'s `LIBRARY`) as a service, so that a test
// can give another: one whose profile has a version the app does not ship yet, to see a copy
// brought up to date. The app gives the library it ships (`profileLibraryLayer`).

/** The library's profiles, in its order. */
export class ProfileLibrary extends Context.Service<
  ProfileLibrary,
  { readonly profiles: ReadonlyArray<LibraryProfile> }
>()("@gousset/core/ProfileLibrary") {}

/** The library Gousset ships. */
export const profileLibraryLayer = Layer.succeed(ProfileLibrary, { profiles: LIBRARY });

/** The library Gousset ships, for a test to change a profile of it. */
export { LIBRARY } from "@gousset/import";

export type { LibraryProfile } from "@gousset/import";

/** A library of these profiles: a test's. */
export const profileLibraryOf = (profiles: ReadonlyArray<LibraryProfile>) =>
  Layer.succeed(ProfileLibrary, { profiles });
