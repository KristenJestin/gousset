import { exampleStatement } from "@gousset/fixture";
import fc from "fast-check";
import { Effect, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, test } from "vite-plus/test";

import type { AccountRecord } from "./account-store";
import { memoryAccountStore, memoryId } from "./account-store-memory";
import type { MemoryLine, MemoryRows } from "./account-store-memory";
import { AccountStore } from "./account-store";
import { ACCOUNT_CHOICES, AccountInput, choiceOf, storedAs } from "./account-values";
import type { AccountChoice } from "./account-values";
import { IbanTaken } from "./errors";
import { InstitutionNameRefused } from "./institutions/errors";
import {
  closeAccount,
  createAccount,
  editAccount,
  forgetIdentifier,
  listAccounts,
  noteBalance,
  removeBalance,
  reopenAccount,
  setCreditExpiry,
  showAccount,
} from "./accounts";

const TODAY = "2026-11-23";
const ADA = "ada";

/** Runs `effect` today, on a store of Ada's that holds `rows`. */
function inOrder<A, E>(rows: MemoryRows, effect: Effect.Effect<A, E, AccountStore>) {
  const layer = Layer.mergeAll(memoryAccountStore(new Map([[ADA, rows]])), TestClock.layer());

  return Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse(`${TODAY}T12:00:00Z`));

      return yield* effect;
    }).pipe(Effect.provide(layer)),
  );
}

