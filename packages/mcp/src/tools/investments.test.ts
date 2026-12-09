import {
  AccountNotFound,
  DataExport,
  Expenses,
  HandPriceNotFound,
  HandPrices,
  ImportProfiles,
  Imports,
  Institutions,
  Investments,
  Merchants,
  MonthFacts,
  PlannedFacts,
  NotAnInvestmentAccount,
  OperationNotFound,
  ReceiptStorage,
  RuleJobs,
  SecurityNotFound,
  SecurityNotOnAccount,
  Subscriptions,
  Transfers,
  checkHandPrice,
  checkOperation,
  memoryAccountStore,
  memoryCategoryStore,
  memoryId,
  memoryLineStore,
  parseDecimal,
  positionOf,
  positionReturns,
} from "@gousset/core";
import type {
  AccountFlows,
  AccountHistoryRows,
  AccountRecord,
  CheckedOperation,
  HandPrice,
  MemoryRows,
  OperationRead,
  PositionDetail,
  PositionOperation,
  PositionRead,
  PositionReturns,
  PositionValue,
  SecurityRead,
} from "@gousset/core";
import { UserData } from "@gousset/db/user-data";
import { Effect, Layer, ManagedRuntime, Result, Schema } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, describe, expect, test } from "vite-plus/test";

import { goussetServer } from "../gousset";
import { ERROR_LIMIT, RESULT_LIMIT } from "../results";
import { connectInProcess } from "../test-client";
import type { Caller } from "../tool";

// Issue #250: the investments tool through the official client, on an in-memory store of made-up
// accounts and a fake `Investments` that checks each operation as the core does (`checkOperation`)
// and keeps what each call writes. Every ISIN is invented (country code XX). Issue #251: each
// position's value as the core gives it, and a fake `HandPrices` that checks each price entered by
// hand as the core does (`checkHandPrice`).

const TODAY = "2026-11-23";
const writer: Caller = { userId: "ines", canWrite: true, currency: "EUR" };
const reader: Caller = { userId: "ines", canWrite: false, currency: "EUR" };

type Arguments = { readonly [key: string]: string | number };

const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function account(name: string, change: Partial<AccountRecord> = {}): AccountRecord {
  return {
    id: memoryId(),
    name,
    kind: "investment",
    envelope: "pea",
    institution: "Northbank",
    currency: "EUR",
    mode: "lines",
    openingBalanceMinor: 0,
    openedOn: null,
    closedOn: null,
    settlesIntoAccountId: null,
    creditOrder: "oldest_first",
    balanceCategoryId: null,
    topUpDays: 3,
    topUpCapMinor: null,
    contributionCapMinor: null,
    envelopeKeyDate: null,
    envelopeName: null,
    issuerAliases: [],
    borrowedMinor: null,
    iban: null,
    number: null,
    ...change,
  };
}

const pea = account("Northbank PEA");
const kept = account("Old PEA", { mode: "balance", openingBalanceMinor: 500_000 });
const life = account("Harbour Life", { envelope: "life_insurance", institution: "Harbour" });
const current = account("Current account", { kind: "current", envelope: null });

const ROWS: MemoryRows = {
  accounts: [pea, kept, life, current],
  lines: [
    {
      id: memoryId(),
      accountId: pea.id,
      bookedOn: "2026-10-12",
      valueOn: null,
      amountMinor: 100_000,
      label: "DEPOSIT",
      memo: null,
      counterpartyName: null,
    },
  ],
};

const WORLD: SecurityRead = {
  id: idOf(101),
  isin: "XX0000000002",
  name: "World Index ETF",
  currency: "EUR",
};

const EMERGING: SecurityRead = {
  id: idOf(102),
  isin: "XX0000000010",
  name: "Emerging Markets ETF",
  currency: "EUR",
};

/** Sold out: no open position, its operations stay. */
const SOLD: SecurityRead = {
  id: idOf(103),
  isin: "XX0000000028",
  name: "Sold Fund",
  currency: "EUR",
};

const euros = (minor: number) => ({ minor, currency: "EUR" });

/** The World Index ETF's value at a price fetched three days before today: 3.9791 × 116.4. */
const FETCHED = {
  value: euros(46_317),
  price: { value: "116.4", currency: "EUR" },
  day: "2026-11-20",
  origin: "fetched",
  stale: false,
} satisfies PositionValue;

/** A purchase or a sale, as a position reads it (#252). */
const traded = (
  kind: "purchase" | "sale",
  bookedOn: string,
  amountMinor: number,
  units: string,
): PositionOperation => ({
  kind,
  bookedOn,
  lineId: `${kind} ${bookedOn}`,
  amountMinor,
  quantity: Result.getOrThrow(parseDecimal(units)),
});

/** The World Index ETF's purchases: 1 unit for 110.00 EUR, then 2.9791 for 335.99 EUR. */
const WORLD_TRADES = [
  traded("purchase", "2026-09-14", -11_000, "1"),
  traded("purchase", "2026-10-14", -33_599, "2.9791"),
];

/** The Emerging Markets ETF's sale, with no purchase before it: incomplete. */
const EMERGING_TRADES = [traded("sale", "2026-10-02", 9000, "1")];

/** What the core gives a position of these operations at `value`, on `TODAY`. */
const returnsAt = (
  operations: ReadonlyArray<PositionOperation>,
  value: PositionValue,
): PositionReturns =>
  positionReturns({
    operations,
    position: positionOf(operations),
    value,
    currency: "EUR",
    day: TODAY,
  });

const POSITIONS: ReadonlyArray<{ readonly accountId: string; readonly position: PositionRead }> = [
  {
    accountId: pea.id,
    position: {
      security: EMERGING,
      quantity: "-1",
      averageCost: null,
      cost: euros(0),
      incomplete: true,
      open: true,
      value: { none: "noSymbol" },
      returns: returnsAt(EMERGING_TRADES, { none: "noSymbol" }),
    },
  },
  {
    accountId: pea.id,
    position: {
      security: WORLD,
      quantity: "3.9791",
      averageCost: { value: "112.0857", currency: "EUR" },
      cost: euros(44_599),
      incomplete: false,
      open: true,
      value: FETCHED,
      returns: returnsAt(WORLD_TRADES, FETCHED),
    },
  },
];

/** The World Index ETF's position alone on the PEA, at `value`. */
const worldAt = (value: PositionValue) =>
  POSITIONS.flatMap((each) => {
    const returns = returnsAt(WORLD_TRADES, value);

    return each.position.security.id === WORLD.id
      ? [{ ...each, position: { ...each.position, value, returns } }]
      : [];
  });

/** What the accounts' returns read beside their positions: the PEA's deposit of 1,000.00 EUR. */
const FLOWS: ReadonlyArray<AccountFlows> = [
  {
    accountId: pea.id,
    opening: { day: "2026-10-12", minor: 0 },
    contributions: [{ day: "2026-10-12", minor: 100_000 }],
    employer: [],
    otherMinor: 0,
    noted: null,
  },
  {
    accountId: kept.id,
    opening: { day: TODAY, minor: 500_000 },
    contributions: [],
    employer: [],
    otherMinor: 0,
    noted: null,
  },
  {
    accountId: life.id,
    opening: { day: TODAY, minor: 0 },
    contributions: [],
    employer: [],
    otherMinor: 0,
    noted: null,
  },
];

