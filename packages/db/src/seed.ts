import { createHash } from "node:crypto";

import {
  closingBalanceMinor,
  exampleStatement,
  madeUpAccounts,
  madeUpMonth,
  madeUpSecurities,
  monthParts,
  writeOfx,
} from "@gousset/fixture";
import type { LineOperation, Statement } from "@gousset/fixture";
import { Effect } from "effect";

import { eq, inArray, isNull } from "drizzle-orm";

import { insertDefaultEntries } from "./entries";
import { investmentOperation, security } from "./schema/investments";
import {
  account,
  accountBalance,
  category,
  entry,
  entryPart,
  importFile,
  institution,
  statementImport,
  statementLine,
} from "./schema/ledger";
import type { accountEnvelope } from "./schema/ledger";
import { transfer } from "./schema/transfers";
import { UserData } from "./user-data";
import type { QueryFailed, UserTransaction } from "./user-data";

// The shared made-up data of `packages/fixture` written into a user's tables: the development
// database (`pnpm db:seed`) and the end-to-end tests that need rows. Each made-up account gets one
// OFX import a month, its file, its lines and the statement's closing balance, and its transfers
// paired as the import pairs them (#26). It goes through `UserData`, as the app's own writes do.
// The PEA's lines are its broker's operations (v0.6): each gets its operation, and the ETFs they
// name their securities. Each counted line that is no side of a transfer, nor a purchase's, a
// dividend's or a fee's cash, gets its entry, in its kind's fallback category, as an import gives
// it: the user's categories are theirs from sign-up (packages/auth) or from the
// migration that brought them. The fixture's sample statements of other formats (#17)
// are not written yet.

type Envelope = (typeof accountEnvelope.enumValues)[number];

/** What the fixture leaves to the data model: the envelope and the balance before the first line. */
const ENVELOPES: ReadonlyMap<string, Envelope> = new Map([
  ["livret-a", "livret_a"],
  ["pea", "pea"],
]);

const OPENING_BALANCES: ReadonlyMap<string, number> = new Map([
  ["current", 184_250],
  ["livret-a", 1_250_000],
]);

/**
 * `classified`: each line the fixture says was reviewed has its entry in the fixture's category, as
 * the user's review left it (the demonstration user, #581); the others wait in the review. Without
 * it, every entry stays in its kind's fallback category, as an import gives it (the end-to-end
 * tests' seed). `categoryNames`: the user's name of each of the fixture's (English) category names,
 * for a user whose categories were made in another language (#585); a name left out is the same.
 */
export type SeedOptions = {
  readonly classified?: boolean;
  readonly categoryNames?: ReadonlyMap<string, string>;
};

/** What a seed wrote; all zero for a user who already had an account. */
export type SeedSummary = { accounts: number; imports: number; lines: number };

/** The `count` months that end with the month of `today` (`YYYY-MM-DD`), oldest first. */
export function recentMonths(today: string, count: number): ReadonlyArray<string> {
  const { year, month } = monthParts(today.slice(0, 7));

  return Array.from({ length: count }, (_, index) => {
    const first = new Date(Date.UTC(year, month - count + index, 1));

    return first.toISOString().slice(0, 7);
  });
}

function lastDayOf(month: string): string {
  const { year, month: number } = monthParts(month);

  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}

function only<Row>(rows: ReadonlyArray<Row>): Row {
  const [row] = rows;

  if (row === undefined) {
    throw new Error("The insert returned no row.");
  }

  return row;
}

/** The user's institution of that name (#209), made when they have none: one per bank. */
async function institutionNamed(
  transaction: UserTransaction,
  owner: string,
  name: string,
): Promise<string> {
  const [found] = await transaction
    .select({ id: institution.id })
    .from(institution)
    .where(eq(institution.name, name));

  if (found !== undefined) {
    return found.id;
  }

  return only(
    await transaction
      .insert(institution)
      .values({ userId: owner, name })
      .returning({ id: institution.id }),
  ).id;
}

