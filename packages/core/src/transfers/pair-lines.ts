import {
  account,
  entry,
  entryPart,
  loanInstalment,
  statementLine,
  subjectPayback,
} from "@gousset/db/schema/ledger";
import { transfer } from "@gousset/db/schema/transfers";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, eq, gte, inArray, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import type { SQL, SQLWrapper } from "drizzle-orm";

import { dropEntriesOfTransferSides } from "../entries";
import { institutionNameOf } from "../institutions/columns";
import { notEmployerPaid, notOperationCash } from "../investments/cash";
import { pairsMadeByItself } from "./by-itself";
import type { WeighedLine } from "./by-itself";
import {
  CARD_DAYS,
  LONGEST_TRANSFER_DAYS,
  REPLACE_DAYS,
  candidateFinder,
  cardDebits,
  clearPairs,
  decidedLines,
  keptPairs,
  keptReplacements,
  replacedCounterparts,
  shiftDay,
} from "./pairing";
import type { CardLedger, Pair } from "./pairing";

// The pairing as it writes (#26): after an import, in the transaction that ends it, and on demand.
// Every value goes in as a parameter; every row is the user's, through `UserData`.

/**
 * How many days around a line its candidates are looked for: far enough to see a candidate's own
 * other candidates (twice the longest window, #131), and value dates, which may be further apart.
 */
export const POOL_DAYS = 2 * LONGEST_TRANSFER_DAYS + 14;

/** A line that is no side of any transfer yet. */
export const notPaired = sql`not exists (select 1 from ${transfer} where ${transfer.outLineId} = ${statementLine.id} or ${transfer.inLineId} = ${statementLine.id})`;

/** A line that pays back no subject (#217): one that does is classified by it. */
export const notPayback = sql`not exists (select 1 from ${subjectPayback} where ${subjectPayback.lineId} = ${statementLine.id})`;

/**
 * A line that may be a side of a transfer: counted, of some amount, not made from a noted balance
 * (it stands for a month's movement, #31), no purchase's, sale's, dividend's nor fee's cash (money
 * moving inside an investment account, v0.6), no deposit the employer paid (#530), no side of one
 * yet, and paying back no subject (#217): no pairing (the import's, on demand, at boot, the
 * candidates offered) ever meets such a line.
 */
const pairable = and(
  eq(statementLine.state, "counted"),
  ne(statementLine.source, "balance"),
  ne(statementLine.amountMinor, 0),
  notOperationCash,
  notEmployerPaid,
  notPaired,
  notPayback,
);

/**
 * A line the user made part of an expense with other lines, as a payment or a refund (#27): it is
 * no transfer's side unless the user says so.
 */
const notLinked = sql`not exists (select 1 from entry_part p inner join entry_part q on q.entry_id = p.entry_id and q.line_id <> p.line_id where p.line_id = ${statementLine.id})`;

/**
 * A line that pays no loan's instalment (#286): its schedule splits it, and no automatic pairing
 * makes it a transfer; the user may, which frees it.
 */
const notInstalment = sql`not exists (select 1 from ${loanInstalment} where ${loanInstalment.lineId} = ${statementLine.id})`;

/**
 * Which lines a pairing looks at: `automatic` (the import's, on demand, the lines to review) leaves
 * out those the user said are no transfer, and those the user linked to an expense; `by hand` (the
 * candidates a line's detail offers) keeps them, so that the user can change their mind.
 */
export type PairingBy = "automatic" | "by hand";

/**
 * A pairable line, with its label for the side the app makes from it, what the automatic pairing
 * weighs (#211, `WeighedLine`), and its review.
 */
export type PoolLine = WeighedLine & {
  readonly reviewState: "to_review" | "done";
};