let made = 0;

/** An operation of the PEA, as the core reads it, with what a test changes. */
function operation(change: Partial<OperationRead>): OperationRead {
  made += 1;

  return {
    id: idOf(1000 + made),
    lineId: idOf(5000 + made),
    accountId: pea.id,
    kind: "fee",
    bookedOn: "2026-10-01",
    valueOn: null,
    amount: euros(-150),
    fees: euros(0),
    quantity: null,
    unitPrice: null,
    security: null,
    label: "CUSTODY FEE",
    source: "import",
    state: "counted",
    paired: false,
    paidByEmployer: false,
    ...change,
  };
}

const deposit = operation({
  kind: "deposit",
  bookedOn: "2026-10-12",
  amount: euros(100_000),
  label: "SEPA TRF FROM CURRENT",
  paired: true,
});

const purchase = operation({
  kind: "purchase",
  bookedOn: "2026-10-14",
  amount: euros(-33_599),
  fees: euros(99),
  quantity: "2.9791",
  unitPrice: { value: "112.4519", currency: "EUR" },
  security: WORLD,
  label: "World Index ETF",
});

const dividend = operation({
  kind: "dividend",
  bookedOn: "2026-10-20",
  amount: euros(412),
  fees: euros(50),
  security: EMERGING,
  label: "DIVIDENDE EMERGING",
});

const soldOut = operation({
  kind: "sale",
  bookedOn: "2026-09-03",
  amount: euros(10_517),
  quantity: "1",
  unitPrice: { value: "105.17", currency: "EUR" },
  security: SOLD,
  label: "Sold Fund",
});

type Fake = {
  readonly operations: Array<OperationRead>;
  readonly positions: ReadonlyArray<{
    readonly accountId: string;
    readonly position: PositionRead;
  }>;
  /** The prices entered by hand. */
  readonly prices: Array<HandPrice>;
  /** What the accounts' returns read beside their positions (#252). */
  readonly flows: ReadonlyArray<AccountFlows>;
  /** What the accounts' values over time are read from (#399). */
  readonly histories: ReadonlyArray<AccountHistoryRows>;
};

const newest = (a: OperationRead, b: OperationRead) =>
  b.bookedOn.localeCompare(a.bookedOn) || b.id.localeCompare(a.id);

/** The operation a checked input makes, its security found by ISIN or made. */
function readOf(
  id: string,
  accountId: string,
  checked: CheckedOperation,
  source: OperationRead["source"],
): OperationRead {
  const named = checked.security;

  const security =
    named === null
      ? null
      : ([WORLD, EMERGING, SOLD].find((each) => each.isin === named.isin) ?? {
          id: idOf(199),
          isin: named.isin,
          name: named.name ?? named.isin,
          currency: "EUR",
        });

  return {
    id,
    lineId: idOf(6000 + made),
    accountId,
    kind: checked.kind,
    bookedOn: checked.bookedOn,
    valueOn: checked.valueOn,
    amount: euros(checked.amountMinor),
    fees: euros(checked.feesMinor),
    quantity: checked.quantity,
    unitPrice: checked.unitPrice === null ? null : { value: checked.unitPrice, currency: "EUR" },
    security,
    label: checked.label ?? security?.name ?? "",
    source,
    state: "counted",
    paired: false,
    paidByEmployer: checked.paidByEmployer,
  };
}

/** An input checked as the core checks it. */
const check = (input: Parameters<typeof checkOperation>[0]) => {
  const checked = checkOperation(input);

  return Result.isFailure(checked) ? Effect.fail(checked.failure) : Effect.succeed(checked.success);
};

/** `Investments` over the fake's list: no database, each input checked as the core checks it. */
function investmentsOf(state: Fake) {
  const accounts = ROWS.accounts ?? [];

  const target = (accountId: string) =>
    Effect.gen(function* () {
      const found = accounts.find((each) => each.id === accountId);

      if (found === undefined) {
        return yield* new AccountNotFound({ accountId });
      }

      if (found.kind !== "investment" || found.mode === "balance") {
        return yield* new NotAnInvestmentAccount({
          accountId,
          reason: found.kind === "investment" ? "balance" : "kind",
        });
      }

      return found;
    });

  const find = (operationId: string) => {
    const index = state.operations.findIndex((each) => each.id === operationId);

    return index === -1
      ? Effect.fail(new OperationNotFound({ operationId }))
      : Effect.succeed(index);
  };

  const position = (
    accountId: string,
    securityId: string,
  ): Effect.Effect<PositionDetail, AccountNotFound | SecurityNotFound> => {
    const found = accounts.find((each) => each.id === accountId);

    const operations = state.operations
      .filter((each) => each.accountId === accountId && each.security?.id === securityId)
      .toSorted(newest);

    const security = operations[0]?.security;

    if (found === undefined) {
      return Effect.fail(new AccountNotFound({ accountId }));
    }

    if (security === undefined || security === null) {
      return Effect.fail(new SecurityNotFound({ securityId }));
    }

    const held = state.positions.find(
      (each) => each.accountId === accountId && each.position.security.id === securityId,
    );

    return Effect.succeed({
      account: {
        id: found.id,
        name: found.name,
        institution: found.institution,
        currency: found.currency,
      },
      security,
      position: held?.position ?? null,
      operations,
    });
  };

  return Layer.succeed(Investments, {
    positions: () => Effect.succeed(state.positions),
    flows: () => Effect.succeed(state.flows),
    histories: () => Effect.succeed(state.histories),
    operations: (_owner, accountId, paging) => {
      if (!accounts.some((each) => each.id === accountId)) {
        return Effect.fail(new AccountNotFound({ accountId }));
      }

      const every = state.operations
        .filter((each) => each.accountId === accountId)
        .toSorted(newest);

      const all = every.filter(
        (each) =>
          each.bookedOn >= (paging.from ?? "0000-00-00") &&
          each.bookedOn <= (paging.to ?? "9999-99-99"),
      );

      const after = paging.after ?? null;
      const start = after === null ? 0 : all.findIndex((each) => each.id === after) + 1;
      const limit = paging.limit ?? 50;
      const operations = all.slice(start, start + limit);
      const months = new Map<string, { operations: number; dividends: number }>();

      for (const each of every) {
        const month = each.bookedOn.slice(0, 7);
        const counted = months.get(month) ?? { operations: 0, dividends: 0 };

        counted.operations += 1;
        counted.dividends += each.kind === "dividend" ? 1 : 0;
        months.set(month, counted);
      }

      return Effect.succeed({
        operations,
        next: all.length > start + limit ? (operations.at(-1)?.id ?? null) : null,
        total: all.length,
        months: [...months].map(([month, counted]) => ({ month, ...counted })),
      });
    },
    operationOn: (_owner, accountId, operationId) => {
      if (!accounts.some((each) => each.id === accountId)) {
        return Effect.fail(new AccountNotFound({ accountId }));
      }

      const found = state.operations.find(
        (each) => each.id === operationId && each.accountId === accountId,
      );

      return found === undefined
        ? Effect.fail(new OperationNotFound({ operationId }))
        : Effect.succeed(found);
    },
    position: (_owner, accountId, securityId) => position(accountId, securityId),
    positionByIsin: (_owner, accountId, isin) => {
      if (!accounts.some((each) => each.id === accountId)) {
        return Effect.fail(new AccountNotFound({ accountId }));
      }

      const named = state.operations.find(
        (each) => each.accountId === accountId && each.security?.isin === isin,
      )?.security;

      return named === undefined || named === null
        ? Effect.fail(new SecurityNotOnAccount({ accountId, isin }))
        : position(accountId, named.id).pipe(
            Effect.catchTag("SecurityNotFound", () =>
              Effect.fail(new SecurityNotOnAccount({ accountId, isin })),
            ),
          );
    },
    enter: (_owner, accountId, input) =>
      Effect.gen(function* () {
        const checked = yield* check(input);
        const found = yield* target(accountId);

        made += 1;

        const entered = readOf(idOf(3000 + made), found.id, checked, "manual");

        state.operations.push(entered);

        return entered;
      }),
    correct: (_owner, operationId, input) =>
      Effect.gen(function* () {
        const checked = yield* check(input);
        const index = yield* find(operationId);
        const before = state.operations[index];

        if (before === undefined) {
          return yield* new OperationNotFound({ operationId });
        }

        // An account gone since is as good as the operation gone.
        yield* target(before.accountId).pipe(
          Effect.catchTag("AccountNotFound", () =>
            Effect.fail(new OperationNotFound({ operationId })),
          ),
        );

        const corrected = readOf(operationId, before.accountId, checked, before.source);

        state.operations[index] = corrected;

        return corrected;
      }),
    remove: (_owner, operationId) =>
      Effect.gen(function* () {
        const index = yield* find(operationId);
        const [removed] = state.operations.splice(index, 1);

        return removed ?? (yield* new OperationNotFound({ operationId }));
      }),
  });
}