function accountOf(
  name: string,
  choice: AccountChoice,
  change: Partial<AccountRecord> = {},
): AccountRecord {
  return {
    id: memoryId(),
    name,
    ...storedAs(choice),
    institution: "Riverside Bank",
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

const line = (
  accountId: string,
  bookedOn: string,
  amountMinor: number,
  label = "CB CORNER CAFE",
) => ({
  id: memoryId(),
  accountId,
  bookedOn,
  valueOn: null,
  amountMinor,
  label,
  memo: null,
  counterpartyName: null,
});

/** A transfer's side on an account kept by its balance, as pairing a line with it makes it. */
const transferSide = (accountId: string, bookedOn: string, amountMinor: number): MemoryLine => ({
  ...line(accountId, bookedOn, amountMinor, "TRANSFER WITH CURRENT"),
  source: "counterpart",
});

/** The invented PEA's three transfers (#397): 525.00 EUR paid in from 3 October 2025. */
const peaTransfers = (accountId: string) => [
  transferSide(accountId, "2025-10-03", 30_000),
  transferSide(accountId, "2026-02-05", 15_000),
  transferSide(accountId, "2026-05-07", 7500),
];

const input = (choice: AccountChoice, change: Partial<typeof AccountInput.Encoded> = {}) =>
  Schema.decodeUnknownSync(AccountInput)({
    name: "  Joint account  ",
    choice,
    currency: "EUR",
    mode: "lines",
    openingBalanceMinor: 0,
    ...change,
  });

describe("choices", () => {
  test("each choice is stored as its kind and envelope, and read back as itself", () => {
    for (const choice of ACCOUNT_CHOICES) {
      const { kind, envelope } = storedAs(choice);

      expect(choiceOf(kind, envelope)).toBe(choice);
    }

    expect(storedAs("pea")).toEqual({ kind: "investment", envelope: "pea" });
    expect(storedAs("life_insurance")).toEqual({ kind: "investment", envelope: "life_insurance" });
    expect(storedAs("securities")).toEqual({ kind: "investment", envelope: null });
    expect(storedAs("livret_a")).toEqual({ kind: "savings", envelope: "livret_a" });
  });
});

describe("listAccounts", () => {
  test("gives each group its accounts and totals per currency, the closed apart", async () => {
    const current = accountOf("Current account", "current", { openingBalanceMinor: 100_000 });
    const livret = accountOf("Livret A", "livret_a", { openingBalanceMinor: 1_250_000 });
    const meal = accountOf("MealCard", "benefit", { institution: "MealCard" });
    const brokerage = accountOf("Brokerage", "securities", { currency: "USD", mode: "balance" });

    const old = accountOf("Old savings", "savings", {
      closedOn: "2025-06-30",
      openingBalanceMinor: 99,
    });

    const rows: MemoryRows = {
      accounts: [current, livret, meal, brokerage, old],
      lines: [
        line(current.id, "2026-11-02", -2500),
        line(current.id, "2026-11-20", 250_000, "SALARY"),
        // Booked after today, and set aside as a near duplicate: neither counts.
        line(current.id, "2026-11-30", -9999),
        { ...line(current.id, "2026-11-21", -2500), state: "held" as const },
        line(meal.id, "2026-11-03", 18_000, "MEALCARD CREDIT"),
      ],
      balances: [
        { accountId: brokerage.id, day: "2026-10-31", minor: 520_000, source: "noted" },
        { accountId: brokerage.id, day: "2026-11-30", minor: 999_999, source: "noted" },
      ],
      imports: [
        { accountId: current.id, status: "done", periodTo: "2026-10-31" },
        { accountId: current.id, status: "done", periodTo: "2026-11-20" },
        { accountId: current.id, status: "failed", periodTo: "2026-11-22" },
      ],
    };

    const list = await inOrder(rows, listAccounts(ADA));

    expect(list.day).toBe(TODAY);
    expect(
      list.groups.map((group) => [group.group, group.accounts.map((each) => each.name)]),
    ).toEqual([
      ["available", ["Current account"]],
      ["restricted", ["MealCard"]],
      ["invested", ["Brokerage", "Livret A"]],
      ["owed", []],
    ]);

    const [available, restricted, invested, owed] = list.groups;

    expect(available?.accounts[0]?.balance).toEqual({ minor: 347_500, currency: "EUR" });
    expect(available?.accounts[0]?.statementsUntil).toEqual({ day: "2026-11-20", from: "import" });
    expect(restricted?.totals).toEqual([{ minor: 18_000, currency: "EUR" }]);
    // Kept by balance: the latest noted balance up to today.
    expect(invested?.totals).toEqual([
      { minor: 1_250_000, currency: "EUR" },
      { minor: 520_000, currency: "USD" },
    ]);
    expect(invested?.accounts[1]?.choice).toBe("livret_a");
    expect(owed?.totals).toEqual([]);
    expect(list.closed.map((each) => [each.name, each.closedOn])).toEqual([
      ["Old savings", "2025-06-30"],
    ]);
  });

  test("says when a statement balance is all that tells how far the statements go", async () => {
    const current = accountOf("Current account", "current");

    const list = await inOrder(
      {
        accounts: [current],
        balances: [{ accountId: current.id, day: "2026-10-31", minor: 0, source: "statement" }],
      },
      listAccounts(ADA),
    );

    expect(list.groups[0]?.accounts[0]?.statementsUntil).toEqual({
      day: "2026-10-31",
      from: "statement_balance",
    });
  });
});

type ShownLine = {
  readonly id: string;
  readonly bookedOn: string;
  readonly afterMinor: number;
};

/** Every line of an account's pages of `limit`, newest first, with the balance after each. */
const everyLine = (accountId: string, limit: number) =>
  Effect.gen(function* () {
    const shown: Array<ShownLine> = [];
    let before: string | undefined;

    for (let pages = 0; pages < 100; pages += 1) {
      const detail = yield* showAccount(ADA, accountId, { limit, before });

      shown.push(
        ...detail.lines.map((each) => ({
          id: each.id,
          bookedOn: each.bookedOn,
          afterMinor: each.balanceAfter?.minor ?? 0,
        })),
      );

      if (detail.olderBefore === null) {
        return shown;
      }

      before = detail.olderBefore;
    }

    return shown;
  });

describe("showAccount", () => {
  const current = accountOf("Current account", "current", { openingBalanceMinor: 10_000 });

  const lines = [
    line(current.id, "2026-10-05", -1000),
    line(current.id, "2026-10-20", 5000, "SALARY"),
    line(current.id, "2026-11-02", -300),
    line(current.id, "2026-11-02", -200),
  ];

  const rows = (statementMinor: number): MemoryRows => ({
    accounts: [current],
    lines,
    balances: [
      { accountId: current.id, day: "2026-09-30", minor: 10_000, source: "statement" },
      { accountId: current.id, day: "2026-10-31", minor: statementMinor, source: "statement" },
    ],
  });

  const show = (statementMinor: number, view = {}) =>
    inOrder(rows(statementMinor), showAccount(ADA, current.id, view));

  test("gives the balance today and the lines newest first, each with the balance after it", async () => {
    const detail = await show(14_000);

    expect(detail.balance).toEqual({ minor: 13_500, currency: "EUR" });
    expect(
      detail.lines.map((each) => [each.bookedOn, each.amount.minor, each.balanceAfter?.minor]),
    ).toEqual([
      ["2026-11-02", -200, 13_500],
      ["2026-11-02", -300, 13_700],
      ["2026-10-20", 5000, 14_000],
      ["2026-10-05", -1000, 9000],
    ]);
    expect(detail.olderBefore).toBeNull();
  });

  test("never lists a line booked after today: the newest shown agrees with the balance", async () => {
    const future = line(current.id, "2026-11-30", 777, "AFTER TODAY");

    const detail = await inOrder(
      { accounts: [current], lines: [...lines, future] },
      showAccount(ADA, current.id),
    );

    expect(detail.lines.map((each) => each.bookedOn)).toEqual([
      "2026-11-02",
      "2026-11-02",
      "2026-10-20",
      "2026-10-05",
    ]);
    expect(detail.lines[0]?.balanceAfter).toEqual(detail.balance);
  });

  test("reads older lines from where a page stopped", async () => {
    const first = await show(14_000, { limit: 2 });

    expect(first.lines.map((each) => each.balanceAfter?.minor)).toEqual([13_500, 13_700]);
    expect(first.olderBefore).toBe(first.lines[1]?.id);

    const second = await show(14_000, { limit: 2, before: first.olderBefore ?? "" });

    expect(second.lines.map((each) => each.balanceAfter?.minor)).toEqual([14_000, 9000]);
    expect(second.olderBefore).toBeNull();
  });

  // #212: a statement with no time of day lists a debit before the credit that funded it.
  test("puts a day's credits before its debits, so the day's balance never dips below zero", async () => {
    const opened = accountOf("Current account", "current");

    const detail = await inOrder(
      {
        accounts: [opened],
        lines: [
          line(opened.id, "2026-03-12", -15_000, "PLAN TRANSFER"),
          line(opened.id, "2026-03-12", 18_000, "INSTANT TRANSFER FROM MY BANK"),
        ],
      },
      showAccount(ADA, opened.id),
    );

    expect(detail.lines.map((each) => [each.amount.minor, each.balanceAfter?.minor])).toEqual([
      [-15_000, 3000],
      [18_000, 18_000],
    ]);
  });

  test("pages give each line once, a day's credits first, no balance lower than the day's ends", async () => {
    // Few days, so that many lines share one.
    const anyLine = fc.record({
      day: fc.constantFrom("2026-11-01", "2026-11-02", "2026-11-03"),
      amountMinor: fc.integer({ min: -5000, max: 5000 }),
    });

    await fc.assert(
      fc.asyncProperty(
        fc.array(anyLine, { maxLength: 30 }),
        fc.integer({ min: 1, max: 7 }),
        fc.integer({ min: -10_000, max: 10_000 }),
        async (drawn, limit, openingBalanceMinor) => {
          const account = accountOf("Current account", "current", { openingBalanceMinor });
          const lines = drawn.map((each) => line(account.id, each.day, each.amountMinor));
          const shown = await inOrder({ accounts: [account], lines }, everyLine(account.id, limit));

          const oldestFirst = lines.toSorted(
            (a, b) =>
              a.bookedOn.localeCompare(b.bookedOn) ||
              Number(a.amountMinor < 0) - Number(b.amountMinor < 0) ||
              a.id.localeCompare(b.id),
          );

          let running = openingBalanceMinor;

          const expected = oldestFirst.map((each) => {
            running += each.amountMinor;

            return { id: each.id, afterMinor: running };
          });

          const replayed = shown.toReversed();

          expect(replayed.map(({ id, afterMinor }) => ({ id, afterMinor }))).toEqual(expected);

          // Inside a day, no balance is lower than both the one before the day and its end's.
          let before = openingBalanceMinor;

          for (const [index, each] of replayed.entries()) {
            const end = replayed.findLast((other) => other.bookedOn === each.bookedOn);

            expect(each.afterMinor).toBeGreaterThanOrEqual(Math.min(before, end?.afterMinor ?? 0));

            if (replayed[index + 1]?.bookedOn !== each.bookedOn) {
              before = each.afterMinor;
            }
          }
        },
      ),
    );
  });

  test("agrees with the statement when the app counts the same at the end of its day", async () => {
    const { check } = await show(14_000);

    expect(check).toEqual({
      day: "2026-10-31",
      statement: { minor: 14_000, currency: "EUR" },
      app: { minor: 14_000, currency: "EUR" },
      difference: { minor: 0, currency: "EUR" },
      agrees: true,
      earlierMismatches: [],
    });
  });

  test("gives the difference when the statement says otherwise", async () => {
    const { check } = await show(14_750);

    expect(check?.agrees).toBe(false);
    expect(check?.difference).toEqual({ minor: -750, currency: "EUR" });
  });

  test("has no check without a statement balance", async () => {
    const detail = await inOrder({ accounts: [current], lines }, showAccount(ADA, current.id));

    expect(detail.check).toBeNull();
  });

  test("surfaces an earlier statement balance that disagrees, even once the latest agrees", async () => {
    const rowsWithEarlierMismatch: MemoryRows = {
      accounts: [current],
      lines,
      balances: [
        // The app counts 9000 at the end of 2026-10-05 (opening 10,000 minus the 1000 line): the
        // bank said 8800, a difference the latest (agreeing) statement does not show.
        { accountId: current.id, day: "2026-10-05", minor: 8800, source: "statement" },
        { accountId: current.id, day: "2026-10-31", minor: 14_000, source: "statement" },
      ],
    };

    const { check } = await inOrder(rowsWithEarlierMismatch, showAccount(ADA, current.id));

    expect(check?.agrees).toBe(true);
    expect(check?.earlierMismatches).toEqual([
      {
        day: "2026-10-05",
        statement: { minor: 8800, currency: "EUR" },
        app: { minor: 9000, currency: "EUR" },
        difference: { minor: 200, currency: "EUR" },
      },
    ]);
  });

  test("leaves out a statement balance of zero the account contradicts, as an older import kept it", async () => {
    const withEmptyBalances: MemoryRows = {
      accounts: [current],
      lines,
      balances: [
        // The app counts 9000 at the end of 2026-10-05: a 0.00 that day looks empty. The latest,
        // 0.00 on 2026-10-31 while the app counts 14,000, too: the one before it is the check's.
        { accountId: current.id, day: "2026-10-05", minor: 0, source: "statement" },
        { accountId: current.id, day: "2026-10-20", minor: 14_000, source: "statement" },
        { accountId: current.id, day: "2026-10-31", minor: 0, source: "statement" },
      ],
    };

    const { check } = await inOrder(withEmptyBalances, showAccount(ADA, current.id));

    expect(check).toEqual({
      day: "2026-10-20",
      statement: { minor: 14_000, currency: "EUR" },
      app: { minor: 14_000, currency: "EUR" },
      difference: { minor: 0, currency: "EUR" },
      agrees: true,
      earlierMismatches: [],
    });
  });

  test("keeps a statement balance of zero the account agrees with", async () => {
    const empty = accountOf("Emptied", "current", { openingBalanceMinor: 0 });

    const { check } = await inOrder(
      {
        accounts: [empty],
        lines: [line(empty.id, "2026-10-02", 5000), line(empty.id, "2026-10-20", -5000)],
        balances: [{ accountId: empty.id, day: "2026-10-31", minor: 0, source: "statement" }],
      },
      showAccount(ADA, empty.id),
    );

    expect(check).toMatchObject({ day: "2026-10-31", agrees: true });
  });

  test("gives the current month's counted money in and out, from the 1st to today", async () => {
    const spending = accountOf("Spending", "current");

    const detail = await inOrder(
      {
        accounts: [spending],
        lines: [
          // Last month: out of the range.
          line(spending.id, "2026-10-31", 9999),
          line(spending.id, "2026-11-01", 2000, "SALARY"),
          line(spending.id, "2026-11-10", -700),
          line(spending.id, "2026-11-23", -300),
          // After today: out of the range.
          line(spending.id, "2026-11-24", -1),
        ],
      },
      showAccount(ADA, spending.id),
    );

    expect(detail.monthIn).toEqual({ minor: 2000, currency: "EUR" });
    expect(detail.monthOut).toEqual({ minor: 1000, currency: "EUR" });
  });

  // #509, decision 3: the account's chart is its last 12 months.
  test("gives the balance at the end of every day of the last 365 by default", async () => {
    const { daily } = await show(14_000);

    expect(daily.from).toBe("2025-11-24");
    expect(daily.to).toBe(TODAY);
    expect(daily.balances).toHaveLength(365);
    expect(daily.balances[0]).toEqual({ day: "2025-11-24", minor: 10_000 });
    expect(daily.balances.find((each) => each.day === "2026-10-05")?.minor).toBe(9000);
    expect(daily.balances.find((each) => each.day === "2026-10-31")?.minor).toBe(14_000);
    expect(daily.balances.at(-1)).toEqual({ day: TODAY, minor: 13_500 });
  });

  const refused = (view: { from: string; to: string }) =>
    inOrder(rows(0), Effect.flip(showAccount(ADA, current.id, view)));

  test("refuses days that run backwards or cover more than a chart does", async () => {
    expect((await refused({ from: "2026-11-02", to: "2026-11-01" }))._tag).toBe("DayRangeRefused");
    expect((await refused({ from: "2025-01-01", to: "2026-11-01" }))._tag).toBe("DayRangeRefused");
  });

  test("refuses an account the user does not have", async () => {
    const error = await inOrder(rows(0), Effect.flip(showAccount(ADA, memoryId())));

    expect(error._tag).toBe("AccountNotFound");
  });

  test("an account kept by its balance gives no balance after a line", async () => {
    const kept = { ...current, mode: "balance" as const };

    const detail = await inOrder(
      {
        accounts: [kept],
        lines,
        balances: [{ accountId: kept.id, day: "2026-11-01", minor: 42_000, source: "noted" }],
      },
      showAccount(ADA, kept.id),
    );

    expect(detail.balance.minor).toBe(42_000);
    expect(detail.lines.every((each) => each.balanceAfter === null)).toBe(true);
    expect(detail.daily.balances.find((each) => each.day === "2026-10-31")?.minor).toBe(10_000);
    expect(detail.daily.balances.at(-1)?.minor).toBe(42_000);
  });
});

// The 1.0 account page (#509; docs/prototypes/1.0/02-account.html): a first block per kind, and
// lines folded by month.
describe("showAccount: a first block per kind (#509)", () => {
  test("counts the lines of each month and their sum, newest first, up to today", async () => {
    const current = accountOf("Current account", "current");

    const detail = await inOrder(
      {
        accounts: [current],
        lines: [
          line(current.id, "2026-09-30", -1000),
          line(current.id, "2026-11-02", 291_100, "SALARY"),
          line(current.id, "2026-11-05", -69_000, "RENT"),
          line(current.id, "2026-11-06", -4509),
          line(current.id, "2026-11-30", -999, "AFTER TODAY"),
        ],
      },
      showAccount(ADA, current.id),
    );

    expect(detail.months).toEqual([
      { month: "2026-11", lines: 3, net: { minor: 217_591, currency: "EUR" } },
      { month: "2026-09", lines: 1, net: { minor: -1000, currency: "EUR" } },
    ]);
  });

  test("a card says what will be debited, the purchases since its last debit and its debits", async () => {
    const current = accountOf("Current account", "current");

    const card = accountOf("Deferred card", "card", {
      openingBalanceMinor: -49_873,
      settlesIntoAccountId: current.id,
    });

    // Its debits are transfers in from the current account; a refund is a line of its own.
    const debit = (bookedOn: string, amountMinor: number) => ({
      ...line(card.id, bookedOn, amountMinor, "DEBIT CARD"),
      otherSideAccountId: current.id,
    });

    const detail = await inOrder(
      {
        accounts: [current, card],
        lines: [
          debit("2026-09-30", 49_873),
          line(card.id, "2026-10-12", -44_035),
          debit("2026-10-31", 44_035),
          line(card.id, "2026-11-03", -4280),
          line(card.id, "2026-11-05", 1000, "REFUND CORNER CAFE"),
          line(card.id, "2026-11-20", -2491),
        ],
      },
      showAccount(ADA, card.id),
    );

    expect(detail.card).toEqual({
      toBeDebited: { minor: 5771, currency: "EUR" },
      purchases: 2,
      since: "2026-11-01",
      month: { minor: -5771, currency: "EUR" },
      debits: [
        { day: "2026-10-31", amount: { minor: 44_035, currency: "EUR" } },
        { day: "2026-09-30", amount: { minor: 49_873, currency: "EUR" } },
      ],
    });
  });

  test("reads no line with a limit of 0, its months still counted (the page reads its folds)", async () => {
    const current = accountOf("Current account", "current");

    const detail = await inOrder(
      {
        accounts: [current],
        lines: [line(current.id, "2026-11-02", 291_100, "SALARY")],
      },
      showAccount(ADA, current.id, { limit: 0 }),
    );

    expect(detail.lines).toEqual([]);
    expect(detail.olderBefore).toBeNull();
    expect(detail.balance.minor).toBe(291_100);
    expect(detail.months).toEqual([
      { month: "2026-11", lines: 1, net: { minor: 291_100, currency: "EUR" } },
    ]);
  });

  test("only a card has debits", async () => {
    const current = accountOf("Current account", "current");

    const detail = await inOrder({ accounts: [current], lines: [] }, showAccount(ADA, current.id));

    expect(detail.card).toBeNull();
    expect(detail.closing).toBeNull();
  });

  test("a closed account says where its money went, a transfer booked after it closed included", async () => {
    const current = accountOf("Current account", "current");

    const closed = accountOf("Old savings", "savings", {
      openingBalanceMinor: 20_000,
      closedOn: "2026-11-07",
    });

    const detail = await inOrder(
      {
        accounts: [current, closed],
        lines: [
          line(closed.id, "2021-03-02", 50_000, "TRANSFER IN"),
          line(closed.id, "2026-10-20", 50_000, "TRANSFER IN"),
          {
            ...line(closed.id, "2026-11-09", -120_000, "CLOTURE LIVRET"),
            otherSideAccountId: current.id,
          },
        ],
      },
      showAccount(ADA, closed.id),
    );

    expect(detail.closing).toEqual({
      left: { minor: 0, currency: "EUR" },
      out: {
        day: "2026-11-09",
        amount: { minor: 120_000, currency: "EUR" },
        to: { id: current.id, name: "Current account" },
      },
      lines: 3,
      first: "2021-03-02",
      last: "2026-11-09",
    });
  });

  test("a closed account kept by its balance leaves on it its last balance noted", async () => {
    const closed = accountOf("Old savings", "savings", {
      mode: "balance",
      closedOn: "2026-11-07",
    });

    const detail = await inOrder(
      {
        accounts: [closed],
        balances: [{ accountId: closed.id, day: "2026-11-01", minor: 42_000, source: "noted" }],
      },
      showAccount(ADA, closed.id),
    );

    expect(detail.closing).toMatchObject({ left: { minor: 42_000, currency: "EUR" }, out: null });
  });
});

describe("writes", () => {
  test("creates an account of every choice, trimmed, shown in its group", async () => {
    for (const choice of ACCOUNT_CHOICES) {
      const current = accountOf("Current account", "current");

      const list = await inOrder(
        { accounts: [current] },
        Effect.gen(function* () {
          yield* createAccount(
            ADA,
            input(choice, choice === "card" ? { settlesIntoAccountId: current.id } : {}),
          );

          return yield* listAccounts(ADA);
        }),
      );

      const created = list.groups
        .flatMap((group) => group.accounts.map((each) => ({ ...each, listedIn: group.group })))
        .find((each) => each.name === "Joint account");

      expect(created?.choice, choice).toBe(choice);
      expect(created?.listedIn, choice).toBe(created?.group);
    }
  });

  test("a card needs one of the user's open current accounts, and only a card has one", async () => {
    const current = accountOf("Current account", "current");
    const closed = accountOf("Old current account", "current", { closedOn: "2025-01-31" });
    const savings = accountOf("Savings", "savings");
    const accounts = [current, closed, savings];

    const reason = (given: ReturnType<typeof input>) =>
      inOrder(
        { accounts },
        createAccount(ADA, given).pipe(
          Effect.map(() => "created"),
          Effect.catchTag("SettlementRefused", (refused) => Effect.succeed(refused.reason)),
        ),
      );

    expect(await reason(input("card"))).toBe("required");
    expect(await reason(input("card", { settlesIntoAccountId: closed.id }))).toBe(
      "not_open_current",
    );
    expect(await reason(input("card", { settlesIntoAccountId: savings.id }))).toBe(
      "not_open_current",
    );
    expect(await reason(input("card", { settlesIntoAccountId: memoryId() }))).toBe(
      "not_open_current",
    );
    expect(await reason(input("current", { settlesIntoAccountId: current.id }))).toBe(
      "only_a_card",
    );
  });

  test("an account's currency is fixed once it has a line", async () => {
    const empty = accountOf("Empty", "current");
    const used = accountOf("Used", "current");

    const outcome = (accountId: string) =>
      inOrder(
        { accounts: [empty, used], lines: [line(used.id, "2026-11-01", -100)] },
        editAccount(ADA, accountId, input("current", { currency: "USD" })).pipe(
          Effect.match({
            onSuccess: (account) => account.currency,
            onFailure: (error) => error._tag,
          }),
        ),
      );

    expect(await outcome(empty.id)).toBe("USD");
    expect(await outcome(used.id)).toBe("CurrencyLocked");
  });

  test("closes an account on a day, out of the totals, and reopens it", async () => {
    const current = accountOf("Current account", "current", { openingBalanceMinor: 500 });

    const outcome = await inOrder(
      { accounts: [current] },
      Effect.gen(function* () {
        yield* closeAccount(ADA, current.id, "2026-11-01");

        const closed = yield* listAccounts(ADA);
        const twice = yield* Effect.flip(closeAccount(ADA, current.id, "2026-11-02"));

        yield* reopenAccount(ADA, current.id);

        const reopened = yield* listAccounts(ADA);
        const again = yield* Effect.flip(reopenAccount(ADA, current.id));

        return { closed, twice, reopened, again };
      }),
    );

    expect(outcome.closed.groups[0]?.totals).toEqual([]);
    expect(outcome.closed.closed[0]?.closedOn).toBe("2026-11-01");
    expect(outcome.twice._tag).toBe("AccountAlreadyClosed");
    expect(outcome.reopened.groups[0]?.totals).toEqual([{ minor: 500, currency: "EUR" }]);
    expect(outcome.again._tag).toBe("AccountNotClosed");
  });

  test("notes one balance a day on an account kept by its balance, and only there", async () => {
    const loan = accountOf("Mortgage", "loan", {
      mode: "balance",
      openingBalanceMinor: -9_000_000,
    });

    const current = accountOf("Current account", "current");

    const outcome = await inOrder(
      { accounts: [loan, current] },
      Effect.gen(function* () {
        const first = yield* noteBalance(ADA, loan.id, "2026-10-31", -8_950_000);
        const byLines = yield* Effect.flip(noteBalance(ADA, current.id, "2026-10-31", 0));
        const list = yield* listAccounts(ADA);

        return { first, byLines, list };
      }),
    );

    expect(outcome.first).toEqual({ day: "2026-10-31", minor: -8_950_000, replacedMinor: null });
    expect(outcome.byLines._tag).toBe("AccountKeptByLines");
    expect(outcome.list.groups[3]?.totals).toEqual([{ minor: -8_950_000, currency: "EUR" }]);
  });

  test("a second balance on a noted day replaces it, and a noted balance can be removed", async () => {
    const book = accountOf("Savings book", "savings", {
      mode: "balance",
      openingBalanceMinor: 200_000,
    });

    const outcome = await inOrder(
      { accounts: [book] },
      Effect.gen(function* () {
        yield* noteBalance(ADA, book.id, "2026-06-30", 0);
        yield* noteBalance(ADA, book.id, "2026-10-31", 171_000);

        const corrected = yield* noteBalance(ADA, book.id, "2026-06-30", 170_000);
        const afterCorrection = yield* listAccounts(ADA);
        const removed = yield* removeBalance(ADA, book.id, "2026-10-31");
        const again = yield* Effect.flip(removeBalance(ADA, book.id, "2026-10-31"));
        const afterRemoval = yield* listAccounts(ADA);

        return { corrected, afterCorrection, removed, again, afterRemoval };
      }),
    );

    expect(outcome.corrected).toEqual({ day: "2026-06-30", minor: 170_000, replacedMinor: 0 });
    expect(outcome.afterCorrection.groups[2]?.accounts[0]?.balance.minor).toBe(171_000);
    expect(outcome.removed).toEqual({ day: "2026-10-31", minor: 171_000 });
    expect(outcome.again._tag).toBe("BalanceNotNoted");
    expect(outcome.afterRemoval.groups[2]?.accounts[0]?.balance.minor).toBe(170_000);
  });

  test("the account's page reads every noted balance, one noted after today too", async () => {
    const book = accountOf("Savings book", "savings", { mode: "balance" });

    const detail = await inOrder(
      {
        accounts: [book],
        balances: [
          { accountId: book.id, day: "2026-12-31", minor: 3000, source: "noted" },
          { accountId: book.id, day: "2026-10-31", minor: 2000, source: "noted" },
          { accountId: book.id, day: "2026-11-01", minor: 9999, source: "statement" },
        ],
      },
      showAccount(ADA, book.id),
    );

    // Today is 2026-11-23: the balance is October's, and the dialog still knows December's.
    expect(detail.balance.minor).toBe(2000);
    expect(detail.noted).toEqual([
      { day: "2026-10-31", minor: 2000 },
      { day: "2026-12-31", minor: 3000 },
    ]);
  });

  test("refuses to remove a balance from an account kept by its lines, or an unknown one", async () => {
    const current = accountOf("Current account", "current");

    const outcome = await inOrder(
      { accounts: [current] },
      Effect.gen(function* () {
        const byLines = yield* Effect.flip(removeBalance(ADA, current.id, "2026-10-31"));
        const unknown = yield* Effect.flip(removeBalance(ADA, memoryId(), "2026-10-31"));

        return { byLines, unknown };
      }),
    );

    expect(outcome.byLines._tag).toBe("AccountKeptByLines");
    expect(outcome.unknown._tag).toBe("AccountNotFound");
  });

  test("an investment account kept by its lines removes the value of its cash it noted", async () => {
    const insurance = accountOf("Life insurance", "life_insurance");

    const outcome = await inOrder(
      { accounts: [insurance] },
      Effect.gen(function* () {
        yield* noteBalance(ADA, insurance.id, "2026-10-31", 120_000);

        const removed = yield* removeBalance(ADA, insurance.id, "2026-10-31");
        const again = yield* Effect.flip(removeBalance(ADA, insurance.id, "2026-10-31"));

        return { removed, again };
      }),
    );

    expect(outcome.removed).toEqual({ day: "2026-10-31", minor: 120_000 });
    expect(outcome.again._tag).toBe("BalanceNotNoted");
  });
});

const credit = (accountId: string, bookedOn: string, amountMinor: number, expiresOn: string) => ({
  ...line(accountId, bookedOn, amountMinor, "MEALCARD CREDIT"),
  expiresOn,
});

describe("benefit accounts", () => {
  test("a benefit account kept by its lines gives its credits left, in order of use, and what expires when", async () => {
    const meal = accountOf("MealCard", "benefit", { institution: "MealCard" });
    const older = credit(meal.id, "2026-01-05", 10_000, "2027-01-31");
    const newer = credit(meal.id, "2026-02-05", 10_000, "2026-12-31");

    const rows: MemoryRows = {
      accounts: [meal],
      lines: [older, newer, line(meal.id, "2026-02-10", -12_500, "CB GREENMARKET")],
    };

    const detail = await inOrder(rows, showAccount(ADA, meal.id));

    expect(detail.credits).toEqual({
      order: "oldest_first",
      open: [
        {
          lineId: newer.id,
          creditedOn: "2026-02-05",
          label: "MEALCARD CREDIT",
          amount: { minor: 10_000, currency: "EUR" },
          left: { minor: 7500, currency: "EUR" },
          expiresOn: "2026-12-31",
        },
      ],
      expiring: [{ day: "2026-12-31", amount: { minor: 7500, currency: "EUR" } }],
      uncovered: { minor: 0, currency: "EUR" },
    });
    expect(detail.lines.find((each) => each.id === newer.id)?.expiresOn).toBe("2026-12-31");

    const issuer = await inOrder(
      { ...rows, accounts: [{ ...meal, creditOrder: "expiring_first" }] },
      showAccount(ADA, meal.id),
    );

    expect(issuer.credits?.order).toBe("expiring_first");
    expect(issuer.credits?.open.map((each) => [each.creditedOn, each.left.minor])).toEqual([
      ["2026-01-05", 7500],
    ]);
  });

  test("never counts a credit booked after today", async () => {
    const meal = accountOf("MealCard", "benefit");

    const detail = await inOrder(
      { accounts: [meal], lines: [credit(meal.id, "2026-12-01", 5000, "2027-12-31")] },
      showAccount(ADA, meal.id),
    );

    expect(detail.credits?.open).toEqual([]);
  });

  test("no credits for a benefit account kept by its balance, nor for another kind", async () => {
    const kept = accountOf("Gift card", "benefit", { mode: "balance" });
    const current = accountOf("Current account", "current");
    const rows: MemoryRows = { accounts: [kept, current] };

    expect((await inOrder(rows, showAccount(ADA, kept.id))).credits).toBeNull();
    expect((await inOrder(rows, showAccount(ADA, current.id))).credits).toBeNull();
  });

  test("an account's page gives its order of use, even kept by its balance", async () => {
    const kept = accountOf("Gift card", "benefit", {
      mode: "balance",
      creditOrder: "expiring_first",
    });

    const detail = await inOrder({ accounts: [kept] }, showAccount(ADA, kept.id));

    expect(detail.account.creditOrder).toBe("expiring_first");
  });

  test("an account's page gives the envelope's values it keeps of its own, null for the rule's", async () => {
    const pea = accountOf("Ceiling PEA", "pea", {
      openedOn: "2026-02-03",
      contributionCapMinor: 12_000_000,
    });

    const livret = accountOf("Livret A", "livret_a", { openedOn: "2019-01-05" });
    const rows: MemoryRows = { accounts: [pea, livret] };
    const own = await inOrder(rows, showAccount(ADA, pea.id));
    const rule = await inOrder(rows, showAccount(ADA, livret.id));

    expect(own.account.envelopeOwn).toEqual({ capMinor: 12_000_000, keyDate: null });
    // The figures read the rule where nothing is kept: five years after the opening.
    expect(own.account.envelopeFigures?.keyDate).toBe("2031-02-03");
    expect(rule.account.envelopeOwn).toEqual({ capMinor: null, keyDate: null });
    expect(rule.account.envelopeFigures?.capMinor).toBe(2_295_000);
  });

  test("an account's credit order is oldest first unless given, and kept by an edit that leaves it out", async () => {
    const outcome = await inOrder(
      {},
      Effect.gen(function* () {
        const plain = yield* createAccount(ADA, input("benefit"));

        const issuer = yield* createAccount(
          ADA,
          input("benefit", { creditOrder: "expiring_first" }),
        );

        const kept = yield* editAccount(ADA, issuer.id, input("benefit", { name: "Renamed" }));

        const changed = yield* editAccount(
          ADA,
          issuer.id,
          input("benefit", { creditOrder: "oldest_first" }),
        );

        return { plain, issuer, kept, changed };
      }),
    );

    expect(outcome.plain.creditOrder).toBe("oldest_first");
    expect(outcome.issuer.creditOrder).toBe("expiring_first");
    expect(outcome.kept.creditOrder).toBe("expiring_first");
    expect(outcome.changed.creditOrder).toBe("oldest_first");
  });

  test("a top-up's days are 3 and its cap unknown unless given, and an edit that leaves them out keeps them", async () => {
    const outcome = await inOrder(
      {},
      Effect.gen(function* () {
        const plain = yield* createAccount(ADA, input("benefit"));

        const capped = yield* createAccount(
          ADA,
          input("benefit", { topUpDays: 1, topUpCapMinor: 2500 }),
        );

        const kept = yield* editAccount(ADA, capped.id, input("benefit", { name: "Renamed" }));
        const detail = yield* showAccount(ADA, kept.id);

        const cleared = yield* editAccount(
          ADA,
          capped.id,
          input("benefit", { topUpDays: 0, topUpCapMinor: null }),
        );

        return { plain, capped, kept, cleared, detail };
      }),
    );

    expect(outcome.plain).toMatchObject({ topUpDays: 3, topUpCapMinor: null });
    expect(outcome.capped).toMatchObject({ topUpDays: 1, topUpCapMinor: 2500 });
    expect(outcome.kept).toMatchObject({ topUpDays: 1, topUpCapMinor: 2500 });
    expect(outcome.cleared).toMatchObject({ topUpDays: 0, topUpCapMinor: null });
    expect(outcome.detail.account.topUpCap).toEqual({ minor: 2500, currency: "EUR" });
  });

  test("a loan's borrowed amount is unknown unless given, kept by an edit that leaves it out, none on another kind (#396)", async () => {
    const outcome = await inOrder(
      {},
      Effect.gen(function* () {
        const plain = yield* createAccount(ADA, input("loan", { mode: "balance" }));

        const entered = yield* createAccount(
          ADA,
          input("loan", { mode: "balance", borrowedMinor: 15_000_000 }),
        );

        const kept = yield* editAccount(
          ADA,
          entered.id,
          input("loan", { mode: "balance", name: "Home loan" }),
        );

        const detail = yield* showAccount(ADA, kept.id);
        const other = yield* createAccount(ADA, input("current", { borrowedMinor: 15_000_000 }));

        const cleared = yield* editAccount(
          ADA,
          entered.id,
          input("loan", { mode: "balance", borrowedMinor: null }),
        );

        return { plain, entered, kept, detail, other, cleared };
      }),
    );

    expect(outcome.plain.borrowedMinor).toBeNull();
    expect(outcome.entered.borrowedMinor).toBe(15_000_000);
    expect(outcome.kept.borrowedMinor).toBe(15_000_000);
    expect(outcome.detail.account.borrowed).toEqual({ minor: 15_000_000, currency: "EUR" });
    expect(outcome.other.borrowedMinor).toBeNull();
    expect(outcome.cleared.borrowedMinor).toBeNull();
    expect(() => input("loan", { borrowedMinor: 0 })).toThrow();
  });

  test("a top-up's days run 0 to 7, and a cap is more than nothing", () => {
    expect(() => input("benefit", { topUpDays: 8 })).toThrow();
    expect(() => input("benefit", { topUpDays: -1 })).toThrow();
    expect(() => input("benefit", { topUpCapMinor: 0 })).toThrow();
  });

  test("an issuer's other names are trimmed, and refused with a comma, too short or too many (#215)", () => {
    const trimmed = input("benefit", { issuerAliases: [" MealPass ", "Meal Pass"] });

    expect(trimmed.issuerAliases).toEqual(["MealPass", "Meal Pass"]);
    expect(() => input("benefit", { issuerAliases: ["Meal, Pass"] })).toThrow(/no comma/);
    expect(() => input("benefit", { issuerAliases: ["M P"] })).toThrow(/at least 3 letters/);

    expect(() =>
      input("benefit", {
        issuerAliases: Array.from({ length: 11 }, (_, index) => `Brand ${index}`),
      }),
    ).toThrow(/10 other names at most/);
  });

  test("an edit that leaves out the category keeps it, and null clears it", async () => {
    const card = accountOf("Gift card", "benefit", {
      mode: "balance",
      balanceCategoryId: "00000000-0000-7000-8000-00000000c001",
    });

    const outcome = await inOrder(
      { accounts: [card] },
      Effect.gen(function* () {
        const kept = yield* editAccount(
          ADA,
          card.id,
          input("benefit", { name: "Renamed", mode: "balance" }),
        );

        const cleared = yield* editAccount(
          ADA,
          card.id,
          input("benefit", { mode: "balance", balanceCategoryId: null }),
        );

        return { kept, cleared };
      }),
    );

    expect(outcome.kept.name).toBe("Renamed");
    expect(outcome.kept.balanceCategoryId).toBe("00000000-0000-7000-8000-00000000c001");
    expect(outcome.cleared.balanceCategoryId).toBeNull();
  });

  test("refuses a category for the movements of an investment account or a loan (#411)", async () => {
    const category = "00000000-0000-7000-8000-00000000c001";

    const reasonOf = (choice: AccountChoice) =>
      inOrder(
        {},
        createAccount(ADA, input(choice, { mode: "balance", balanceCategoryId: category })).pipe(
          Effect.map(() => "created"),
          Effect.catchTag("BalanceCategoryRefused", (refused) => Effect.succeed(refused.reason)),
        ),
      );

    expect(await reasonOf("pea")).toBe("value_account");
    expect(await reasonOf("securities")).toBe("value_account");
    expect(await reasonOf("loan")).toBe("value_account");
    // A savings account's movement is interest, an income: its category stays offered.
    expect(await reasonOf("savings")).toBe("unknown");
  });

  test("an investment account edited with no category, or none, keeps what it had or clears it", async () => {
    const category = "00000000-0000-7000-8000-00000000c001";
    const pea = accountOf("Index plan", "pea", { mode: "balance", balanceCategoryId: category });

    const outcome = await inOrder(
      { accounts: [pea] },
      Effect.gen(function* () {
        const kept = yield* editAccount(ADA, pea.id, input("pea", { mode: "balance" }));

        const cleared = yield* editAccount(
          ADA,
          pea.id,
          input("pea", { mode: "balance", balanceCategoryId: null }),
        );

        return { kept, cleared };
      }),
    );

    // Ignored on read, left in place until the user clears it (docs/data-model.md, "A change in value").
    expect(outcome.kept.balanceCategoryId).toBe(category);
    expect(outcome.cleared.balanceCategoryId).toBeNull();
  });

  test("moving money from the current account to a benefit account moves it from available to restricted", async () => {
    const current = accountOf("Current account", "current", { openingBalanceMinor: 100_000 });
    const meal = accountOf("MealCard", "benefit");
    const before = await inOrder({ accounts: [current, meal] }, listAccounts(ADA));

    const after = await inOrder(
      {
        accounts: [current, meal],
        lines: [
          line(current.id, "2026-11-10", -5000, "TRANSFER TO MEALCARD"),
          line(meal.id, "2026-11-10", 5000, "TOP-UP FROM CURRENT ACCOUNT"),
        ],
      },
      listAccounts(ADA),
    );

    const totals = (list: typeof before, group: string) =>
      list.groups.find((each) => each.group === group)?.totals[0]?.minor ?? 0;

    expect(totals(after, "available")).toBe(totals(before, "available") - 5000);
    expect(totals(after, "restricted")).toBe(totals(before, "restricted") + 5000);
  });

  describe("setCreditExpiry", () => {
    const meal = accountOf("MealCard", "benefit");
    const current = accountOf("Current account", "current");
    const topUp = line(meal.id, "2026-11-02", 18_000, "MEALCARD CREDIT");
    const payment = line(meal.id, "2026-11-05", -1200, "CB CORNER CAFE");

    const held = {
      ...line(meal.id, "2026-11-06", 18_000, "MEALCARD CREDIT"),
      state: "held" as const,
    };

    const salary = line(current.id, "2026-11-01", 250_000, "SALARY");
    const rows: MemoryRows = { accounts: [meal, current], lines: [topUp, payment, held, salary] };

    const outcome = (lineId: string, expiresOn: string | null, owner = ADA) =>
      inOrder(
        rows,
        setCreditExpiry(owner, lineId, expiresOn).pipe(
          Effect.match({
            onSuccess: (set) => set.expiresOn ?? "none",
            onFailure: (error) => error._tag,
          }),
        ),
      );

    test("sets a credit's expiry, shown on its line and among what expires, and takes it away", async () => {
      const shown = await inOrder(
        rows,
        Effect.gen(function* () {
          yield* setCreditExpiry(ADA, topUp.id, "2027-01-31");

          const set = yield* showAccount(ADA, meal.id);

          yield* setCreditExpiry(ADA, topUp.id, null);

          return { set, cleared: yield* showAccount(ADA, meal.id) };
        }),
      );

      expect(shown.set.lines.find((each) => each.id === topUp.id)?.expiresOn).toBe("2027-01-31");
      expect(shown.set.credits?.expiring).toEqual([
        { day: "2027-01-31", amount: { minor: 16_800, currency: "EUR" } },
      ]);
      expect(shown.cleared.credits?.expiring).toEqual([]);
    });

    test("an expiry may be the day credited, never before it", async () => {
      expect(await outcome(topUp.id, "2026-11-02")).toBe("2026-11-02");
      expect(await outcome(topUp.id, "2026-11-01")).toBe("ExpiryBeforeCredit");
    });

    test("refuses a line that is no credit of a benefit account", async () => {
      expect(await outcome(payment.id, "2027-01-31")).toBe("NotACredit");
      expect(await outcome(held.id, "2027-01-31")).toBe("NotACredit");
      expect(await outcome(salary.id, "2027-01-31")).toBe("NotACredit");
    });

    test("refuses a line the user does not have", async () => {
      expect(await outcome(memoryId(), "2027-01-31")).toBe("LineNotFound");
      expect(await outcome(topUp.id, "2027-01-31", "grace")).toBe("LineNotFound");
    });
  });
});

describe("envelopes kept by their balance (#397)", () => {
  test("a PEA kept by its balance counts its room from the transfers paired to it (#397)", async () => {
    const pea = accountOf("Northbank PEA", "pea", { mode: "balance", openedOn: "2025-10-03" });

    const rows: MemoryRows = {
      accounts: [pea],
      lines: peaTransfers(pea.id),
      balances: [{ accountId: pea.id, day: "2026-06-30", minor: 55_000, source: "noted" }],
    };

    const listed = (await inOrder(rows, listAccounts(ADA))).groups
      .flatMap((group) => group.accounts)
      .find((account) => account.id === pea.id);

    const shown = await inOrder(rows, showAccount(ADA, pea.id));

    for (const figures of [listed?.envelopeFigures, shown.account.envelopeFigures]) {
      expect(figures?.countedMinor).toBe(52_500);
      expect(figures?.roomMinor).toBe(14_947_500);
      // Opened the day of its first transfer: every deposit is there.
      expect(figures?.knownSince).toBeNull();
    }
  });

  test("the same PEA opened before its first paired transfer has at most that room, and why (#397)", async () => {
    const older = accountOf("Older PEA", "pea", { mode: "balance", openedOn: "2019-06-14" });
    const undated = accountOf("Undated PEA", "pea", { mode: "balance", openedOn: null });

    const rows: MemoryRows = {
      accounts: [older, undated],
      lines: [...peaTransfers(older.id), ...peaTransfers(undated.id)],
    };

    for (const pea of [older, undated]) {
      const figures = (await inOrder(rows, showAccount(ADA, pea.id))).account.envelopeFigures;

      // Its deposits before its first transfer may not be imported: the room is at most this.
      expect(figures?.roomMinor).toBe(14_947_500);
      expect(figures?.knownSince).toBe("2025-10-03");
    }
  });

  test("a PEA kept by its balance: a withdrawal gives no room back, money in paired to nothing is paid in (#397, #404)", async () => {
    const pea = accountOf("Withdrawn PEA", "pea", { mode: "balance", openedOn: "2025-10-03" });

    const rows: MemoryRows = {
      accounts: [pea],
      lines: [
        transferSide(pea.id, "2025-10-03", 30_000),
        transferSide(pea.id, "2026-03-10", -10_000),
        { ...line(pea.id, "2026-04-01", 2000, "ENTERED BY HAND"), source: "manual" },
        // After today: not paid in yet.
        transferSide(pea.id, "2026-12-15", 9000),
      ],
    };

    const figures = (await inOrder(rows, showAccount(ADA, pea.id))).account.envelopeFigures;

    expect(figures?.countedMinor).toBe(32_000);
    expect(figures?.roomMinor).toBe(14_968_000);
    expect(figures?.knownSince).toBeNull();
  });

  test("a PEA kept by its balance with no transfer paired to it still has its room unknown", async () => {
    const pea = accountOf("Bare PEA", "pea", { mode: "balance", openedOn: "2025-10-03" });

    const figures = (await inOrder({ accounts: [pea] }, showAccount(ADA, pea.id))).account
      .envelopeFigures;

    expect(figures?.countedMinor).toBeNull();
    expect(figures?.roomMinor).toBeNull();
    expect(figures?.knownSince).toBeNull();
  });
});

describe("envelopes kept by their lines (#404)", () => {
  test("the invented PEA kept by its lines counts one paid-in figure for its room and its net contributions (#404)", async () => {
    const pea = accountOf("Northbank PEA", "pea", { institution: "Northbank" });

    const rows: MemoryRows = {
      accounts: [pea],
      lines: [
        // Paired as a transfer from the current account.
        transferSide(pea.id, "2026-03-02", 50_000),
        // Imported from the PEA's own statement, paired to nothing: paid in all the same.
        line(pea.id, "2026-04-06", 20_000, "VERSEMENT"),
        // A charge paired to nothing is no contribution, nor gives room back.
        line(pea.id, "2026-05-04", -500, "FRAIS"),
      ],
    };

    const facts = await inOrder(
      rows,
      Effect.gen(function* () {
        const store = yield* AccountStore;

        return yield* store.facts(ADA, TODAY);
      }),
    );

    const figures = (await inOrder(rows, showAccount(ADA, pea.id))).account.envelopeFigures;

    expect(facts.find((each) => each.account.id === pea.id)?.contributions).toEqual({
      inMinor: 70_000,
      since: "2026-03-02",
    });
    expect(figures?.countedMinor).toBe(70_000);
    expect(figures?.roomMinor).toBe(14_930_000);
    expect(figures?.knownSince).toBeNull();
  });
});

describe("banks (#209)", () => {
  test("an account names its bank: the institution of that very name is reused, else one is made", async () => {
    const current = accountOf("Current account", "current");
    const livret = input("savings", { name: "Livret", institution: "  Riverside Bank " });
    const brokerage = input("securities", { name: "Brokerage", institution: "Harbor Broker" });
    // Only alike: a bank of its own, which the user merges by hand, never Gousset.
    const spare = input("current", { name: "Spare", institution: "riverside bank" });
    const cash = input("current", { name: "Cash" });

    const list = await inOrder(
      { accounts: [current] },
      Effect.gen(function* () {
        for (const each of [livret, brokerage, spare, cash]) {
          yield* createAccount(ADA, each);
        }

        return yield* listAccounts(ADA);
      }),
    );

    const all = list.groups.flatMap((group) => group.accounts);
    const named = (name: string) => all.find((each) => each.name === name);
    const riverside = named("Current account")?.institutionId ?? null;

    expect(riverside).not.toBeNull();
    expect(named("Livret")?.institution).toBe("Riverside Bank");
    expect(named("Livret")?.institutionId).toBe(riverside);
    expect(named("Brokerage")?.institution).toBe("Harbor Broker");
    expect(named("Brokerage")?.institutionId).not.toBe(riverside);
    expect(named("Brokerage")?.institutionLook).toEqual({ color: null, logo: null });
    expect(named("Spare")?.institution).toBe("riverside bank");
    expect(named("Spare")?.institutionId).not.toBe(riverside);
    expect(named("Cash")).toMatchObject({
      institution: null,
      institutionId: null,
      institutionLook: null,
    });
    expect(new Set(all.map((each) => each.institutionId)).size).toBe(4);
  });

  test("an edit moves an account to another bank by name, and a blank one takes its bank away", async () => {
    const current = accountOf("Current account", "current");
    const savings = accountOf("Savings", "savings", { institution: "Northbank" });
    const toNorthbank = input("current", { institution: "Northbank" });
    const toNone = input("current", { institution: "  " });

    const outcome = await inOrder(
      { accounts: [current, savings] },
      Effect.gen(function* () {
        const moved = yield* editAccount(ADA, current.id, toNorthbank);
        const together = yield* listAccounts(ADA);
        const removed = yield* editAccount(ADA, current.id, toNone);
        const apart = yield* listAccounts(ADA);

        return { moved, together, removed, apart };
      }),
    );

    const idsOf = (list: typeof outcome.together) =>
      list.groups.flatMap((group) => group.accounts.map((each) => each.institutionId));

    const banks = outcome.apart.byInstitution.map((group) => group.institution?.name ?? null);

    expect(outcome.moved.institution).toBe("Northbank");
    expect(new Set(idsOf(outcome.together)).size).toBe(1);
    expect(outcome.removed.institution).toBeNull();
    expect(idsOf(outcome.apart)).toContain(null);
    expect(banks).toEqual(["Northbank", null]);
  });

  test("a bank's name over 100 characters is kept when the user has that bank, and refused for a new one", async () => {
    // Copied as it was typed before #209, when a bank's name had no limit: 120 characters.
    const hills = " and Hills".repeat(7);
    const long = `Riverside Cooperative Bank of the Northern Valleys${hills}`;
    const current = accountOf("Current account", "current", { institution: long });
    const renamed = input("current", { name: "Everyday", institution: long });
    const longer = input("current", { name: "Everyday", institution: `${long} Two` });

    const outcome = await inOrder(
      { accounts: [current] },
      Effect.gen(function* () {
        const edited = yield* editAccount(ADA, current.id, renamed);
        const made = yield* createAccount(ADA, { ...renamed, name: "Spare" });
        const moved = yield* Effect.flip(editAccount(ADA, current.id, longer));
        const created = yield* Effect.flip(createAccount(ADA, { ...longer, name: "Spare" }));
        const list = yield* listAccounts(ADA);

        return { edited, made, moved, created, list };
      }),
    );

    const banks = outcome.list.byInstitution.map((group) => group.institution?.name ?? null);

    expect(long).toHaveLength(120);
    expect(outcome.edited).toMatchObject({ name: "Everyday", institution: long });
    expect(outcome.made.institution).toBe(long);
    expect(outcome.moved).toBeInstanceOf(InstitutionNameRefused);
    expect(outcome.moved).toMatchObject({ reason: "too_long" });
    expect(outcome.created).toBeInstanceOf(InstitutionNameRefused);
    expect(outcome.created).toMatchObject({ reason: "too_long" });
    // One bank still, the one the user had: nothing was made of the refused names.
    expect(banks).toEqual([long]);
  });

  test("the list groups the open accounts by bank, each with its look and its totals per currency", async () => {
    const harbor = memoryId();
    const current = accountOf("Current account", "current", { openingBalanceMinor: 100_000 });

    const mortgage = accountOf("Mortgage", "loan", {
      mode: "balance",
      openingBalanceMinor: -9_000_000,
    });

    const pea = accountOf("PEA", "pea", {
      institution: "Harbor Broker",
      openingBalanceMinor: 250_000,
    });

    const brokerage = accountOf("US brokerage", "securities", {
      institution: "Harbor Broker",
      currency: "USD",
      openingBalanceMinor: 1_000_000,
    });

    const cash = accountOf("Cash", "current", { institution: null, openingBalanceMinor: 4000 });

    const old = accountOf("Old savings", "savings", {
      institution: "Northbank",
      closedOn: "2025-06-30",
      openingBalanceMinor: 99,
    });

    const list = await inOrder(
      {
        accounts: [current, mortgage, pea, brokerage, cash, old],
        institutions: [
          { id: harbor, name: "Harbor Broker", color: "teal", logoSha: "ab".repeat(32) },
        ],
      },
      listAccounts(ADA),
    );

    expect(
      list.byInstitution.map((group) => [
        group.institution?.name ?? null,
        group.accounts.map((each) => each.name),
        group.totals,
      ]),
    ).toEqual([
      [
        "Harbor Broker",
        ["PEA", "US brokerage"],
        [
          { minor: 250_000, currency: "EUR" },
          { minor: 1_000_000, currency: "USD" },
        ],
      ],
      // A loan's debt counts in its bank's total.
      ["Riverside Bank", ["Current account", "Mortgage"], [{ minor: -8_900_000, currency: "EUR" }]],
      [null, ["Cash"], [{ minor: 4000, currency: "EUR" }]],
    ]);
    expect(list.byInstitution[0]?.institution).toEqual({
      id: harbor,
      name: "Harbor Broker",
      look: { color: "teal", logo: "abababababababab" },
    });

    const shownPea = list.groups[2]?.accounts.find((each) => each.name === "PEA");

    expect(shownPea?.institutionLook).toEqual({ color: "teal", logo: "abababababababab" });
    // Its accounts closed, Northbank has no group; its account stays with the closed ones.
    expect(list.closed.map((each) => [each.name, each.institution])).toEqual([
      ["Old savings", "Northbank"],
    ]);
  });
});

describe("AccountInput", () => {
  const decode = Schema.decodeUnknownExit(AccountInput);

  const base = {
    name: "Current",
    choice: "current",
    currency: "EUR",
    mode: "lines",
    openingBalanceMinor: 0,
  };

  test("trims the name and refuses an empty one", () => {
    expect(input("current").name).toBe("Joint account");
    expect(decode({ ...base, name: "   " })._tag).toBe("Failure");
  });

  test("refuses a currency, an amount or a day written another way", () => {
    expect(decode({ ...base, currency: "eur" })._tag).toBe("Failure");
    expect(decode({ ...base, openingBalanceMinor: 12.5 })._tag).toBe("Failure");
    expect(decode({ ...base, openedOn: "2026-02-30" })._tag).toBe("Failure");
    expect(decode({ ...base, openedOn: "31/10/2026" })._tag).toBe("Failure");
    expect(decode({ ...base, openedOn: "2026-10-31" })._tag).toBe("Success");
  });

  test("trims a bank's name, whatever its length: only a bank made is held to 100 characters (#209)", () => {
    expect(input("current", { institution: "  Northbank " }).institution).toBe("Northbank");
    expect(decode({ ...base, institution: "N".repeat(100) })._tag).toBe("Success");
    expect(decode({ ...base, institution: "N".repeat(120) })._tag).toBe("Success");
  });
});

describe("what an account is recognised by (#458)", () => {
  const { iban } = exampleStatement.account;
  const spaced = iban.toLowerCase().replaceAll(/(.{4})/g, "$1 ");

  test("an edit keeps an IBAN compact and a number trimmed; left out, they stay; null clears", async () => {
    const everyday = accountOf("Everyday account", "current");

    const outcome = await inOrder(
      { accounts: [everyday], lines: [] },
      Effect.gen(function* () {
        const kept = yield* editAccount(
          ADA,
          everyday.id,
          input("current", { iban: spaced, number: " 12345678901 " }),
        );

        const same = yield* editAccount(ADA, everyday.id, input("current"));
        const shown = yield* showAccount(ADA, everyday.id);

        const cleared = yield* editAccount(
          ADA,
          everyday.id,
          input("current", { iban: null, number: null }),
        );

        return { kept, same, shown, cleared };
      }),
    );

    expect(outcome.kept).toMatchObject({ iban, number: "12345678901" });
    expect(outcome.same).toMatchObject({ iban, number: "12345678901" });
    expect(outcome.shown.account).toMatchObject({ iban, number: "12345678901" });
    expect(outcome.cleared).toMatchObject({ iban: null, number: null });
  });

  test("an IBAN whose check digits are wrong is refused", () => {
    expect(() => input("current", { iban: `${iban.slice(0, 2)}00${iban.slice(4)}` })).toThrow(
      /check digits/,
    );
  });

  test("an IBAN another account has is refused, naming it", async () => {
    const everyday = accountOf("Everyday account", "current");
    const savings = accountOf("Savings", "savings", { iban });

    const refused = await inOrder(
      { accounts: [everyday, savings], lines: [] },
      editAccount(ADA, everyday.id, input("current", { iban })).pipe(Effect.flip),
    );

    expect(refused).toBeInstanceOf(IbanTaken);
    expect(refused).toMatchObject({ name: "Savings" });
  });

  test("a number two accounts share is kept on both", async () => {
    const everyday = accountOf("Everyday account", "current");
    const savings = accountOf("Savings", "savings", { number: "12345678901" });

    const kept = await inOrder(
      { accounts: [everyday, savings], lines: [] },
      editAccount(ADA, everyday.id, input("current", { number: "12345678901" })),
    );

    expect(kept.number).toBe("12345678901");
  });

  test("forgets the one asked, and leaves the other", async () => {
    const everyday = accountOf("Everyday account", "current", { iban, number: "12345678901" });

    const forgot = await inOrder(
      { accounts: [everyday], lines: [] },
      forgetIdentifier(ADA, everyday.id, "number"),
    );

    expect(forgot).toMatchObject({ iban, number: null });
  });
});