/** The pairable lines `where` selects, with their account's currency. */
export function pairableLines(
  transaction: UserTransaction,
  where: SQL | undefined,
  by: PairingBy = "automatic",
): Promise<ReadonlyArray<PoolLine>> {
  return transaction
    .select({
      id: statementLine.id,
      accountId: statementLine.accountId,
      accountKind: account.kind,
      currency: account.currency,
      bookedOn: statementLine.bookedOn,
      valueOn: statementLine.valueOn,
      amountMinor: statementLine.amountMinor,
      label: statementLine.label,
      counterpartyName: statementLine.counterpartyName,
      accountName: account.name,
      institution: institutionNameOf(account.institutionId),
      reviewState: statementLine.reviewState,
    })
    .from(statementLine)
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .where(
      and(
        pairable,
        by === "automatic"
          ? and(eq(statementLine.transferRefused, false), notLinked, notInstalment)
          : undefined,
        where,
      ),
    );
}

const bookedBetween = (from: string, to: string) =>
  and(gte(statementLine.bookedOn, from), lte(statementLine.bookedOn, to));

/**
 * Which lines a pairing looks at: one import's, or every line of the user's; `kept`, every line too,
 * for the pairing at boot of the lines kept before v0.3 (#192), which also leaves alone a line whose
 * entry the user, or a rule of the user's, classified, or which the user split; `lines`, lines of
 * one account saved by hand (an investment's deposit or withdrawal, v0.6), paired as an import's
 * would be.
 */
export type PairingScope =
  | { readonly kind: "kept" }
  | {
      readonly kind: "import";
      readonly importId: string;
      readonly accountId: string;
      readonly from: string;
      readonly to: string;
    }
  | {
      readonly kind: "lines";
      readonly lineIds: ReadonlyArray<string>;
      readonly accountId: string;
      readonly from: string;
      readonly to: string;
    }
  | { readonly kind: "all" };

/** The lines a pairing pairs among the pool: the import's, the lines named, or every line. */
function freshLines(scope: PairingScope): SQL | undefined {
  switch (scope.kind) {
    case "import": {
      return eq(statementLine.importId, scope.importId);
    }

    case "lines": {
      return inArray(statementLine.id, [...scope.lineIds]);
    }

    case "kept":
    case "all": {
      return undefined;
    }
  }
}

/** What a pairing wrote. */
export type PairingWritten = {
  /** Transfers made between two lines that were there. */
  readonly paired: number;
  /** Transfers made with a side the app made: a deferred card's monthly debit. */
  readonly cardDebits: number;
  /** Sides the app had made that a file now brings, the transfer moved to the file's line. */
  readonly replaced: number;
};

async function insertPairs(
  transaction: UserTransaction,
  owner: string,
  pairs: ReadonlyArray<Pair>,
  pairedBy: "import" | "user",
): Promise<number> {
  if (pairs.length === 0) {
    return 0;
  }

  // Another pairing running at once may have taken a side meanwhile: that pair is skipped.
  const written = await transaction
    .insert(transfer)
    .values(pairs.map((pair) => ({ userId: owner, ...pair, pairedBy })))
    .onConflictDoNothing()
    .returning({ id: transfer.id });

  return written.length;
}

/** The sides the app made on `accountId`'s lines (or every account's) that are paired. */
function madeSides(transaction: UserTransaction, where: SQL | undefined) {
  return transaction
    .select({
      id: statementLine.id,
      accountId: statementLine.accountId,
      accountKind: account.kind,
      currency: account.currency,
      bookedOn: statementLine.bookedOn,
      valueOn: statementLine.valueOn,
      amountMinor: statementLine.amountMinor,
    })
    .from(statementLine)
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .where(and(eq(statementLine.source, "counterpart"), where));
}

/** The lines of the user's that the user decided (`decidedLines`), from every entry's parts. */
async function linesDecided(transaction: UserTransaction): Promise<ReadonlySet<string>> {
  return decidedLines(
    await transaction
      .select({ lineId: entryPart.lineId, classifiedBy: entry.classifiedBy })
      .from(entryPart)
      .innerJoin(entry, eq(entry.id, entryPart.entryId)),
  );
}

/**
 * Moves each transfer from the side the app made to the file's line, then deletes the made one. The
 * user's note on it (#457) goes to the file's line, unless that one has its own.
 */