/** The fake's security of an id, or the core's refusal. */
function securityOf(securityId: string) {
  const found = [WORLD, EMERGING, SOLD].find((each) => each.id === securityId);

  return found === undefined
    ? Effect.fail(new SecurityNotFound({ securityId }))
    : Effect.succeed(found);
}

/** `HandPrices` over the fake's list: each price checked as the core checks it, on `TODAY`. */
function handPricesOf(state: Fake) {
  return Layer.succeed(HandPrices, {
    enter: (_owner, securityId, input) =>
      Effect.gen(function* () {
        const found = yield* securityOf(securityId);
        const checked = checkHandPrice(input, TODAY);

        if (Result.isFailure(checked)) {
          return yield* checked.failure;
        }

        const entered: HandPrice = {
          securityId: found.id,
          day: checked.success.day,
          price: { value: checked.success.price, currency: found.currency },
        };

        state.prices.push(entered);

        return entered;
      }),
    remove: (_owner, securityId, day) =>
      Effect.gen(function* () {
        yield* securityOf(securityId);

        const index = state.prices.findIndex(
          (each) => each.securityId === securityId && each.day === day,
        );

        const [removed] = index === -1 ? [] : state.prices.splice(index, 1);

        return removed ?? (yield* new HandPriceNotFound({ securityId, day }));
      }),
  });
}

const runtimes: Array<{ readonly dispose: () => Promise<void> }> = [];

afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((runtime) => runtime.dispose()));
});

/** The fake's operations and positions, with what a test changes. */
function fake(change: Partial<Fake> = {}): Fake {
  return {
    operations: [deposit, purchase, dividend, soldOut],
    positions: POSITIONS,
    prices: [],
    flows: FLOWS,
    histories: [],
    ...change,
  };
}

/** A client on one fake for the whole test: each call sees what the calls before it wrote. */
async function connect(state: Fake = fake(), caller: Caller = writer, rows: MemoryRows = ROWS) {
  const runtime = ManagedRuntime.make(
    Layer.mergeAll(
      memoryAccountStore(new Map([[caller.userId, rows]])),
      investmentsOf(state),
      handPricesOf(state),
      // investments reads the accounts by name, the investments and the prices entered by hand alone.
      memoryLineStore(),
      memoryCategoryStore(),
      Layer.mock(Imports, {}),
      Layer.mock(ImportProfiles, {}),
      Layer.mock(DataExport, {}),
      Layer.mock(Merchants, {}),
      Layer.mock(Transfers, {}),
      Layer.mock(Expenses, {}),
      Layer.mock(UserData, {}),
      Layer.mock(RuleJobs, {}),
      Layer.mock(Subscriptions, {}),
      Layer.mock(MonthFacts, {}),
      Layer.mock(PlannedFacts, {}),
      Layer.mock(ReceiptStorage, {}),
      Layer.mock(Institutions, {}),
      TestClock.layer(),
    ),
  );

  runtimes.push(runtime);

  const client = await connectInProcess(
    goussetServer,
    {
      run: (effect) =>
        runtime.runPromiseExit(
          Effect.gen(function* () {
            yield* TestClock.setTime(Date.parse(`${TODAY}T12:00:00Z`));

            return yield* effect;
          }),
        ),
    },
    caller,
    "2025-11-25",
  );

  const call = async (args: Arguments) => {
    const result = await client.callTool({ name: "investments", arguments: args });
    const [first] = result.content ?? [];

    return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
  };

  return Object.assign(call, { listTools: () => client.listTools() });
}

/** A refusal: an error that says `saying`, ends with a valid call and stays under its limit. */
function expectRefusal(answer: { text: string; isError: boolean }, saying: string) {
  expect(answer.isError, answer.text).toBe(true);
  expect(answer.text).toContain(saying);
  expect(answer.text).toMatch(/A valid call: (investments|accounts) \{"action":"[a-z_]+".*\}$/);
  expect(answer.text.length).toBeLessThan(ERROR_LIMIT);
}

const Written = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Number])),
);

/** The call a text writes after `lead`, read back; undefined when it writes none. */
function callAfter(text: string, lead: string): Arguments | undefined {
  const at = text.indexOf(lead);

  return at === -1
    ? undefined
    : Schema.decodeUnknownSync(Written)(text.slice(at + lead.length).split("\n")[0] ?? "");
}

/** The handles a result gives its operations, in order. */
const handlesOf = (text: string) =>
  [...text.matchAll(/; operation: (\S+)$/gm)].map(([, id]) => id ?? "");

const PURCHASE = {
  action: "add_operation",
  account: "Northbank PEA",
  kind: "purchase",
  day: "2026-11-02",
  isin: "XX0000000002",
  quantity: "1.5",
  unit_price: "113.20",
  fees: "0.99",
  amount: "-170.79",
};

