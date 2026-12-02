import {
  DatabaseAccountStore,
  DatabaseLineStore,
  Today,
  createAccount,
  noteBalance,
  pairLineWithAccount,
  transfersLayer,
} from "@gousset/core";
import type { AccountStore, LineStore, Transfers } from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";
import { statementLine } from "@gousset/db/schema/ledger";
import { Effect, Layer } from "effect";

import type { openUserData } from "./user-data";

// Issue #399's invented account: a PEA at Northbank kept by its balance, opened on 1 September 2026
// with 0.00 EUR, to which a current account sends 500.00 EUR that day and 250.00 EUR on 15 October,
// each line paired with it as a transfer; three balances noted, 512.00 EUR on 30 September,
// 774.00 EUR on 31 October and 812.30 EUR on 20 November. Net contributions 750.00 EUR, a gain of
// 62.30 EUR. Every name and amount is invented.

/** The PEA's name, as the page and the MCP door write it. */
export const GLANCE_PEA = "Northbank PEA";

/** The day the setup runs as today: after every day of it. */
export const GLANCE_DAY = "2026-11-25";

/** The transfers in, by day, in minor units. */
const TRANSFERS = [
  ["2026-09-01", 50_000],
  ["2026-10-15", 25_000],
] as const;

/** The balances noted, by day, in minor units. */
export const GLANCE_BALANCES = [
  ["2026-09-30", 51_200],
  ["2026-10-31", 77_400],
  ["2026-11-20", 81_230],
] as const;

type Data = ReturnType<typeof openUserData>;

/** Runs the accounts' and the transfers' logic on the worker's database. */
const runOn =
  (data: Data) =>
  <A, E>(effect: Effect.Effect<A, E, AccountStore | Transfers | LineStore | UserData>) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provide(
          Layer.mergeAll(DatabaseAccountStore, transfersLayer, DatabaseLineStore).pipe(
            Layer.provideMerge(data.layer),
          ),
        ),
        Effect.provideService(Today, { day: Effect.succeed(GLANCE_DAY) }),
      ),
    );

/** Makes the invented PEA and its current account for `owner`: the PEA's id. */
export async function glancePea(data: Data, owner: string): Promise<string> {
  const run = runOn(data);

  const pea = await run(
    createAccount(owner, {
      name: GLANCE_PEA,
      choice: "pea",
      institution: "Northbank",
      currency: "EUR",
      mode: "balance",
      openingBalanceMinor: 0,
      openedOn: "2026-09-01",
    }),
  );

  const current = await run(
    createAccount(owner, {
      name: "Everyday account",
      choice: "current",
      institution: "Northbank",
      currency: "EUR",
      mode: "lines",
      openingBalanceMinor: 200_000,
      openedOn: "2026-09-01",
    }),
  );

  for (const [day, minor] of TRANSFERS) {
    const [line] = await data.asUser(owner, (transaction) =>
      transaction
        .insert(statementLine)
        .values({
          userId: owner,
          accountId: current.id,
          source: "manual",
          bookedOn: day,
          amountMinor: -minor,
          label: "INSTANT TRANSFER TO NORTHBANK PEA",
        })
        .returning({ id: statementLine.id }),
    );

    if (line === undefined) {
      throw new Error(`The transfer of ${day} was not made.`);
    }

    await run(pairLineWithAccount(owner, line.id, pea.id));
  }

  for (const [day, minor] of GLANCE_BALANCES) {
    await run(noteBalance(owner, pea.id, day, minor));
  }

  return pea.id;
}
