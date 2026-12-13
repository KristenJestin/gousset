import { Effect, Exit, Layer } from "effect";
import { describe, expect, test } from "vite-plus/test";

import type { AccountRecord, AccountStore } from "../account-store";
import { memoryAccountStore, memoryId } from "../account-store-memory";
import type { MemoryRows } from "../account-store-memory";
import {
  FutureMonthRefused,
  InstalmentSeriesNotFound,
  SubscriptionSeriesNotFound,
} from "../errors";
import { Today } from "../today";
import type { Charge } from "./detection";
import type { InstalmentCharge, InstalmentMark } from "./instalments";
import {
  Subscriptions,
  clearInstalmentPlan,
  markInstalmentPlan,
  monthSubscriptions,
  subscriptionCalendar,
  subscriptionToPlan,
} from "./subscriptions";

// A month's subscriptions and its calendar (#34), on made-up charges and a made-up meal card: the
// day detection looks from, a month to come refused, and what expires beside the subscriptions.
// The detection's own rules are `./detection`'s tests.

const TODAY = "2026-11-24";
const OWNER = "ada";

function charge(merchant: string, day: string, amountMinor: number): Charge {
  return {
    id: memoryId(),
    merchantId: merchant,
    merchant,
    look: { color: null, logo: null },
    day,
    amountMinor,
    currency: "EUR",
  };
}

const CHARGES = [
  ...["2026-07-08", "2026-08-08", "2026-09-08", "2026-10-08"].map((day) =>
    charge("Streamly", day, 949),
  ),
  charge("Streamly", "2026-11-08", 1099),
  ...["2026-07-03", "2026-08-03", "2026-09-03", "2026-10-03"].map((day) =>
    charge("Fitclub", day, 2900),
  ),
];

function account(name: string, change: Partial<AccountRecord>): AccountRecord {
  return {
    id: memoryId(),
    name,
    kind: "benefit",
    envelope: null,
    institution: "MealCard",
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

const meal = account("MealCard", {});
const closed = account("Old card", { closedOn: "2026-01-31" });

const ROWS: MemoryRows = {
  accounts: [meal, closed],
  lines: [
    {
      id: memoryId(),
      accountId: meal.id,
      bookedOn: "2026-01-05",
      valueOn: null,
      amountMinor: 18_000,
      label: "MEALCARD CREDIT",
      memo: null,
      counterpartyName: null,
      expiresOn: "2026-12-31",
    },
    {
      id: memoryId(),
      accountId: meal.id,
      bookedOn: "2026-11-12",
      valueOn: null,
      amountMinor: -4500,
      label: "CB CORNER CAFE",
      memo: null,
      counterpartyName: null,
    },
    {
      id: memoryId(),
      accountId: closed.id,
      bookedOn: "2025-12-01",
      valueOn: null,
      amountMinor: 5000,
      label: "OLD CREDIT",
      memo: null,
      counterpartyName: null,
      expiresOn: "2026-12-15",
    },
  ],
};

/**
 * The user's answers on series, by their first charge's id, as `instalment_plan` keeps them: a
 * plan's count, or null for no plan.
 */
const marks = new Map<string, InstalmentMark | null>();

/** A charge as `chargesOf` reads it, with the user's answer on the series it starts. */
function withMark(charge: Charge): InstalmentCharge {
  const marked = marks.get(charge.id);

  return marked === undefined
    ? charge
    : {
        ...charge,
        instalment: { numbered: null, viaCredit: false, marked, refused: marked === null },
      };
}

function run<A, E>(
  effect: Effect.Effect<A, E, Subscriptions | AccountStore>,
  charges: ReadonlyArray<Charge> = CHARGES,
) {
  return Effect.runPromiseExit(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(
          memoryAccountStore(new Map([[OWNER, ROWS]])),
          Layer.succeed(Subscriptions, {
            charges: (_owner, range) =>
              Effect.succeed(
                charges.flatMap((each) =>
                  each.day >= range.from && each.day <= range.to ? [withMark(each)] : [],
                ),
              ),
            markInstalments: (_owner, firstEntryId, count) =>
              Effect.sync(() => {
                marks.set(firstEntryId, count);
              }),
            marksAPlanFor: () => Effect.succeed([...marks.values()].some((mark) => mark !== null)),
            purchaseFacts: () => Effect.succeed({ notes: new Map(), receipts: [] }),
            clearInstalments: (_owner, firstEntryId) =>
              Effect.sync(() => {
                marks.delete(firstEntryId);
              }),
            accountOf: (_owner, entryId) =>
              Effect.succeed(
                charges.some((each) => each.id === entryId)
                  ? { id: "everyday", name: "Everyday account", currency: "EUR" }
                  : null,
              ),
          }),
          Layer.succeed(Today, { day: Effect.succeed(TODAY) }),
        ),
      ),
    ),
  );
}