describe("investments list", () => {
  test("gives each investment account, its envelope and cash, and its open positions at cost", async () => {
    const { text, isError } = await (await connect())({ action: "list" });

    expect(isError, text).toBe(false);
    expect(text).toContain("at cost");
    expect(text).toContain("Each account's net contributions (what came from the user's pocket");
    expect(text).toContain("Northbank PEA (Northbank), PEA in EUR: cash 1,000.00 EUR.");
    expect(text).toContain(
      "- World Index ETF (XX0000000002): 3.9791 units, average cost 112.0857 EUR, cost 445.99 EUR.",
    );
    expect(text).toContain(
      "- Emerging Markets ETF (XX0000000010): -1 units, cost 0.00 EUR; incomplete: more was sold than held, earlier operations are missing.",
    );
    expect(text).toContain(
      'Its operations: investments {"action":"show","account":"Northbank PEA","institution":"Northbank"}',
    );
    expect(text).toContain(
      "Old PEA (Northbank), PEA in EUR, kept by a noted balance: cash 5,000.00 EUR.",
    );
    expect(text).toContain("Harbour Life (Harbour), life insurance in EUR: cash 0.00 EUR.");
    expect(text).toContain("No open position.");
    // Not an investment account; a sold-out position is not open.
    expect(text).not.toContain("Current account");
    expect(text).not.toContain("Sold Fund");
    expect(text.length).toBeLessThan(RESULT_LIMIT);
  });

  test("says when the user has no investment account yet", async () => {
    const call = await connect(fake({ operations: [], positions: [] }), writer, {
      accounts: [current],
    });

    const { text, isError } = await call({ action: "list" });

    expect(isError, text).toBe(false);
    expect(text).toContain("The user has no investment account in Gousset yet");
  });
});

describe("investments show", () => {
  test("gives an account's operations newest first, each with its handle", async () => {
    const { text, isError } = await (
      await connect()
    )({
      action: "show",
      account: "northbank pea",
    });

    expect(isError, text).toBe(false);
    expect(text).toContain("Operations of Northbank PEA (Northbank), newest first: 4 of 4.");
    expect(handlesOf(text)).toEqual([dividend.id, purchase.id, deposit.id, soldOut.id]);
    expect(text).toContain(
      `- 2026-10-14, purchase of 2.9791 World Index ETF (XX0000000002) at 112.4519 EUR, fees 0.99 EUR: -335.99 EUR; operation: ${purchase.id}`,
    );
    expect(text).toContain(
      `- 2026-10-20, dividend of Emerging Markets ETF (XX0000000010), tax withheld 0.50 EUR: 4.12 EUR, "DIVIDENDE EMERGING"; operation: ${dividend.id}`,
    );
    expect(text).toContain(
      `- 2026-10-12, deposit: 1,000.00 EUR, "SEPA TRF FROM CURRENT", paired as a transfer; operation: ${deposit.id}`,
    );
    expect(text).not.toContain("More operations remain");
  });

  test("pages an account's operations, the next call written in the result", async () => {
    const many = Array.from({ length: 25 }, (_, index) =>
      operation({ bookedOn: `2026-09-${String(index + 1).padStart(2, "0")}` }),
    );

    const call = await connect(fake({ operations: many }));
    const seen: Array<string> = [];
    let next: Arguments | undefined = { action: "show", account: "Northbank PEA", limit: 10 };
    let pages = 0;

    while (next !== undefined) {
      const { text, isError } = await call(next);

      expect(isError, text).toBe(false);
      seen.push(...handlesOf(text));
      pages += 1;
      next = callAfter(text, "More operations remain. Read them with: investments ");
    }

    expect(pages).toBe(3);
    expect(seen).toEqual(many.toSorted(newest).map((each) => each.id));
  });

  test("gives one position and its operations, by ISIN alone or with its account", async () => {
    const call = await connect();

    for (const account of [undefined, "Northbank PEA"]) {
      const { text, isError } = await call(
        account === undefined
          ? { action: "show", isin: "xx0000000002" }
          : { action: "show", account, isin: "XX0000000002" },
      );

      expect(isError, text).toBe(false);
      expect(text).toContain(
        "World Index ETF (XX0000000002) on Northbank PEA (Northbank), quoted in EUR.",
      );
      expect(text).toContain("At cost: 3.9791 units, average cost 112.0857 EUR, cost 445.99 EUR.");
      expect(handlesOf(text)).toEqual([purchase.id]);
    }
  });

  test("gives a sold-out position on its account, with nothing held", async () => {
    const { text, isError } = await (
      await connect()
    )({
      action: "show",
      account: "Northbank PEA",
      isin: "XX0000000028",
    });

    expect(isError, text).toBe(false);
    expect(text).toContain("Sold Fund (XX0000000028) on Northbank PEA (Northbank)");
    expect(text).toContain("Nothing held now");
    expect(handlesOf(text)).toEqual([soldOut.id]);
  });

  test("refuses what it cannot show, saying what to do", async () => {
    const call = await connect();

    expectRefusal(await call({ action: "show" }), "show needs account, isin or both");
    expectRefusal(
      await call({ action: "show", account: "Brokerage" }),
      'No account of the user\'s is named "Brokerage"',
    );
    expectRefusal(
      await call({ action: "show", account: "Current account" }),
      "Current account (Northbank) is not an investment account",
    );
    expectRefusal(
      await call({ action: "show", isin: "XX0000000003" }),
      '"XX0000000003" is not an ISIN',
    );
    expectRefusal(
      await call({ action: "show", isin: "XX0000000028" }),
      "No open position of the user's has the ISIN XX0000000028",
    );
    expectRefusal(
      await call({ action: "show", account: "Harbour Life", isin: "XX0000000002" }),
      "Harbour Life (Harbour) has no operation of XX0000000002",
    );
  });
});

/** A line of the PEA's, as the memory store keeps it. */
const peaLine = (bookedOn: string, amountMinor: number) => ({
  id: memoryId(),
  accountId: pea.id,
  bookedOn,
  valueOn: null,
  amountMinor,
  label: "",
  memo: null,
  counterpartyName: null,
});

/** The PEA's lines when it holds the World Index ETF alone: 500.00 EUR in, two purchases. */
const HELD: MemoryRows = {
  accounts: [pea, kept, life, current],
  lines: [
    peaLine("2025-09-01", 50_000),
    peaLine("2026-09-14", -11_000),
    peaLine("2026-10-14", -33_599),
  ],
};

/** What the PEA's returns read when it holds the World Index ETF alone: its deposit. */
const HELD_FLOWS: ReadonlyArray<AccountFlows> = [
  {
    accountId: pea.id,
    opening: { day: "2025-09-01", minor: 0 },
    contributions: [{ day: "2025-09-01", minor: 50_000 }],
    employer: [],
    otherMinor: 0,
    noted: null,
  },
  ...FLOWS.filter((each) => each.accountId !== pea.id),
];

/**
 * A client on the PEA holding the World Index ETF alone: 500.00 EUR in on 2025-09-01, 445.99 EUR of
 * it in the ETF, now worth 463.17 EUR, and 54.01 EUR of cash left. 517.18 EUR in all, 17.18 EUR of
 * gain over 448 days: (517.18 / 500)^(365 / 448) − 1 = 2.79% a year.
 */
const heldPea = () =>
  connect(fake({ positions: worldAt(FETCHED), flows: HELD_FLOWS }), writer, HELD);

