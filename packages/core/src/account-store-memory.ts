import { Effect, Layer } from "effect";

import { AccountStore } from "./account-store";
import type {
  AccountFacts,
  AccountRecord,
  DeletionFacts,
  StatementBalanceAt,
  StoredLine,
} from "./account-store";
import type { DayBalance } from "./balances";
import { AccountNotFound, BalanceNotNoted, LineNotFound } from "./errors";
import { institutionNamed } from "./institutions/names";
import { byLineOrder } from "./line-order";
import { lookOf } from "./look";

// An in-memory `AccountStore`, for tests: the same reads and writes as the database's, on arrays,
// one user's rows apart from another's. A restart forgets them.

/**
 * A line of the memory store: counted unless said otherwise, with no expiry unless given, imported
 * unless its source is given, for no subject unless given.
 */
export type MemoryLine = Omit<StoredLine, "expiresOn" | "source" | "subjects"> & {
  readonly accountId: string;
  readonly state?: "counted" | "held" | "discarded";
  readonly expiresOn?: string | null;
  readonly source?: StoredLine["source"];
  readonly subjects?: StoredLine["subjects"];
  /** The account of the transfer's other side when the line is one's side; the store holds none. */
  readonly otherSideAccountId?: string | null;
};

type HeldLine = StoredLine & {
  readonly accountId: string;
  readonly state: "counted" | "held" | "discarded";
  readonly otherSideAccountId?: string | null;
};

/** A balance of the memory store, given by a statement or noted by the user. */
export type MemoryBalance = DayBalance & {
  readonly accountId: string;
  readonly source: "statement" | "noted";
};

/** An import of the memory store: what says how far an account's statements go. */
export type MemoryImport = {
  readonly accountId: string;
  readonly status: "done" | "failed" | "undone";
  readonly periodTo: string | null;
};

/** An institution of the memory store (#209), its look as stored: a colour's key, a logo's hash. */
export type MemoryInstitution = {
  readonly id: string;
  readonly name: string;
  readonly color: string | null;
  readonly logoSha: string | null;
};

/**
 * One user's rows. An account's bank is an institution's name: an account naming one no institution
 * has gets its own, as the migration of #209 and every write make it.
 */
export type MemoryRows = {
  readonly accounts?: ReadonlyArray<AccountRecord>;
  readonly lines?: ReadonlyArray<MemoryLine>;
  readonly balances?: ReadonlyArray<MemoryBalance>;
  readonly imports?: ReadonlyArray<MemoryImport>;
  readonly institutions?: ReadonlyArray<MemoryInstitution>;
};

type Rows = {
  accounts: Array<AccountRecord>;
  lines: Array<HeldLine>;
  balances: Array<MemoryBalance>;
  imports: Array<MemoryImport>;
  institutions: Array<MemoryInstitution>;
};

let made = 0;

/**
 * An id in the form of the database's, ordered by creation as `uuidv7()` is, so that lines given
 * in order keep it.
 */
export function memoryId(): string {
  made += 1;

  return `00000000-0000-7000-8000-${String(made).padStart(12, "0")}`;
}

const sum = (lines: ReadonlyArray<HeldLine>) =>
  lines.reduce((total, line) => total + line.amountMinor, 0);

/** The money in among `lines`, and the day the first of them was booked; null for none. */
const contributionsOf = (lines: ReadonlyArray<HeldLine>): AccountFacts["contributions"] => ({
  inMinor: sum(lines.filter((line) => line.amountMinor > 0)),
  since: lines.reduce<string | null>(
    (first, line) => (first === null || line.bookedOn < first ? line.bookedOn : first),
    null,
  ),
});

/** The user's institution of that exact name, made when they have none; none for no bank. */
function linkBank(own: Rows, name: string | null): void {
  if (name !== null && institutionNamed(name, own.institutions) === undefined) {
    own.institutions.push({ id: memoryId(), name, color: null, logoSha: null });
  }
}