describe("monthSubscriptions", () => {
  test("reads the current month as of today, a past one as of its last day", async () => {
    const current = await run(monthSubscriptions(OWNER, "2026-11"));
    const past = await run(monthSubscriptions(OWNER, "2026-10"));

    expect(Exit.isSuccess(current) && current.value.asOf).toBe(TODAY);
    expect(Exit.isSuccess(current) && current.value.stopped.map((each) => each.merchant)).toEqual([
      "Fitclub",
    ]);
    expect(Exit.isSuccess(current) && current.value.rises.map((each) => each.merchant)).toEqual([
      "Streamly",
    ]);
    expect(Exit.isSuccess(past) && past.value.asOf).toBe("2026-10-31");
    expect(Exit.isSuccess(past) && past.value.recurring.map((each) => each.merchant)).toEqual([
      "Fitclub",
      "Streamly",
    ]);
  });

  test("refuses a month to come", async () => {
    const exit = await run(Effect.flip(monthSubscriptions(OWNER, "2026-12")));

    expect(Exit.isSuccess(exit) && exit.value).toEqual(
      new FutureMonthRefused({ month: "2026-12", current: "2026-11" }),
    );
  });
});

describe("subscriptionCalendar", () => {
  test("gives the month and the next: paid, due, stopped, and what expires with something left", async () => {
    const exit = await run(subscriptionCalendar(OWNER, "2026-11"));

    expect(Exit.isSuccess(exit)).toBe(true);

    const calendar = Exit.isSuccess(exit) ? exit.value : undefined;

    expect(calendar?.from).toBe("2026-11-01");
    expect(calendar?.to).toBe("2026-12-31");
    expect(calendar?.items.map((each) => [each.day, each.kind, each.name])).toEqual([
      ["2026-11-03", "stopped", "Fitclub"],
      ["2026-11-08", "paid", "Streamly"],
      ["2026-12-08", "due", "Streamly"],
      ["2026-12-31", "expiring", "MealCard"],
    ]);
    expect(calendar?.items.at(-1)).toMatchObject({
      kind: "expiring",
      accountId: meal.id,
      amount: { minor: 13_500, currency: "EUR" },
    });
  });

  test("refuses a month to come", async () => {
    const exit = await run(Effect.flip(subscriptionCalendar(OWNER, "2027-01")));

    expect(Exit.isSuccess(exit) && exit.value).toBeInstanceOf(FutureMonthRefused);
  });
});