describe("investments returns (#252)", () => {
  test("list gives each account's net contributions, gain and annualised return", async () => {
    const { text, isError } = await (await heldPea())({ action: "list" });

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "Net contributions 500.00 EUR (2025: 500.00 EUR); gain 17.18 EUR (3.44%): realised 0.00 EUR, latent 17.18 EUR; annualised return 2.79% a year, over 1 year and 3 months since 2025-09-01.",
    );
    expect(text).toContain(
      "Net invested 445.99 EUR; gain 17.18 EUR (3.85%): realised 0.00 EUR, latent 17.18 EUR; no annualised return: under a year, from 2026-09-14 to 2026-11-23.",
    );
    expect(text).toContain(
      'Over all investment accounts in EUR: net contributions 500.00 EUR; gain 17.18 EUR (3.44%): realised 0.00 EUR, latent 17.18 EUR; annualised return 2.79% a year. Left out: Old PEA (Northbank): it is kept by a noted balance and none is noted yet: accounts {"action":"note_balance","name":"…","balance":"…"} notes one.',
    );
    expect(text.length).toBeLessThan(RESULT_LIMIT);
  });

  test("list gives what the employer paid in apart, the gain over both (#530)", async () => {
    // The same 500.00 EUR in, 126.00 EUR of it paid by the employer.
    const flows = HELD_FLOWS.map((each) =>
      each.accountId === pea.id
        ? {
            ...each,
            contributions: [{ day: "2025-09-01", minor: 37_400 }],
            employer: [{ day: "2025-09-01", minor: 12_600 }],
          }
        : each,
    );

    const call = await connect(fake({ positions: worldAt(FETCHED), flows }), writer, HELD);
    const { text, isError } = await call({ action: "list" });

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "Net contributions 374.00 EUR (2025: 374.00 EUR) of the user's own; employer's contributions 126.00 EUR (the gain is over both); gain 17.18 EUR (3.44%):",
    );
    expect(text).toContain(
      "Over all investment accounts in EUR: net contributions 374.00 EUR of the user's own; employer's contributions 126.00 EUR (the gain is over both); gain 17.18 EUR (3.44%)",
    );
  });

  test("show gives an account's returns before its operations, and a position's", async () => {
    const call = await heldPea();
    const account = await call({ action: "show", account: "Northbank PEA" });
    const position = await call({ action: "show", isin: "XX0000000002" });

    expect(account.isError, account.text).toBe(false);
    expect(account.text).toMatch(
      /(^|\n)Net contributions 500\.00 EUR \(2025: 500\.00 EUR\); gain 17\.18 EUR .*\nBy month, newest first: .*\nOperations of /,
    );
    expect(position.isError, position.text).toBe(false);
    expect(position.text).toContain(
      "\nNet invested 445.99 EUR; gain 17.18 EUR (3.85%): realised 0.00 EUR, latent 17.18 EUR;",
    );
  });

  test("says why a gain is not told, and still gives the net contributions", async () => {
    const { text, isError } = await (await connect())({ action: "list" });

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "Net contributions 1,000.00 EUR (2026: 1,000.00 EUR); no gain nor return: the earlier operations of Emerging Markets ETF are missing.",
    );
    expect(text).toContain(
      "Net invested -90.00 EUR; no gain nor return: its earlier operations are missing.",
    );
    expect(text).toContain(
      'Net contributions 5,000.00 EUR (2026: 5,000.00 EUR); no gain nor return: it is kept by a noted balance and none is noted yet: accounts {"action":"note_balance","name":"…","balance":"…"} notes one.',
    );

    const unpriced = await connect(fake({ positions: worldAt({ none: "noSymbol" }) }));
    const listed = await unpriced({ action: "list" });

    expect(listed.text).toContain(
      "no gain nor return: its value is not known (no price for World Index ETF).",
    );
    expect(listed.text).toContain("Net invested 445.99 EUR; no gain nor return: it has no price.");
  });

  test("an account kept by its balance gives its figures as of its latest noted balance (#370)", async () => {
    // Old PEA: 5,000.00 EUR in when it opened on 2025-01-01, 5,500.00 EUR noted on 2026-01-01, a
    // transfer of 1,000.00 EUR after it not in that balance yet. 500.00 EUR of gain, 10.00% of what
    // came in, and 10.00% a year over those 365 days; its gain splits into no parts, nor does the
    // gain over all accounts once it is among them.
    const flows = HELD_FLOWS.map((each) =>
      each.accountId === kept.id
        ? {
            ...each,
            opening: { day: "2025-01-01", minor: 500_000 },
            contributions: [{ day: "2026-02-02", minor: 100_000 }],
            noted: { day: "2026-01-01", minor: 550_000 },
          }
        : each,
    );

    const call = await connect(fake({ positions: worldAt(FETCHED), flows }), writer, HELD);
    const { text, isError } = await call({ action: "list" });

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "Net contributions 5,000.00 EUR (2025: 5,000.00 EUR); gain 500.00 EUR (10.00%), not split into realised and latent; annualised return 10.00% a year, over 1 year since 2025-01-01; all as of the balance noted on 2026-01-01.",
    );
    expect(text).toContain(
      "Over all investment accounts in EUR: net contributions 5,500.00 EUR; gain 517.18 EUR (9.40%), not split into realised and latent;",
    );
  });
});

/**
 * The Old PEA, kept by its balance: 750.00 EUR in, three balances noted, the last 812.30 EUR on
 * 2026-11-20 (#399's example), and 250.00 EUR of it paid in between two of them.
 */
const KEPT_HISTORY: AccountHistoryRows = {
  accountId: kept.id,
  opening: { day: "2026-09-01", minor: 0 },
  contributions: [
    { day: "2026-09-01", minor: 50_000 },
    { day: "2026-10-15", minor: 25_000 },
  ],
  noted: [
    { day: "2026-09-30", minor: 51_200 },
    { day: "2026-10-31", minor: 77_400 },
    { day: "2026-11-20", minor: 81_230 },
  ],
  cash: [],
  held: [],
};

/** The same balances on the PEA, kept by its lines and holding nothing: its cash alone. */
const PEA_HISTORY: AccountHistoryRows = {
  accountId: pea.id,
  opening: { day: "2026-10-12", minor: 0 },
  contributions: [{ day: "2026-10-12", minor: 100_000 }],
  noted: [],
  cash: [{ day: "2026-10-12", minor: 100_000 }],
  held: [],
};

const withHistories = () =>
  connect(fake({ histories: [KEPT_HISTORY, PEA_HISTORY] }), reader, {
    ...ROWS,
    accounts: [{ ...kept, openingBalanceMinor: 0 }, pea, life, current],
  });