async function writeMadeUpData(
  transaction: UserTransaction,
  owner: string,
  months: ReadonlyArray<string>,
  today: string,
  options: SeedOptions,
): Promise<SeedSummary> {
  const existing = await transaction.select({ id: account.id }).from(account).limit(1);

  if (existing.length > 0) {
    return { accounts: 0, imports: 0, lines: 0 };
  }

  const fallbacks = await transaction
    .select({ id: category.id })
    .from(category)
    .where(eq(category.isFallback, true));

  if (fallbacks.length === 0) {
    throw new Error("The user has no categories: sign up through the app, which copies them.");
  }

  const summary = { accounts: 0, imports: 0, lines: 0 };
  const accountIds = new Map<string, string>();
  const balances = new Map<string, number>();
  // The made-up lines' rows, by the made-up id, and the other side of each made-up transfer.
  const lineIds = new Map<string, string>();
  const otherSides = new Map<string, string>();
  // What the PEA's lines were, as its broker says, by the made-up id.
  const operations = new Map<string, LineOperation>();
  // The made-up expenses paid by several lines: their lines' made-up ids, the first one's first.
  const paidInSeveral: Array<ReadonlyArray<string>> = [];
  // The fixture's category of each line reviewed, by the made-up id.
  const reviewedIn = new Map<string, string>();

  for (const made of madeUpAccounts) {
    const openingBalanceMinor = OPENING_BALANCES.get(made.id) ?? 0;

    const created = only(
      await transaction
        .insert(account)
        .values({
          userId: owner,
          name: made.name,
          kind: made.kind,
          envelope: ENVELOPES.get(made.id) ?? null,
          institutionId: await institutionNamed(transaction, owner, made.bank),
          currency: made.currency,
          openingBalanceMinor,
        })
        .returning({ id: account.id }),
    );

    accountIds.set(made.id, created.id);
    balances.set(made.id, openingBalanceMinor);
    summary.accounts += 1;
  }

  for (const month of months) {
    const made = madeUpMonth(month);
    // Nothing booked after today, as on a statement downloaded today.
    const lines = made.lines.filter((line) => line.bookedOn <= today);
    const booked = new Set(lines.map((line) => line.id));

    for (const expense of made.expenses) {
      if (
        expense.paymentLineIds.length > 1 &&
        expense.paymentLineIds.every((id) => booked.has(id))
      ) {
        paidInSeveral.push(expense.paymentLineIds);
      }
    }

    for (const line of lines) {
      if (line.reviewed && line.category !== null) {
        reviewedIn.set(line.id, line.category);
      }

      if (line.amountMinor < 0 && line.counterpartLineId !== null) {
        otherSides.set(line.id, line.counterpartLineId);
      }

      if (line.operation !== null) {
        operations.set(line.id, line.operation);
      }
    }

    const end = lastDayOf(month);
    const to = end < today ? end : today;

    for (const made of madeUpAccounts) {
      const accountId = accountIds.get(made.id);
      const ofAccount = lines.filter((line) => line.accountId === made.id);

      if (accountId === undefined || ofAccount.length === 0) {
        continue;
      }

      const statement: Statement = {
        bank: { ...exampleStatement.bank, name: made.bank },
        account: { ...exampleStatement.account, number: made.id, currency: made.currency },
        from: `${month}-01`,
        to,
        openingBalanceMinor: balances.get(made.id) ?? 0,
        lines: ofAccount.map((line) => ({
          bookedOn: line.bookedOn,
          amountMinor: line.amountMinor,
          label: line.label,
          reference: line.id,
        })),
      };

      const content = Buffer.from(writeOfx(statement), "utf8");

      const created = only(
        await transaction
          .insert(statementImport)
          .values({
            userId: owner,
            accountId,
            fileName: `${made.id}-${month}.ofx`,
            fileSha256: createHash("sha256").update(content).digest("hex"),
            format: "ofx",
            status: "done",
            periodFrom: statement.from,
            periodTo: statement.to,
            linesRead: ofAccount.length,
            linesAdded: ofAccount.length,
            finishedAt: new Date(),
          })
          .returning({ id: statementImport.id }),
      );

      await transaction.insert(importFile).values({ importId: created.id, userId: owner, content });

      // Oldest first, as the import saves a file's lines.
      const saved = await transaction
        .insert(statementLine)
        .values(
          statement.lines.map((line) => ({
            userId: owner,
            accountId,
            importId: created.id,
            source: "import" as const,
            bookedOn: line.bookedOn,
            amountMinor: line.amountMinor,
            label: line.label,
            bankId: line.reference,
            dedupKey: `bank:${line.reference}`,
          })),
        )
        .returning({ id: statementLine.id, bankId: statementLine.bankId });

      for (const line of saved) {
        if (line.bankId !== null) {
          lineIds.set(line.bankId, line.id);
        }
      }

      const closing = closingBalanceMinor(statement);

      await transaction.insert(accountBalance).values({
        userId: owner,
        accountId,
        day: statement.to,
        balanceMinor: closing,
        source: "statement",
        importId: created.id,
      });

      balances.set(made.id, closing);
      summary.imports += 1;
      summary.lines += ofAccount.length;
    }
  }

  const pairs = [...otherSides].flatMap(([out, into]) => {
    const outLineId = lineIds.get(out);
    const inLineId = lineIds.get(into);

    return outLineId === undefined || inLineId === undefined
      ? []
      : [{ userId: owner, outLineId, inLineId, pairedBy: "import" as const }];
  });

  if (pairs.length > 0) {
    await transaction.insert(transfer).values(pairs);
  }

  await writeOperations(transaction, owner, operations, lineIds);

  // After the transfers and the operations: their sides, and the cash of a purchase, a dividend
  // and a fee, get no entry.
  await insertDefaultEntries(transaction, owner, [...lineIds.values()]);
  await joinPayments(transaction, paidInSeveral, lineIds);

  if (options.classified === true) {
    await classifyReviewed(transaction, reviewedIn, lineIds, options.categoryNames ?? new Map());
  }

  return summary;
}

