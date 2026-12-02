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

// Issue #397's invented account: a PEA at Northbank kept by its balance, under the law's cap of
// 150,000.00 EUR, to which a current account sends three transfers, each paired with it by hand:
// 300.00 EUR on 3 October 2025, 150.00 EUR on 5 February 2026, 75.00 EUR on 7 May 2026; 560.00 EUR
// noted on 30 June 2026. Net contributions 525.00 EUR (2025: 300.00 EUR; 2026: 225.00 EUR), and
// 149,475.00 EUR left under its cap. Every name and amount is invented.

/** The PEA's name, as the pages and the MCP door write it. */
export const PAIRED_PEA = "Paired PEA";

/** The day its first transfer is booked. */
export const FIRST_TRANSFER_ON = "2025-10-03";

/** The day the setup runs as today: after every day of it. */
const SETUP_DAY = "2026-07-01";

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

const TRANSFERS = [
  { day: FIRST_TRANSFER_ON, minor: 30_000 },
  { day: "2026-02-05", minor: 15_000 },
  { day: "2026-05-07", minor: 7500 },
] as const;

/**
 * Makes the invented PEA, opened on `openedOn`, and its current account for `owner`: the PEA's id.
 */
export async function pairedPea(data: Data, owner: string, openedOn: string): Promise<string> {
  const run = runOn(data);

  const pea = await run(
    createAccount(owner, {
      name: PAIRED_PEA,
      choice: "pea",
      institution: "Northbank",
      currency: "EUR",
      mode: "balance",
      openingBalanceMinor: 0,
      openedOn,
    }),
  );

  const current = await run(
    createAccount(owner, {
      name: "Daily account",
      choice: "current",
      institution: "Northbank",
      currency: "EUR",
      mode: "lines",
      openingBalanceMinor: 200_000,
      openedOn: "2025-01-01",
    }),
  );

  for (const transfer of TRANSFERS) {
    const [line] = await data.asUser(owner, (transaction) =>
      transaction
        .insert(statementLine)
        .values({
          userId: owner,
          accountId: current.id,
          source: "manual",
          bookedOn: transfer.day,
          amountMinor: -transfer.minor,
          label: "INSTANT TRANSFER TO NORTHBANK PEA",
        })
        .returning({ id: statementLine.id }),
    );

    if (line === undefined) {
      throw new Error(`The transfer of ${transfer.day} was not made.`);
    }

    await run(pairLineWithAccount(owner, line.id, pea.id));
  }

  await run(noteBalance(owner, pea.id, "2026-06-30", 56_000));

  return pea.id;
}