describe("investments as the screen says them (#511)", () => {
  test("an account's return says the period it is measured over, as the page does", async () => {
    const { text, isError } = await (await heldPea())({ action: "list" });

    expect(isError, text).toBe(false);
    // 448 days from 2025-09-01: 15 months to the nearest, 1 year and 3 months.
    expect(text).toContain(
      "annualised return 2.79% a year, over 1 year and 3 months since 2025-09-01.",
    );
  });

  test("each position says its share of the account's value once the value is known", async () => {
    const { text } = await (await heldPea())({ action: "list" });

    // 463.17 EUR of the 517.18 EUR the PEA is worth with its cash.
    expect(text).toContain("fetched, 89.56% of the account's value.");

    const unpriced = await connect(fake({ positions: worldAt({ none: "noSymbol" }) }));

    expect((await unpriced({ action: "list" })).text).not.toContain("of the account's value");
  });

  test("show counts an account's operations by month, newest first, as the page folds them", async () => {
    const { text, isError } = await (await heldPea())({ action: "show", account: "Northbank PEA" });

    expect(isError, text).toBe(false);
    expect(text).toContain(
      "By month, newest first: 2026-10: 3 operations, 1 dividend; 2026-09: 1 operation.",
    );
  });

  test("show reads one month's operations, the next call keeping the month", async () => {
    const call = await heldPea();

    const asked = { action: "show", account: "Northbank PEA", month: "2026-10", limit: 2 };
    const first = await call(asked);

    expect(first.isError, first.text).toBe(false);
    expect(first.text).toContain(
      "Operations of Northbank PEA (Northbank) in 2026-10, newest first: 2 of 3.",
    );

    const next = callAfter(first.text, "More operations remain. Read them with: investments ");

    expect(next).toMatchObject({ month: "2026-10" });

    const second = await call(next ?? {});

    expect(handlesOf(second.text)).toEqual([deposit.id]);
    expect(second.text).not.toContain("More operations remain");

    const september = await call({ ...asked, month: "2026-09" });

    expect(handlesOf(september.text)).toEqual([soldOut.id]);

    const august = await call({ ...asked, month: "2026-08" });

    expect(august.isError, august.text).toBe(false);
    expect(august.text).toContain("No operation of Northbank PEA (Northbank) in 2026-08.");
    expect(august.text).toContain("By month, newest first: 2026-10: ");
  });
});

describe("investments history (#399)", () => {
  test("gives an account's value over time and its net contributions, newest first", async () => {
    const call = await withHistories();
    const { text, isError } = await call({ action: "history", account: "Old PEA" });

    expect(isError, text).toBe(false);
    expect(text).toContain("Value over time and what was put in beneath it");
    expect(text).toContain("Kept by a noted balance");
    expect(text).toContain(
      [
        "- 2026-11-20: value 812.30 EUR, put in 750.00 EUR",
        "- 2026-10-31: value 774.00 EUR, put in 750.00 EUR",
        "- 2026-10-15: value 638.77 EUR, put in 750.00 EUR (value drawn between the days around it)",
        "- 2026-09-30: value 512.00 EUR, put in 500.00 EUR",
      ].join("\n"),
    );
    expect(text).not.toContain("Earlier days remain");
    expect(text.length).toBeLessThan(RESULT_LIMIT);
  });

  test("pages the days, the next call written in the result", async () => {
    const call = await withHistories();
    const first = await call({ action: "history", account: "Old PEA", limit: 3 });
    const next = callAfter(first.text, "Earlier days remain. Read them with: investments ");

    expect(next).toEqual({
      action: "history",
      account: "Old PEA",
      institution: "Northbank",
      limit: 3,
      after: "2026-10-15",
    });

    const second = await call(next ?? {});

    expect(second.isError, second.text).toBe(false);
    expect(second.text).toContain("- 2026-09-30: value 512.00 EUR");
    expect(second.text).not.toContain("2026-10-15");
  });

  test("history names what was put in for both the user and the employer, apart (#530)", async () => {
    // The same 500.00 EUR in, 126.00 EUR of it paid by the employer: the line counts both.
    const flows = HELD_FLOWS.map((each) =>
      each.accountId === pea.id
        ? {
            ...each,
            contributions: [{ day: "2025-09-01", minor: 37_400 }],
            employer: [{ day: "2025-09-01", minor: 12_600 }],
          }
        : each,
    );

    const call = await connect(
      fake({ positions: worldAt(FETCHED), flows, histories: [PEA_HISTORY] }),
      writer,
      HELD,
    );

    const account = await call({ action: "history", account: "Northbank PEA" });

    expect(account.isError, account.text).toBe(false);
    expect(account.text).toContain(
      "Put in is the user's own 374.00 EUR and the employer's 126.00 EUR, in all.",
    );
    expect(account.text).not.toContain("net contributions");

    const overall = await call({ action: "history" });

    expect(overall.text).toContain(
      "In EUR (put in is the user's own 374.00 EUR and the employer's 126.00 EUR, in all):",
    );
  });

  test("without an account, gives every account of a currency at once", async () => {
    const { text, isError } = await (await withHistories())({ action: "history" });

    expect(isError, text).toBe(false);
    expect(text).toContain("Over all investment accounts of each currency");
    expect(text).toContain(
      "In EUR:\n- 2026-11-23: value 1,812.30 EUR, put in 1,750.00 EUR\n- 2026-11-20:",
    );
  });

  test("says why an account has no value over time yet, and refuses a day it cannot read", async () => {
    const call = await withHistories();
    const none = await call({ action: "history", account: "Harbour Life" });

    expect(none.isError, none.text).toBe(false);
    expect(none.text).toContain("Harbour Life (Harbour) has no value told on any day yet");

    expectRefusal(
      await call({ action: "history", account: "Old PEA", after: "last week" }),
      "history's after is a day, YYYY-MM-DD",
    );
  });
});

/** `count` days in a row from `start`, each with a balance noted. */
function notedDays(start: string, count: number, minor: number) {
  return Array.from({ length: count }, (_, index) => ({
    day: new Date(Date.parse(`${start}T00:00:00Z`) + index * 86_400_000).toISOString().slice(0, 10),
    minor: minor + index,
  }));
}

/** One account kept by its balance per currency, noted `count` days in a row. */
function balancesIn(spans: ReadonlyArray<{ currency: string; count: number; minor: number }>) {
  const accounts = spans.map((span) =>
    account(`Broker ${span.currency}`, { mode: "balance", currency: span.currency }),
  );

  const histories = accounts.map((each, index): AccountHistoryRows => ({
    accountId: each.id,
    opening: { day: "2025-12-01", minor: 0 },
    contributions: [{ day: "2025-12-01", minor: 100_000 }],
    noted: notedDays("2025-12-01", spans[index]?.count ?? 0, spans[index]?.minor ?? 0),
    cash: [],
    held: [],
  }));

  return connect(fake({ histories }), reader, { ...ROWS, accounts });
}

/** The days each currency's section of an overall history shows, in order. */
function daysByCurrency(text: string): ReadonlyMap<string, ReadonlyArray<string>> {
  const days = new Map<string, Array<string>>();
  let currency = "";

  for (const line of text.split("\n")) {
    const section = /^In ([A-Z]{3}):$/.exec(line);
    const day = /^- (\d{4}-\d{2}-\d{2}):/.exec(line);

    if (section?.[1] !== undefined) {
      currency = section[1];
    } else if (day?.[1] !== undefined) {
      days.set(currency, [...(days.get(currency) ?? []), day[1]]);
    }
  }

  return days;
}