/**
 * Puts the entry of each line reviewed in the category of the user's that bears the fixture's
 * name (in the user's language, `categoryNames`), of the entry's kind, as the user's own choice; a name the default set lacks (meal vouchers)
 * leaves it where it is.
 */
async function classifyReviewed(
  transaction: UserTransaction,
  reviewedIn: ReadonlyMap<string, string>,
  lineIds: ReadonlyMap<string, string>,
  categoryNames: ReadonlyMap<string, string>,
): Promise<void> {
  const categories = await transaction
    .select({ id: category.id, name: category.name, kind: category.kind })
    .from(category)
    .where(isNull(category.archivedAt));

  for (const [madeUpId, fixtureName] of reviewedIn) {
    const name = categoryNames.get(fixtureName) ?? fixtureName;
    const lineId = lineIds.get(madeUpId);

    if (lineId === undefined) {
      continue;
    }

    const entries = await transaction
      .select({ id: entry.id, kind: entry.kind })
      .from(entry)
      .innerJoin(entryPart, eq(entryPart.entryId, entry.id))
      .where(eq(entryPart.lineId, lineId));

    for (const each of entries) {
      const named = categories.find((one) => one.name === name && one.kind === each.kind);

      if (named !== undefined) {
        await transaction
          .update(entry)
          .set({ categoryId: named.id, classifiedBy: "user" })
          .where(eq(entry.id, each.id));
      }
    }
  }
}

/**
 * Makes each expense paid by several lines one entry, as linking them does (#27): the first line's
 * entry takes the other lines' payment parts, and their own entries, left with none, go.
 */
async function joinPayments(
  transaction: UserTransaction,
  paidInSeveral: ReadonlyArray<ReadonlyArray<string>>,
  lineIds: ReadonlyMap<string, string>,
): Promise<void> {
  for (const madeUpIds of paidInSeveral) {
    const [first, ...others] = madeUpIds.flatMap((id) => lineIds.get(id) ?? []);

    if (first === undefined || others.length === 0) {
      continue;
    }

    const kept = only(
      await transaction
        .select({ entryId: entryPart.entryId })
        .from(entryPart)
        .where(eq(entryPart.lineId, first)),
    );

    const left = await transaction
      .select({ entryId: entryPart.entryId })
      .from(entryPart)
      .where(inArray(entryPart.lineId, others));

    await transaction
      .update(entryPart)
      .set({ entryId: kept.entryId })
      .where(inArray(entryPart.lineId, others));
    await transaction.delete(entry).where(
      inArray(
        entry.id,
        left.map((each) => each.entryId),
      ),
    );
  }
}

/** The securities of the made-up operations, and an operation beside each line of theirs saved. */
async function writeOperations(
  transaction: UserTransaction,
  owner: string,
  operations: ReadonlyMap<string, LineOperation>,
  lineIds: ReadonlyMap<string, string>,
): Promise<void> {
  const saved = [...operations].flatMap(([madeUpId, operation]) => {
    const lineId = lineIds.get(madeUpId);

    return lineId === undefined ? [] : [{ lineId, operation }];
  });

  if (saved.length === 0) {
    return;
  }

  const securities = await transaction
    .insert(security)
    .values(madeUpSecurities.map((each) => ({ userId: owner, ...each })))
    .returning({ id: security.id, isin: security.isin });

  const securityOf = new Map(securities.map((each) => [each.isin, each.id]));

  await transaction.insert(investmentOperation).values(
    saved.map(({ lineId, operation }) => ({
      userId: owner,
      lineId,
      kind: operation.kind,
      securityId: operation.isin === null ? null : (securityOf.get(operation.isin) ?? null),
      quantity: operation.quantity,
      unitPrice: operation.unitPrice,
      feesMinor: operation.feesMinor,
    })),
  );
}

/**
 * Writes the made-up accounts, and their imports and lines for `months` up to `today`, as
 * `owner`'s own rows. A user who already has an account is left as they are.
 */
export function seedMadeUpData(
  owner: string,
  months: ReadonlyArray<string>,
  today: string,
  options: SeedOptions = {},
): Effect.Effect<SeedSummary, QueryFailed, UserData> {
  return Effect.gen(function* () {
    const userData = yield* UserData;

    return yield* userData.transaction(owner, (transaction) =>
      writeMadeUpData(transaction, owner, months, today, options),
    );
  });
}