/** The balance an account has noted on a day: one a day. */
const notedOn = (accountId: string, day: string) => (balance: MemoryBalance) =>
  balance.accountId === accountId && balance.source === "noted" && balance.day === day;

/** An `AccountStore` holding each user's rows in memory, starting from `rows` (by owner). */
export function memoryAccountStore(rows: ReadonlyMap<string, MemoryRows> = new Map()) {
  return Layer.sync(AccountStore, () => {
    const owners = new Map<string, Rows>();

    for (const [owner, given] of rows) {
      const own: Rows = {
        accounts: [...(given.accounts ?? [])],
        lines: (given.lines ?? []).map((line) => ({
          ...line,
          state: line.state ?? "counted",
          expiresOn: line.expiresOn ?? null,
          source: line.source ?? "import",
          subjects: line.subjects ?? [],
        })),
        balances: [...(given.balances ?? [])],
        imports: [...(given.imports ?? [])],
        institutions: [...(given.institutions ?? [])],
      };

      for (const account of own.accounts) {
        linkBank(own, account.institution);
      }

      owners.set(owner, own);
    }

    const of = (owner: string): Rows => {
      const found = owners.get(owner) ?? {
        accounts: [],
        lines: [],
        balances: [],
        imports: [],
        institutions: [],
      };

      owners.set(owner, found);

      return found;
    };

    const counted = (owner: string, accountId: string) =>
      of(owner)
        .lines.filter((line) => line.accountId === accountId && line.state === "counted")
        .sort(byLineOrder);

    const factsOf = (owner: string, account: AccountRecord, day: string): AccountFacts => {
      const own = of(owner);
      const lines = counted(owner, account.id);

      const balances = own.balances.filter(
        (balance) => balance.accountId === account.id && balance.day <= day,
      );

      // Of two statement balances on a day, the one given last (array order) wins.
      const statementMinorByDay = new Map<string, number>();

      for (const balance of balances) {
        if (balance.source === "statement") {
          statementMinorByDay.set(balance.day, balance.minor);
        }
      }

      const statements: ReadonlyArray<StatementBalanceAt> = [...statementMinorByDay.entries()]
        .sort(([dayA], [dayB]) => dayA.localeCompare(dayB))
        .map(([statementDay, minor]) => ({
          day: statementDay,
          minor,
          countedMinor: sum(lines.filter((line) => line.bookedOn <= statementDay)),
        }));

      const importedTo = own.imports
        .filter((done) => done.accountId === account.id && done.status === "done")
        .reduce<string | null>(
          (latest, done) =>
            done.periodTo !== null && (latest === null || done.periodTo > latest)
              ? done.periodTo
              : latest,
          null,
        );

      const bank =
        account.institution === null
          ? undefined
          : institutionNamed(account.institution, own.institutions);

      // The memory store holds no category: an account's names none.
      return {
        account,
        institution:
          bank === undefined
            ? null
            : { id: bank.id, name: bank.name, look: lookOf(bank.color, bank.logoSha) },
        balanceCategory: null,
        countedMinor: sum(lines.filter((line) => line.bookedOn <= day)),
        // The memory store holds no operation nor transfer: what is contributed is a line made as
        // the side of one (`counterpart`), and money in paired to nothing but a movement (#404).
        contributions: contributionsOf(
          lines.filter(
            (line) =>
              line.bookedOn <= day &&
              (line.source === "counterpart" ||
                (line.amountMinor > 0 && line.source !== "balance")),
          ),
        ),
        noted: balances
          .filter((balance) => balance.source === "noted")
          .sort((a, b) => a.day.localeCompare(b.day))
          .map((balance) => ({ day: balance.day, minor: balance.minor })),
        statements,
        importedTo,
      };
    };

    const find = (owner: string, accountId: string) =>
      of(owner).accounts.find((account) => account.id === accountId);

    // The memory store holds no subject nor rule: none names an account.
    const deletionOf = (owner: string, account: AccountRecord): DeletionFacts => {
      const own = of(owner);
      const holds = (row: { readonly accountId: string }) => row.accountId === account.id;

      const linesFrom = (source: HeldLine["source"]) =>
        own.lines.filter((line) => holds(line) && line.source === source).length;

      const cards: Array<string> = [];

      for (const each of own.accounts) {
        if (each.settlesIntoAccountId === account.id) {
          cards.push(each.name);
        }
      }

      return {
        account,
        contents: {
          lines: {
            import: linesFrom("import"),
            manual: linesFrom("manual"),
            balance: linesFrom("balance"),
            counterpart: linesFrom("counterpart"),
          },
          balances: own.balances.filter(holds).length,
          imports: own.imports.filter((each) => holds(each) && each.status === "done").length,
          cards,
          subjects: [],
        },
        rules: [],
      };
    };

    return {
      facts: (owner, day) =>
        Effect.sync(() => of(owner).accounts.map((account) => factsOf(owner, account, day))),

      lines: (owner, accountId, { before, limit, day }) =>
        Effect.sync(() => {
          const lines = counted(owner, accountId).filter((line) => line.bookedOn <= day);

          const end =
            before === undefined ? lines.length : lines.findIndex((line) => line.id === before);

          const older = end === -1 ? [] : lines.slice(0, end);
          const page = older.slice(-limit).reverse();

          return {
            lines: page,
            olderMinor: sum(older.slice(0, Math.max(older.length - limit, 0))),
            more: older.length > limit,
          };
        }),

      moves: (owner, accountId, { from, to }) =>
        Effect.sync(() => {
          const lines = counted(owner, accountId);
          const byDay = new Map<string, number>();

          for (const line of lines) {
            if (line.bookedOn >= from && line.bookedOn <= to) {
              byDay.set(line.bookedOn, (byDay.get(line.bookedOn) ?? 0) + line.amountMinor);
            }
          }

          return {
            beforeMinor: sum(lines.filter((line) => line.bookedOn < from)),
            moves: [...byDay].map(([day, minor]) => ({ day, minor })),
          };
        }),

      inOut: (owner, accountId, { from, to }) =>
        Effect.sync(() => {
          const lines = counted(owner, accountId).filter(
            (line) => line.bookedOn >= from && line.bookedOn <= to,
          );

          let inMinor = 0;
          let outMinor = 0;

          for (const line of lines) {
            if (line.amountMinor >= 0) {
              inMinor += line.amountMinor;
            } else {
              outMinor -= line.amountMinor;
            }
          }

          return { inMinor, outMinor };
        }),

      countedLines: (owner, accountId, day) =>
        Effect.sync(() =>
          counted(owner, accountId)
            .filter((line) => line.bookedOn <= day)
            .map(({ id, bookedOn, amountMinor, label, expiresOn }) => ({
              id,
              bookedOn,
              amountMinor,
              label,
              expiresOn,
            })),
        ),

      months: (owner, accountId, day) =>
        Effect.sync(() => {
          const byMonth = new Map<string, { lines: number; minor: number }>();

          for (const line of counted(owner, accountId)) {
            if (line.bookedOn <= day) {
              const month = line.bookedOn.slice(0, 7);
              const sums = byMonth.get(month) ?? { lines: 0, minor: 0 };

              sums.lines += 1;
              sums.minor += line.amountMinor;
              byMonth.set(month, sums);
            }
          }

          return [...byMonth]
            .toSorted(([a], [b]) => b.localeCompare(a))
            .map(([month, sums]) => ({ month, ...sums }));
        }),

      sidedLines: (owner, accountId, day) =>
        Effect.sync(() =>
          counted(owner, accountId)
            .filter((line) => line.bookedOn <= day)
            .map(({ id, bookedOn, amountMinor, otherSideAccountId }) => ({
              id,
              bookedOn,
              amountMinor,
              otherSideAccountId: otherSideAccountId ?? null,
            })),
        ),

      notedBalances: (owner, accountId) =>
        Effect.sync(() =>
          of(owner)
            .balances.filter(
              (balance) => balance.accountId === accountId && balance.source === "noted",
            )
            .sort((a, b) => a.day.localeCompare(b.day))
            .map((balance) => ({ day: balance.day, minor: balance.minor })),
        ),

      create: (owner, decide) =>
        Effect.gen(function* () {
          const own = of(owner);
          const banks = own.institutions.map((each) => each.name);
          const decided = yield* Effect.fromResult(decide(own.accounts, [], banks));
          const created = { id: memoryId(), ...decided };

          linkBank(own, created.institution);
          own.accounts.push(created);

          return created;
        }),

      update: (owner, accountId, decide) =>
        Effect.gen(function* () {
          const own = of(owner);
          const account = find(owner, accountId);

          if (account === undefined) {
            return yield* new AccountNotFound({ accountId });
          }

          const hasEntries =
            own.lines.some((line) => line.accountId === accountId) ||
            own.balances.some((balance) => balance.accountId === accountId);

          const change = yield* Effect.fromResult(
            // No receipt is kept here: none is on a movement.
            decide({
              account,
              accounts: own.accounts,
              hasEntries,
              categories: [],
              banks: own.institutions.map((each) => each.name),
              movementReceipts: [],
            }),
          );

          const changed = { ...account, ...change };

          linkBank(own, changed.institution);
          own.accounts = own.accounts.map((each) => (each.id === accountId ? changed : each));

          return changed;
        }),

      noteBalance: (owner, accountId, decide) =>
        Effect.gen(function* () {
          const own = of(owner);
          const account = find(owner, accountId);

          if (account === undefined) {
            return yield* new AccountNotFound({ accountId });
          }

          const noted = yield* Effect.fromResult(decide(account));
          const taken = own.balances.find(notedOn(accountId, noted.day));

          own.balances = [
            ...own.balances.filter((balance) => balance !== taken),
            { ...noted, accountId, source: "noted" },
          ];

          return { ...noted, replacedMinor: taken?.minor ?? null };
        }),

      removeBalance: (owner, accountId, decide) =>
        Effect.gen(function* () {
          const own = of(owner);
          const account = find(owner, accountId);

          if (account === undefined) {
            return yield* new AccountNotFound({ accountId });
          }

          const day = yield* Effect.fromResult(decide(account));
          const taken = own.balances.find(notedOn(accountId, day));

          if (taken === undefined) {
            return yield* new BalanceNotNoted({ accountId, day });
          }

          own.balances = own.balances.filter((balance) => balance !== taken);

          return { day, minor: taken.minor };
        }),

      setLineExpiry: (owner, lineId, decide) =>
        Effect.gen(function* () {
          const own = of(owner);
          const found = own.lines.find((line) => line.id === lineId);
          const account = found === undefined ? undefined : find(owner, found.accountId);

          if (found === undefined || account === undefined) {
            return yield* new LineNotFound({ lineId });
          }

          const expiresOn = yield* Effect.fromResult(decide({ ...found, account }));

          own.lines = own.lines.map((line) => (line.id === lineId ? { ...line, expiresOn } : line));

          return { lineId, accountId: account.id, expiresOn };
        }),

      deletion: (owner, accountId) =>
        Effect.gen(function* () {
          const account = find(owner, accountId);

          if (account === undefined) {
            return yield* new AccountNotFound({ accountId });
          }

          return deletionOf(owner, account);
        }),

      remove: (owner, accountId, decide) =>
        Effect.gen(function* () {
          const own = of(owner);
          const account = find(owner, accountId);

          if (account === undefined) {
            return yield* new AccountNotFound({ accountId });
          }

          const facts = deletionOf(owner, account);

          yield* Effect.fromResult(decide(facts));

          // What refers to it goes with it, as the database's foreign keys say.
          own.accounts = own.accounts.filter((each) => each.id !== accountId);
          own.lines = own.lines.filter((line) => line.accountId !== accountId);
          own.balances = own.balances.filter((balance) => balance.accountId !== accountId);
          own.imports = own.imports.filter((each) => each.accountId !== accountId);

          return facts;
        }),
    };
  });
}
