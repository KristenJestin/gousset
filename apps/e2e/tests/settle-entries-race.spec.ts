import { entriesForLines, settleEntries } from "@gousset/core/entries";
import { account, entry, entryPart, statementLine } from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, asc, eq, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { Schema } from "effect";

import { addUser, personOfItsOwn } from "../src/auth";
import { expect, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #368, "How to verify": `settleEntries` reads which entries are refunded beyond their
// payments, then deletes their refunds. Two transactions of one user, each on a connection of its
// own to the worker's real database: the second adds a payment to such an entry after the first's
// read and before its delete, and the delete must see it. Each test has an account of its own, in
// a user of this file's own. Every amount and label is invented.

let first: ReturnType<typeof openUserData>;
let second: ReturnType<typeof openUserData>;
let owner = "";

test.beforeAll(async ({ app, user }) => {
  const person = await addUser(app.baseURL, user, personOfItsOwn("quinn"));

  first = openUserData(app.database);
  second = openUserData(app.database);
  owner = await first.ownerOf(person.email);
});

test.afterAll(async () => {
  await first.close();
  await second.close();
});

/** The entry a line pays. */
async function entryPaidBy(transaction: UserTransaction, lineId: string): Promise<string> {
  const [found] = await transaction
    .select({ entryId: entryPart.entryId })
    .from(entryPart)
    .where(and(eq(entryPart.lineId, lineId), eq(entryPart.role, "payment")));

  if (found === undefined) {
    throw new Error("The line pays no entry.");
  }

  return found.entryId;
}

/**
 * An expense of 10.00 refunded 15.00, as a payment taken out of it leaves it until `settleEntries`
 * runs, and a line of 20.00, an expense of its own, that a second transaction makes a payment of
 * the first expense. The expense, and each line.
 */
function refundedBeyondItsCost(name: string) {
  return first.asUser(owner, async (transaction) => {
    const [created] = await transaction
      .insert(account)
      .values({ userId: owner, name, kind: "current", currency: "EUR" })
      .returning({ id: account.id });

    if (created === undefined) {
      throw new Error("The account was not created.");
    }

    const [paid, refund, later] = await transaction
      .insert(statementLine)
      .values(
        [
          { amountMinor: -1000, label: "CB EXAMPLE HARDWARE" },
          { amountMinor: 1500, label: "EXAMPLE HARDWARE REFUND" },
          { amountMinor: -2000, label: "CB EXAMPLE HARDWARE" },
        ].map((line) => ({
          ...line,
          userId: owner,
          accountId: created.id,
          source: "manual" as const,
          bookedOn: "2026-10-12",
        })),
      )
      .returning({ id: statementLine.id });

    if (paid === undefined || refund === undefined || later === undefined) {
      throw new Error("The lines were not created.");
    }

    await entriesForLines(transaction, owner, [paid.id, refund.id, later.id]);

    const expense = await entryPaidBy(transaction, paid.id);

    // The refund's line leaves its own income to refund the expense, beyond what it cost.
    await transaction.delete(entry).where(eq(entry.id, await entryPaidBy(transaction, refund.id)));
    await transaction.insert(entryPart).values({
      userId: owner,
      entryId: expense,
      lineId: refund.id,
      role: "refund",
      amountMinor: 1500,
    });

    return { expense, paid: paid.id, refund: refund.id, later: later.id };
  });
}

/** The parts of an entry, or those of a line, smallest first. */
const partsWhere = (where: SQL) =>
  first.asUser(owner, (transaction) =>
    transaction
      .select({
        entryId: entryPart.entryId,
        lineId: entryPart.lineId,
        role: entryPart.role,
        amountMinor: entryPart.amountMinor,
      })
      .from(entryPart)
      .where(where)
      .orderBy(asc(entryPart.amountMinor)),
  );

const Backend = Schema.Struct({ rows: Schema.Array(Schema.Struct({ pid: Schema.Number })) });
const decodeBackend = Schema.decodeUnknownSync(Backend);

/** The server process of a transaction's connection. */
async function backendOf(transaction: UserTransaction): Promise<number> {
  const [row] = decodeBackend(await transaction.execute(sql`select pg_backend_pid() as pid`)).rows;

  if (row === undefined) {
    throw new Error("No server process.");
  }

  return row.pid;
}

const Waiting = Schema.Struct({ rows: Schema.Array(Schema.Struct({ waiting: Schema.Boolean })) });
const decodeWaiting = Schema.decodeUnknownSync(Waiting);

/** Whether that server process waits for a lock. */
async function waitsForLock(transaction: UserTransaction, pid: number): Promise<boolean> {
  const result = await transaction.execute(
    sql`select exists (select from pg_locks where pid = ${pid} and not granted) as waiting`,
  );

  return decodeWaiting(result).rows[0]?.waiting === true;
}

test("alone, an entry refunded beyond its payments loses its refunds, incomes again", async () => {
  const { expense, paid, refund } = await refundedBeyondItsCost("Settled alone");

  await first.asUser(owner, (transaction) => settleEntries(transaction, owner, []));

  expect(await partsWhere(eq(entryPart.entryId, expense))).toEqual([
    { entryId: expense, lineId: paid, role: "payment", amountMinor: 1000 },
  ]);

  const [income] = await partsWhere(eq(entryPart.lineId, refund));

  expect(income?.role).toBe("payment");
  expect(income?.entryId).not.toBe(expense);
});

test("a payment another transaction adds between the read and the delete keeps the refunds", async () => {
  const { expense, paid, refund, later } = await refundedBeyondItsCost("Settled meanwhile");
  let settling = Promise.resolve(0);
  let pid = 0;

  await second.asUser(owner, async (transaction) => {
    // Held until this transaction ends, the lock lets the first read the parts, and holds its delete
    // before that statement takes its snapshot.
    await transaction.execute(sql`lock table ${entryPart} in share mode`);
    await transaction.delete(entry).where(eq(entry.id, await entryPaidBy(transaction, later)));
    await transaction.insert(entryPart).values({
      userId: owner,
      entryId: expense,
      lineId: later,
      role: "payment",
      amountMinor: 2000,
    });

    settling = first.asUser(owner, async (settles) => {
      pid = await backendOf(settles);

      return settleEntries(settles, owner, []);
    });

    // The first has read the entry refunded beyond its payments, and waits to delete its refunds.
    await expect.poll(() => waitsForLock(transaction, pid), { timeout: 10_000 }).toBe(true);
  });

  await settling;

  // 30.00 paid, 15.00 refunded: nothing to take off.
  expect(await partsWhere(eq(entryPart.entryId, expense))).toEqual([
    { entryId: expense, lineId: paid, role: "payment", amountMinor: 1000 },
    { entryId: expense, lineId: refund, role: "refund", amountMinor: 1500 },
    { entryId: expense, lineId: later, role: "payment", amountMinor: 2000 },
  ]);
  expect(await partsWhere(eq(entryPart.lineId, refund))).toHaveLength(1);
});