async function replaceMadeSides(
  transaction: UserTransaction,
  replacements: ReadonlyArray<{ readonly counterpartId: string; readonly lineId: string }>,
): Promise<ReadonlySet<string>> {
  for (const { counterpartId, lineId } of replacements) {
    await transaction
      .update(transfer)
      .set({ inLineId: lineId })
      .where(eq(transfer.inLineId, counterpartId));

    await transaction
      .update(transfer)
      .set({ outLineId: lineId })
      .where(eq(transfer.outLineId, counterpartId));

    const [made] = await transaction
      .delete(statementLine)
      .where(eq(statementLine.id, counterpartId))
      .returning({ note: statementLine.note });

    if (made !== undefined && made.note !== null) {
      await transaction
        .update(statementLine)
        .set({ note: made.note })
        .where(and(eq(statementLine.id, lineId), isNull(statementLine.note)));
    }
  }

  return new Set(replacements.map((replacement) => replacement.lineId));
}

/** The deferred cards settling into `accountIds`, with their lines over `from` to `to`. */
async function cardLedgers(
  transaction: UserTransaction,
  accountIds: ReadonlyArray<string>,
  from: string,
  to: string,
): Promise<ReadonlyArray<CardLedger>> {
  if (accountIds.length === 0) {
    return [];
  }

  const cards = await transaction
    .select({
      id: account.id,
      currency: account.currency,
      settlesInto: account.settlesIntoAccountId,
      opening: account.openingBalanceMinor,
    })
    .from(account)
    .where(and(eq(account.kind, "card"), inArray(account.settlesIntoAccountId, [...accountIds])));

  const ledgers: Array<CardLedger> = [];

  for (const card of cards) {
    if (card.settlesInto === null) {
      continue;
    }

    const counted = and(eq(statementLine.accountId, card.id), eq(statementLine.state, "counted"));

    const [before] = await transaction
      .select({
        total: sql<number>`coalesce(sum(${statementLine.amountMinor}), 0)::bigint`.mapWith(Number),
      })
      .from(statementLine)
      .where(and(counted, lt(statementLine.bookedOn, from)));

    const lines = await transaction
      .select({ bookedOn: statementLine.bookedOn, amountMinor: statementLine.amountMinor })
      .from(statementLine)
      .where(and(counted, bookedBetween(from, to)));

    ledgers.push({
      accountId: card.id,
      currency: card.currency,
      settlesInto: card.settlesInto,
      balanceBefore: card.opening + (before?.total ?? 0),
      lines,
    });
  }

  return ledgers;
}

/**
 * Pairs a deferred card's monthly debits among `targets` (lines with no candidate of their own):
 * for each, the app makes the card's side (`source = counterpart`), and the transfer between them.
 * The lines it paired.
 */
async function pairCardDebitsOnce(
  transaction: UserTransaction,
  owner: string,
  targets: ReadonlyArray<PoolLine>,
): Promise<ReadonlySet<string>> {
  const out = targets.filter((line) => line.amountMinor < 0);
  const paired = new Set<string>();

  if (out.length === 0) {
    return paired;
  }

  const days = out.map((line) => line.bookedOn).toSorted();
  const first = days[0] ?? "";
  const last = days.at(-1) ?? "";

  const cards = await cardLedgers(
    transaction,
    [...new Set(out.map((line) => line.accountId))],
    shiftDay(first, -CARD_DAYS),
    last,
  );

  const debits = cardDebits(out, cards);
  const byId = new Map(out.map((line) => [line.id, line]));

  for (const debit of debits) {
    const line = byId.get(debit.lineId);

    if (line === undefined) {
      continue;
    }

    const [made] = await transaction
      .insert(statementLine)
      .values({
        userId: owner,
        accountId: debit.cardAccountId,
        source: "counterpart",
        bookedOn: line.bookedOn,
        valueOn: line.valueOn,
        amountMinor: -line.amountMinor,
        label: line.label,
      })
      .returning({ id: statementLine.id });

    if (made === undefined) {
      continue;
    }

    const written = await insertPairs(
      transaction,
      owner,
      [{ outLineId: line.id, inLineId: made.id }],
      "import",
    );

    if (written > 0) {
      paired.add(line.id);
    } else {
      // Another pairing took the debit meanwhile: the side made for it stands for nothing.
      await transaction.delete(statementLine).where(eq(statementLine.id, made.id));
    }
  }

  return paired;
}