describe("investments history over several currencies (#399)", () => {
  test("pages each currency's days apart: none shown twice, none skipped", async () => {
    const call = await balancesIn([
      { currency: "EUR", count: 300, minor: 50_000 },
      { currency: "USD", count: 30, minor: 20_000 },
    ]);

    const seen = new Map<string, Array<string>>();
    let next: Arguments | undefined = { action: "history" };
    let pages = 0;

    while (next !== undefined && pages < 20) {
      const { text, isError } = await call(next);

      expect(isError, text).toBe(false);
      expect(text.length).toBeLessThan(RESULT_LIMIT);

      for (const [currency, days] of daysByCurrency(text)) {
        seen.set(currency, [...(seen.get(currency) ?? []), ...days]);
      }

      next = callAfter(text, "Earlier days remain. Read them with: investments ");
      pages += 1;
    }

    const eur = seen.get("EUR") ?? [];
    const usd = seen.get("USD") ?? [];

    expect(eur).toHaveLength(300);
    expect(new Set(eur).size).toBe(300);
    expect(eur).toEqual(eur.toSorted().toReversed());
    expect(usd).toHaveLength(30);
    expect(new Set(usd).size).toBe(30);
  });

  test("keeps a page of three currencies with large values under the result's limit", async () => {
    const call = await balancesIn(
      ["EUR", "USD", "CHF"].map((currency) => ({ currency, count: 300, minor: 99_999_999_999 })),
    );

    const { text, isError } = await call({ action: "history" });

    expect(isError, text).toBe(false);
    expect(text).toContain("Earlier days remain");
    expect(text.length).toBeLessThan(RESULT_LIMIT);
  });
});

/** What `list` says of a position with no price, and the way to one. */
const NO_VALUE = [
  [{ none: "fetchingOff" }, "No value: prices are not fetched on this installation"],
  [{ none: "noSymbol" }, "No value: the price source has no symbol for its ISIN"],
  [{ none: "otherCurrency", currency: "USD" }, "No value: the source quotes it in USD, not EUR"],
  [{ none: "fetchFailed" }, "No value: its last price fetch failed"],
  [{ none: "noPriceYet" }, "No value: no price fetched yet"],
] as const satisfies ReadonlyArray<readonly [PositionValue, string]>;

describe("investments values (#251)", () => {
  test("a position shows its value and the date of its price", async () => {
    const call = await connect();
    const listed = await call({ action: "list" });

    expect(listed.isError, listed.text).toBe(false);
    expect(listed.text).toContain(
      "- World Index ETF (XX0000000002): 3.9791 units, average cost 112.0857 EUR, cost 445.99 EUR. Value 463.17 EUR at 116.4 EUR on 2026-11-20, fetched.",
    );
    expect(listed.text).toContain(
      "- Emerging Markets ETF (XX0000000010): -1 units, cost 0.00 EUR; incomplete: more was sold than held, earlier operations are missing. No value: the price source has no symbol for its ISIN; a price entered by hand (enter_price) values it.",
    );
    expect(listed.text).toContain("No total value: no price for Emerging Markets ETF.");

    const shown = await call({ action: "show", isin: "XX0000000002" });

    expect(shown.isError, shown.text).toBe(false);
    expect(shown.text).toContain(
      "At cost: 3.9791 units, average cost 112.0857 EUR, cost 445.99 EUR.\nValue 463.17 EUR at 116.4 EUR on 2026-11-20, fetched.\n",
    );
  });

  test("says why a position has no value, and that a price entered by hand values it", async () => {
    for (const [value, says] of NO_VALUE) {
      const call = await connect(fake({ positions: worldAt(value) }));
      const { text, isError } = await call({ action: "list" });

      expect(isError, text).toBe(false);
      expect(text).toContain(`${says}; a price entered by hand (enter_price) values it.`);
      expect(text).toContain("No total value: no price for World Index ETF.");
    }
  });

  test("says a price entered by hand, a stale one, and the account's total", async () => {
    const byHand = worldAt({ ...FETCHED, day: "2026-11-02", origin: "entered", stale: true });
    const entered = await (await connect(fake({ positions: byHand })))({ action: "list" });

    expect(entered.text).toContain(
      "Value 463.17 EUR at 116.4 EUR on 2026-11-02, entered by hand, stale: over 5 days old, 31.66% of the account's value.",
    );
    // Every position valued in the account's currency: the positions' value, then with the cash.
    expect(entered.text).toContain("Positions' value 463.17 EUR; with cash, 1,463.17 EUR.");

    const inDollars = worldAt({
      ...FETCHED,
      value: { minor: 50_000, currency: "USD" },
      price: { value: "125.6567", currency: "USD" },
    });

    const dollars = await (await connect(fake({ positions: inDollars })))({ action: "list" });

    expect(dollars.text).toContain("No total value: World Index ETF valued in USD.");
  });
});

const ENTER_PRICE = {
  action: "enter_price",
  isin: "xx0000000010",
  day: "2026-11-23",
  unit_price: "48.20",
};

describe("investments prices entered by hand (#251)", () => {
  test("enters a price by hand and says the positions it values", async () => {
    const state = fake();
    const { text, isError } = await (await connect(state))(ENTER_PRICE);

    expect(isError, text).toBe(false);
    expect(state.prices).toEqual([
      { securityId: EMERGING.id, day: "2026-11-23", price: { value: "48.2", currency: "EUR" } },
    ]);
    expect(text).toContain(
      "Entered by hand: Emerging Markets ETF (XX0000000010) at 48.2 EUR on 2026-11-23.",
    );
    expect(text).toContain("- Northbank PEA (Northbank): -1 units, cost 0.00 EUR");
  });

  test("enters a price of a sold-out security named with its account", async () => {
    const state = fake();
    const call = await connect(state);

    const { text, isError } = await call({
      ...ENTER_PRICE,
      account: "Northbank PEA",
      isin: "XX0000000028",
    });

    expect(isError, text).toBe(false);
    expect(state.prices.map((each) => each.securityId)).toEqual([SOLD.id]);
    expect(text).toContain("Nothing held now: it values no open position.");
  });

  test("deletes a price entered by hand, and refuses one that is not there", async () => {
    const state = fake({
      prices: [
        { securityId: WORLD.id, day: "2026-11-20", price: { value: "116.4", currency: "EUR" } },
      ],
    });

    const call = await connect(state);
    const removal = { action: "delete_price", isin: "XX0000000002", day: "2026-11-20" };
    const { text, isError } = await call(removal);

    expect(isError, text).toBe(false);
    expect(state.prices).toEqual([]);
    expect(text).toContain(
      "Deleted the price entered by hand of World Index ETF (XX0000000002) on 2026-11-20: 116.4 EUR.",
    );

    expectRefusal(
      await call(removal),
      "No price of World Index ETF (XX0000000002) was entered by hand on 2026-11-20",
    );
  });

  test("refuses a price it cannot keep, saying what to do", async () => {
    const state = fake();
    const call = await connect(state);
    const future = await call({ ...ENTER_PRICE, day: "2026-11-24" });

    expectRefusal(future, "2026-11-24 is after today");
    expect(callAfter(future.text, "A valid call: investments ")).toMatchObject({
      day: TODAY,
    });
    expectRefusal(
      await call({ ...ENTER_PRICE, unit_price: "0" }),
      '"0" is no price Gousset keeps: a decimal above zero',
    );
    expectRefusal(
      await call({ ...ENTER_PRICE, isin: "XX0000000028" }),
      "No open position of the user's has the ISIN XX0000000028",
    );
    expectRefusal(
      await call({ ...ENTER_PRICE, isin: "XX0000000003" }),
      '"XX0000000003" is not an ISIN',
    );
    expectRefusal(
      await call({ action: "enter_price", isin: "XX0000000002", day: "2026-11-23" }),
      "enter_price needs isin, day and unit_price",
    );
    expect(state.prices).toEqual([]);
  });
});

