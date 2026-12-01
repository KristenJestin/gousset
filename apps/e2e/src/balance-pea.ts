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

// Issue #370's invented account: a PEA at NorthBroker kept by its balance, opened on 1 January 2024
// with 0.00 EUR, to which a current account sends 100.00 EUR on the first of each month for two
// years, each line paired with it as a transfer by hand; 2,640.00 EUR noted on 1 January 2026. Net
// contributions 2,400.00 EUR, a gain of 240.00 EUR (10 %), and 9.42 % a year from the dated
// transfers and that balance (an XIRR computed apart). Every name and amount is invented.

/** The PEA's name, as the page and the MCP door write it. */
export const BALANCE_PEA = "NorthBroker PEA";

/** The day its balance is noted, the last of its figures. */
export const BALANCE_PEA_NOTED_ON = "2026-01-01";

/** The day the setup runs as today: after every day of it. */
const SETUP_DAY = "2026-11-15";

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
        Effect.provideService(Today, { day: Effect.succeed(SETUP_DAY) }),
      ),
    );

/** The first day of each month from January 2024 to December 2025. */
const MONTHLY = Array.from({ length: 24 }, (_, index) => {
  const year = 2024 + Math.floor(index / 12);
  const month = String((index % 12) + 1).padStart(2, "0");

  return `${year}-${month}-01`;
});

/** Makes the invented PEA and its current account for `owner`: the PEA's id. */
export async function balancePea(data: Data, owner: string): Promise<string> {
  const run = runOn(data);

  const pea = await run(
    createAccount(owner, {
      name: BALANCE_PEA,
      choice: "pea",
      institution: "NorthBroker",
      currency: "EUR",
      mode: "balance",
      openingBalanceMinor: 0,
      openedOn: "2024-01-01",
    }),
  );

  const current = await run(
    createAccount(owner, {
      name: "Everyday account",
      choice: "current",
      institution: "Northbank",
      currency: "EUR",
      mode: "lines",
      openingBalanceMinor: 500_000,
      openedOn: "2024-01-01",
    }),
  );

  for (const day of MONTHLY) {
    const [line] = await data.asUser(owner, (transaction) =>
      transaction
        .insert(statementLine)
        .values({
          userId: owner,
          accountId: current.id,
          source: "manual",
          bookedOn: day,
          amountMinor: -10_000,
          label: "INSTANT TRANSFER TO NORTHBROKER",
        })
        .returning({ id: statementLine.id }),
    );

    if (line === undefined) {
      throw new Error(`The transfer of ${day} was not made.`);
    }

    await run(pairLineWithAccount(owner, line.id, pea.id));
  }

  await run(noteBalance(owner, pea.id, BALANCE_PEA_NOTED_ON, 264_000));

  return pea.id;
}
