import {
  DatabaseAccountStore,
  DatabaseLineStore,
  Today,
  createAccount,
  pairLines,
  transfersLayer,
} from "@gousset/core";
import type { AccountStore, LineStore, Transfers } from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";
import { statementLine } from "@gousset/db/schema/ledger";
import { Effect, Layer } from "effect";

import type { openUserData } from "./user-data";

// Issue #404's invented account: a PEA at Northbank kept by its lines, under the law's cap of
// 150,000.00 EUR, opened on 2 March 2026 with nothing on it. Two lines in: 500.00 EUR on 2 March
// 2026, paired as a transfer from the current account, and 200.00 EUR on 6 April 2026, read from
// the PEA's own statement and paired to nothing. Both are paid in: net contributions 700.00 EUR
// (2026: 700.00 EUR), and 149,300.00 EUR left under its cap. Every name and amount is invented.

/** The PEA's name, as the pages and the MCP door write it. */
export const LINES_PEA = "Lines PEA";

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

/** Adds a line entered by hand to `accountId`: its id. */
async function lineOn(
  data: Data,
  owner: string,
  accountId: string,
  line: { readonly bookedOn: string; readonly amountMinor: number; readonly label: string },
): Promise<string> {
  const [added] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(statementLine)
      .values({ userId: owner, accountId, source: "manual", ...line })
      .returning({ id: statementLine.id }),
  );

  if (added === undefined) {
    throw new Error(`The line ${line.label} was not made.`);
  }

  return added.id;
}

/** Makes the invented PEA and its current account for `owner`: the PEA's id. */
export async function linesPea(data: Data, owner: string): Promise<string> {
  const run = runOn(data);

  const pea = await run(
    createAccount(owner, {
      name: LINES_PEA,
      choice: "pea",
      institution: "Northbank",
      currency: "EUR",
      mode: "lines",
      openingBalanceMinor: 0,
      openedOn: "2026-03-02",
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
      openedOn: "2025-01-01",
    }),
  );

  const sent = await lineOn(data, owner, current.id, {
    bookedOn: "2026-03-02",
    amountMinor: -50_000,
    label: "INSTANT TRANSFER TO NORTHBANK PEA",
  });

  const received = await lineOn(data, owner, pea.id, {
    bookedOn: "2026-03-02",
    amountMinor: 50_000,
    label: "TRANSFER FROM EVERYDAY ACCOUNT",
  });

  await run(pairLines(owner, sent, received));

  await lineOn(data, owner, pea.id, {
    bookedOn: "2026-04-06",
    amountMinor: 20_000,
    label: "VERSEMENT",
  });

  return pea.id;
}