/** How many rounds of a card's debits one pairing makes at most: two years of months. */
const CARD_ROUNDS = 24;

/**
 * `pairCardDebitsOnce`, again while it pairs: a card's balance owed at the end of a month counts the
 * months before it until their debits are paired, so each month's debit is found in its own round,
 * the oldest first. How many it paired.
 */
async function pairCardDebits(
  transaction: UserTransaction,
  owner: string,
  targets: ReadonlyArray<PoolLine>,
): Promise<number> {
  let left = targets;
  let written = 0;

  for (let round = 0; round < CARD_ROUNDS && left.length > 0; round += 1) {
    const paired = await pairCardDebitsOnce(transaction, owner, left);

    if (paired.size === 0) {
      break;
    }

    written += paired.size;
    left = left.filter((line) => !paired.has(line.id));
  }

  return written;
}

/**
 * Pairs the transfers among the lines of `scope` (docs/data-model.md, v0.3, `transfer`): a side the
 * app had made that a file now brings is replaced by the file's line; two lines that are each the
 * other's only candidate are paired; a line out of an account a deferred card settles into, with
 * no candidate, that pays what the card owed, is paired with a side the app makes on the card. A
 * line with several candidates is left as it is, for the user. A line paired loses its entry (#23):
 * it is the transfer. Safe to run again: a paired line is no candidate any more. The scope `kept`
 * never pairs, nor replaces a made side by, a line the user decided (`keptPairs`).
 */
export async function pairTransfers(
  transaction: UserTransaction,
  owner: string,
  scope: PairingScope,
): Promise<PairingWritten> {
  const imported = scope.kind === "import" || scope.kind === "lines";

  const fresh = await pairableLines(transaction, freshLines(scope));

  const made = await madeSides(
    transaction,
    imported
      ? and(
          eq(statementLine.accountId, scope.accountId),
          bookedBetween(shiftDay(scope.from, -REPLACE_DAYS), shiftDay(scope.to, REPLACE_DAYS)),
        )
      : undefined,
  );

  const decided = scope.kind === "kept" ? await linesDecided(transaction) : new Set<string>();

  // Made sides are paired, so never among the fresh lines.
  const replaced = await replaceMadeSides(
    transaction,
    scope.kind === "kept"
      ? keptReplacements(fresh, made, decided)
      : replacedCounterparts(fresh, made),
  );

  // A card's file may make a debit of its current account payable, booked up to a month after.
  const cardOf =
    scope.kind === "import"
      ? await transaction
          .select({ settlesInto: account.settlesIntoAccountId })
          .from(account)
          .where(and(eq(account.id, scope.accountId), eq(account.kind, "card")))
      : [];

  const settlesInto = cardOf[0]?.settlesInto ?? null;

  const pool = imported
    ? await pairableLines(
        transaction,
        bookedBetween(
          shiftDay(scope.from, -POOL_DAYS),
          shiftDay(scope.to, (settlesInto === null ? 0 : CARD_DAYS) + POOL_DAYS),
        ),
      )
    : fresh;

  const left = fresh.filter((line) => !replaced.has(line.id));
  const available = pool.filter((line) => !replaced.has(line.id));

  // A clear pair the automatic pairing does not make by itself (#211) waits for the user: its
  // lines stay candidates, so that neither is paired with another line by a guess.
  const pairs = pairsMadeByItself(
    scope.kind === "kept" ? keptPairs(left, available, decided) : clearPairs(left, available),
    available,
  );

  const paired = await insertPairs(transaction, owner, pairs, "import");
  const taken = new Set(pairs.flatMap((pair) => [pair.outLineId, pair.inLineId]));

  const debits =
    scope.kind === "import" && settlesInto !== null
      ? available.filter(
          (line) =>
            line.accountId === settlesInto &&
            line.bookedOn >= scope.from &&
            line.bookedOn <= shiftDay(scope.to, CARD_DAYS),
        )
      : left.filter((line) => !decided.has(line.id));

  const candidates = candidateFinder(available);

  const targets = debits.filter((line) => !taken.has(line.id) && candidates(line).length === 0);
  const cardDebitsPaired = await pairCardDebits(transaction, owner, targets);

  await dropEntriesOfTransferSides(transaction, owner);

  return { paired, cardDebits: cardDebitsPaired, replaced: replaced.size };
}