describe("investments writes", () => {
  test("adds a purchase and says the position it makes", async () => {
    const state = fake();
    const call = await connect(state);
    const { text, isError } = await call(PURCHASE);

    expect(isError, text).toBe(false);

    const added = state.operations.at(-1);

    expect(added).toMatchObject({
      kind: "purchase",
      bookedOn: "2026-11-02",
      amount: euros(-17_079),
      fees: euros(99),
      quantity: "1.5",
      unitPrice: { value: "113.2" },
      security: WORLD,
      source: "manual",
    });
    expect(text).toContain("Added to Northbank PEA (Northbank):");
    expect(text).toContain(
      `- 2026-11-02, purchase of 1.5 World Index ETF (XX0000000002) at 113.2 EUR, fees 0.99 EUR: -170.79 EUR, entered by hand; operation: ${added?.id ?? ""}`,
    );
    expect(text).toContain(
      "World Index ETF now, at cost: 3.9791 units, average cost 112.0857 EUR, cost 445.99 EUR.",
    );
    expect(text).toContain(
      'Its operations: investments {"action":"show","account":"Northbank PEA","institution":"Northbank"}',
    );
  });

  test("adds a deposit the employer paid, said so (#530)", async () => {
    const state = fake();
    const call = await connect(state);

    const { text, isError } = await call({
      action: "add_operation",
      account: "Northbank PEA",
      kind: "deposit",
      day: "2026-11-02",
      amount: "126.00",
      paid_by: "employer",
    });

    expect(isError, text).toBe(false);
    expect(state.operations.at(-1)).toMatchObject({ kind: "deposit", paidByEmployer: true });
    expect(text).toContain("- 2026-11-02, deposit paid by the employer: 126.00 EUR");

    const purchase = await call({ ...PURCHASE, paid_by: "employer" });

    expect(purchase.isError).toBe(true);
    expect(purchase.text).toContain("Only a deposit is paid by the employer");
  });

  test("edits an operation, given whole again, on its account", async () => {
    const state = fake();
    const call = await connect(state);

    const { text, isError } = await call({
      ...PURCHASE,
      action: "edit_operation",
      operation: purchase.id,
      day: "2026-10-15",
      amount: "-336.99",
      quantity: "2.9791",
      unit_price: "112.7876",
    });

    expect(isError, text).toBe(false);
    expect(state.operations.find((each) => each.id === purchase.id)).toMatchObject({
      bookedOn: "2026-10-15",
      amount: euros(-33_699),
      unitPrice: { value: "112.7876" },
    });
    expect(text).toContain("Corrected on Northbank PEA (Northbank):");
    expect(text).toContain(
      `- 2026-10-15, purchase of 2.9791 World Index ETF (XX0000000002) at 112.7876 EUR, fees 0.99 EUR: -336.99 EUR; operation: ${purchase.id}`,
    );
  });

  test("deletes an operation and its cash line", async () => {
    const state = fake();
    const call = await connect(state);
    const { text, isError } = await call({ action: "delete_operation", operation: dividend.id });

    expect(isError, text).toBe(false);
    expect(state.operations.map((each) => each.id)).not.toContain(dividend.id);
    expect(text).toContain("Deleted, with its cash line, from Northbank PEA (Northbank):");
    expect(text).toContain("Emerging Markets ETF: nothing held now.");
    expect(text).toContain(`dividend of Emerging Markets ETF (XX0000000010)`);
  });

  test("refuses every write to a connection allowed to read only, saying how to get write", async () => {
    const state = fake();
    const call = await connect(state, reader);

    const writes: ReadonlyArray<Arguments> = [
      PURCHASE,
      { ...PURCHASE, action: "edit_operation", operation: purchase.id },
      { action: "delete_operation", operation: purchase.id },
      ENTER_PRICE,
      { action: "delete_price", isin: "XX0000000002", day: "2026-11-20" },
    ];

    for (const args of writes) {
      const { text, isError } = await call(args);

      expect(isError).toBe(true);
      expect(text).toContain("choose Read and write on Gousset's consent page");
    }

    expect(state.operations).toEqual(fake().operations);
    expect(state.prices).toEqual([]);
  });

  test("refuses a purchase of the wrong sign, with the call that fixes it", async () => {
    const answer = await (await connect())({ ...PURCHASE, amount: "170.79" });

    expectRefusal(answer, "A purchase takes money out of the account");
    expect(callAfter(answer.text, "A valid call: investments ")).toMatchObject({
      amount: "-170.79",
    });
  });

  test("refuses an invalid ISIN, saying what to do", async () => {
    const answer = await (await connect())({ ...PURCHASE, isin: "XX0000000003" });

    expectRefusal(answer, '"XX0000000003" is not an ISIN');
    expect(answer.text).toContain("check digit");
  });

  test("refuses a quantity of zero, a trade without its quantity, a deposit with a security", async () => {
    const call = await connect();

    expectRefusal(
      await call({ ...PURCHASE, quantity: "0" }),
      '"0" is no quantity or unit price Gousset keeps',
    );
    const { quantity: _quantity, unit_price: _price, ...withoutQuantity } = PURCHASE;

    expectRefusal(
      await call(withoutQuantity),
      "A purchase or a sale needs quantity and unit_price",
    );
    expectRefusal(
      await call({
        action: "add_operation",
        account: "Northbank PEA",
        kind: "deposit",
        day: "2026-11-02",
        amount: "500",
        isin: "XX0000000002",
      }),
      "A deposit or a withdrawal names no security",
    );
  });

  test("refuses an account kept by a noted balance, or no investment account", async () => {
    const call = await connect();

    expectRefusal(await call({ ...PURCHASE, account: "Old PEA" }), "kept by a noted balance");
    expectRefusal(
      await call({ ...PURCHASE, account: "Current account" }),
      "is not an investment account",
    );
  });

  test("refuses an operation handle the account does not have", async () => {
    const call = await connect();

    expectRefusal(
      await call({ action: "delete_operation", operation: idOf(999) }),
      "No operation of the user's has this handle",
    );
    expectRefusal(
      await call({ ...PURCHASE, action: "edit_operation", operation: idOf(999) }),
      "Northbank PEA (Northbank) has no operation with this handle",
    );
    expectRefusal(
      await call({ ...PURCHASE, action: "edit_operation" }),
      "edit_operation needs operation",
    );
  });
});

describe("the investments tool, its listing", () => {
  // #547: the detail is in the help, so the tool lists in what a call needs (docs/mcp.md, §6).
  test("lists under 4,000 characters, its description under 2,000", async () => {
    const { tools } = await (await connect(fake(), reader)).listTools();
    const tool = tools.find((each) => each.name === "investments");

    expect(JSON.stringify(tool).length).toBeLessThan(4000);
    expect(tool?.description?.length ?? 0).toBeGreaterThan(0);
    expect(tool?.description?.length ?? 0).toBeLessThan(2000);
  });
});