describe("markInstalmentPlan", () => {
  // A purchase in four instalments, with nothing in its labels to say so, and a membership.
  const BIGSHOP = [
    ...["2026-07-05", "2026-08-05", "2026-09-05", "2026-10-05"].map((day) =>
      charge("Bigshop", day, 4972),
    ),
    ...["2026-07-12", "2026-08-12", "2026-09-12", "2026-10-12", "2026-11-12"].map((day) =>
      charge("Bigshop", day, 699),
    ),
  ];

  const stoppedOf = async () => {
    const exit = await run(monthSubscriptions(OWNER, "2026-11"), BIGSHOP);

    return Exit.isSuccess(exit) ? exit.value.stopped.map((each) => each.usualMinor) : null;
  };

  test("marks the series paid on a day as instalments, the membership left; takes it back", async () => {
    // Unmarked, the purchase is a subscription that stopped.
    expect(await stoppedOf()).toEqual([4972]);

    const marked = await run(markInstalmentPlan(OWNER, "Bigshop", "2026-08-05", 4), BIGSHOP);

    expect(Exit.isSuccess(marked) && marked.value).toEqual({
      merchant: "Bigshop",
      firstOn: "2026-07-05",
      answer: "plan",
      count: 4,
    });
    // Marked, it ended after its last instalment: nothing stopped, the membership goes on.
    expect(await stoppedOf()).toEqual([]);

    const october = await run(monthSubscriptions(OWNER, "2026-10"), BIGSHOP);
    const read = Exit.isSuccess(october) ? october.value : undefined;

    expect(read?.recurring.map((each) => each.usualMinor)).toEqual([699]);
    expect(read?.instalments).toMatchObject([
      { merchant: "Bigshop", count: 4, paid: 4, confirmed: true, endsOn: "2026-10-05" },
    ]);

    const cleared = await run(clearInstalmentPlan(OWNER, "Bigshop", "2026-10-05"), BIGSHOP);

    expect(Exit.isSuccess(cleared)).toBe(true);
    expect(await stoppedOf()).toEqual([4972]);
  });

  test("marks a series paid in instalments with its count unknown; a count given later replaces it", async () => {
    const marked = await run(
      markInstalmentPlan(OWNER, "Bigshop", "2026-09-05", "unknown"),
      BIGSHOP,
    );

    expect(Exit.isSuccess(marked) && marked.value).toEqual({
      merchant: "Bigshop",
      firstOn: "2026-07-05",
      answer: "plan",
      count: "unknown",
    });
    // A plan of unknown count is never flagged as stopped, though no instalment came in November.
    expect(await stoppedOf()).toEqual([]);

    const october = await run(monthSubscriptions(OWNER, "2026-10"), BIGSHOP);

    expect(Exit.isSuccess(october) && october.value.instalments).toMatchObject([
      { count: null, paid: 4, totalMinor: 4 * 4972, confirmed: true, endsOn: null },
    ]);

    await run(markInstalmentPlan(OWNER, "Bigshop", "2026-09-05", 4), BIGSHOP);

    const counted = await run(monthSubscriptions(OWNER, "2026-10"), BIGSHOP);

    expect(Exit.isSuccess(counted) && counted.value.instalments).toMatchObject([
      { count: 4, paid: 4, nextOn: null, endsOn: "2026-10-05" },
    ]);

    await run(clearInstalmentPlan(OWNER, "Bigshop", "2026-09-05"), BIGSHOP);
  });

  test("says a series is no plan, and takes that back", async () => {
    const none = await run(markInstalmentPlan(OWNER, "Bigshop", "2026-08-05", null), BIGSHOP);

    expect(Exit.isSuccess(none) && none.value).toMatchObject({ answer: "none", count: null });
    // No plan: it stays the subscription that stopped, which says the user's answer (#324).
    expect(await stoppedOf()).toEqual([4972]);

    const november = await run(monthSubscriptions(OWNER, "2026-11"), BIGSHOP);
    const read = Exit.isSuccess(november) ? november.value : undefined;

    expect(read?.stopped.map((each) => each.refusedPlan)).toEqual([true]);
    expect(read?.recurring.map((each) => [each.usualMinor, each.refusedPlan])).toEqual([
      [699, false],
    ]);

    const cleared = await run(clearInstalmentPlan(OWNER, "Bigshop", "2026-09-05"), BIGSHOP);

    expect(Exit.isSuccess(cleared) && cleared.value).toMatchObject({ answer: "taken_back" });
    expect(marks.size).toBe(0);
  });

  test("refuses a day the merchant paid no series on, and a plan the user did not mark", async () => {
    const none = await run(
      Effect.flip(markInstalmentPlan(OWNER, "Bigshop", "2026-08-06", 4)),
      BIGSHOP,
    );

    expect(Exit.isSuccess(none) && none.value).toEqual(
      new InstalmentSeriesNotFound({
        merchantId: "Bigshop",
        day: "2026-08-06",
        marked: false,
        days: ["2026-10-05", "2026-11-12"],
      }),
    );

    const unmarked = await run(
      Effect.flip(clearInstalmentPlan(OWNER, "Bigshop", "2026-08-05")),
      BIGSHOP,
    );

    expect(Exit.isSuccess(unmarked) && unmarked.value).toEqual(
      new InstalmentSeriesNotFound({
        merchantId: "Bigshop",
        day: "2026-08-05",
        marked: true,
        days: [],
      }),
    );
  });
});

describe("subscriptionToPlan", () => {
  test("prefills a planned payment from the series paid on a day, on its newest payment's account", async () => {
    const exit = await run(subscriptionToPlan(OWNER, "Streamly", "2026-09-08"));

    expect(Exit.isSuccess(exit) && exit.value).toMatchObject({
      merchant: "Streamly",
      account: { id: "everyday", name: "Everyday account", currency: "EUR" },
      nextOn: "2026-12-08",
      declaration: {
        name: "Streamly",
        accountId: "everyday",
        kind: "expense",
        merchantId: "Streamly",
        amountMinor: 1099,
        // 9.49 four times, then 10.99: approximate within the spread.
        tolerance: { kind: "amount", minor: 150 },
        rhythm: "monthly",
        startsOn: "2026-07-08",
      },
    });
  });

  test("finds the merchant's one subscription with no day", async () => {
    const exit = await run(subscriptionToPlan(OWNER, "Streamly", null));

    expect(Exit.isSuccess(exit) && exit.value.declaration.startsOn).toBe("2026-07-08");
  });

  test("refuses a day the merchant paid no subscription on, with the days it could be", async () => {
    const exit = await run(Effect.flip(subscriptionToPlan(OWNER, "Streamly", "2026-09-09")));

    expect(Exit.isSuccess(exit) && exit.value).toEqual(
      new SubscriptionSeriesNotFound({
        merchantId: "Streamly",
        day: "2026-09-09",
        days: ["2026-11-08"],
      }),
    );
  });
});