/**
 * The user's lines that wait for the user to choose their transfer's other side: still to review,
 * no side of a transfer, with several candidates; booked on or before `day` when given.
 */
export async function linesWithSeveralCandidates(
  transaction: UserTransaction,
  day?: string,
): Promise<ReadonlyArray<string>> {
  const pool = await pairableLines(
    transaction,
    day === undefined ? undefined : lte(statementLine.bookedOn, day),
  );

  const candidates = candidateFinder(pool);

  return pool.flatMap((line) =>
    line.reviewState === "to_review" && candidates(line).length > 1 ? [line.id] : [],
  );
}

/**
 * The lines that may be the other side of each line among `lineIds`, on another of the user's
 * accounts (#273), as the automatic pairing reads them: none for a line the user said is no
 * transfer, or one paired already. A line with none is left out.
 */
export async function transferCandidatesOf(
  transaction: UserTransaction,
  lineIds: ReadonlyArray<string>,
): Promise<ReadonlyMap<string, ReadonlyArray<PoolLine>>> {
  if (lineIds.length === 0) {
    return new Map();
  }

  const lines = await pairableLines(transaction, inArray(statementLine.id, [...lineIds]));

  if (lines.length === 0) {
    return new Map();
  }

  const pool = await pairableLines(
    transaction,
    or(
      ...lines.map((line) =>
        and(
          eq(statementLine.amountMinor, -line.amountMinor),
          bookedBetween(shiftDay(line.bookedOn, -POOL_DAYS), shiftDay(line.bookedOn, POOL_DAYS)),
        ),
      ),
    ),
  );

  const candidates = candidateFinder(pool);

  return new Map(
    lines.flatMap((line) => {
      const found = candidates(line);

      return found.length === 0 ? [] : [[line.id, found] as const];
    }),
  );
}

/**
 * Undoing an import (docs/data-model.md, "Undoing an import from v0.3"): the transfers of the lines
 * `lineIds` selects go with them, by their foreign keys; the sides the app made for those transfers
 * are deleted here, since no file will ever bring them back, and the other sides go back to the
 * review. How many transfers go, and the other sides left, which the caller gives back their entry
 * once the import's lines, and so the transfers, are gone.
 */
export async function unpairForUndo(
  transaction: UserTransaction,
  lineIds: SQLWrapper,
): Promise<{ readonly removed: number; readonly others: ReadonlyArray<string> }> {
  const gone = await transaction
    .select({ outLineId: transfer.outLineId, inLineId: transfer.inLineId })
    .from(transfer)
    .where(or(inArray(transfer.outLineId, lineIds), inArray(transfer.inLineId, lineIds)));

  const sides = gone.flatMap((each) => [each.outLineId, each.inLineId]);

  if (sides.length === 0) {
    return { removed: 0, others: [] };
  }

  await transaction
    .delete(statementLine)
    .where(and(inArray(statementLine.id, sides), eq(statementLine.source, "counterpart")));

  // The undone import's own lines are deleted next; the others are no transfer any more.
  const others = await transaction
    .update(statementLine)
    .set({ reviewState: "to_review" })
    .where(and(inArray(statementLine.id, sides), notInArray(statementLine.id, lineIds)))
    .returning({ id: statementLine.id });

  return { removed: gone.length, others: others.map((each) => each.id) };
}
