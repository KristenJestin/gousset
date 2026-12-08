import { Effect, Layer } from "effect";
import { describe, expect, test } from "vite-plus/test";

import type { AccountRecord } from "../account-store";
import { memoryAccountStore } from "../account-store-memory";
import { storedAs } from "../account-values";
import type { MonthFlag } from "../month";
import { Today } from "../today";
import {
  PlannedFacts,
  instalmentOccurrenceOf,
  plannedInMonth,
  plannedFlagsOf,
  plannedOccurrenceOf,
  toComeOf,
} from "./month";
import { withPlannedFlags } from "./flags";
import type { MonthOccurrence, PlannedRows } from "./month";
import { occurrencesOf } from "./planned";
import type { MatchRow, PlannedAccount, PlannedOccurrence, PlannedPayment } from "./planned";

// The planned payments in the monthly review (#281; docs/data-model.md, "v0.7: Planned payments",
// "In the monthly review"). The invented March of #277, read on 2026-03-20: the salary still to
// come (about 2,150.00, 03-31), the car insurance paid 652.10 (amount changed, +12.10), the phone
// late. Every name and amount is invented.

const TODAY = "2026-03-20";
const eur = (minor: number) => ({ minor, currency: "EUR" });

const CURRENT: PlannedAccount = {
  id: "current",
  name: "Everyday account",
  institution: null,
  currency: "EUR",
  kind: "current",
};

function payment(
  id: string,
  name: string,
  kind: "expense" | "income",
  minor: number,
  rhythm: "monthly" | "yearly" = "monthly",
): PlannedPayment {
  return {
    id,
    name,
    kind,
    amount: eur(minor),
    tolerance: { kind: "exact" },
    amounts: [{ from: "2026-01-01", amount: eur(minor), tolerance: { kind: "exact" } }],
    account: CURRENT,
    category: null,
    merchant: null,
    labelPattern: null,
    schedule: {
      rhythm,
      every: 1,
      dayRule: "start_day",
      shift: "none",
      startsOn: "2026-01-01",
      endsOn: null,
      count: null,
      endedOn: null,
    },
    pausedSince: null,
    endedOn: null,
  };
}

const SALARY = payment("salary", "Salary - Example Corp", "income", 215_000);
const PHONE = payment("phone", "Phone - Mobileco", "expense", 999);
const INSURANCE = payment("insurance", "Car insurance", "expense", 64_000, "yearly");

const salaryOccurrence: PlannedOccurrence = {
  index: 2,
  occursOn: "2026-03-31",
  dueOn: "2026-03-31",
  amount: eur(215_000),
  state: "to_come",
  paidBy: null,
};

const phoneOccurrence: PlannedOccurrence = {
  index: 2,
  occursOn: "2026-03-01",
  dueOn: "2026-03-01",
  amount: eur(999),
  state: "late",
  paidBy: null,
};

const insuranceOccurrence: PlannedOccurrence = {
  index: 0,
  occursOn: "2026-03-15",
  dueOn: "2026-03-16",
  amount: eur(64_000),
  state: "changed",
  paidBy: {
    id: "line-insurance",
    label: "PRLV CAR INSURANCE EXAMPLE 2026",
    bookedOn: "2026-03-16",
    amount: eur(65_210),
    difference: eur(1210),
    byUser: false,
  },
};

const MARCH: ReadonlyArray<MonthOccurrence> = [
  plannedOccurrenceOf(PHONE, phoneOccurrence),
  plannedOccurrenceOf(INSURANCE, insuranceOccurrence),
  plannedOccurrenceOf(SALARY, salaryOccurrence),
];

/** The current account, -656.30 on 2026-03-20 (the insurance and a bakery run), and a savings one. */
const BALANCES = [
  { id: "current", name: "Everyday account", available: true, balance: eur(-65_630) },
  { id: "savings", name: "Rainy day savings", available: false, balance: eur(100_000) },
];

describe("plannedOccurrenceOf", () => {
  test("names the payment, its account, its kind and its planned amount", () => {
    expect(plannedOccurrenceOf(SALARY, salaryOccurrence)).toEqual({
      id: "planned:salary:2026-03-31",
      source: "planned",
      plannedPaymentId: "salary",
      name: "Salary - Example Corp",
      kind: "income",
      account: { id: "current", name: "Everyday account", kind: "current" },
      occursOn: "2026-03-31",
      dueOn: "2026-03-31",
      amount: eur(215_000),
      setAside: eur(0),
      state: "to_come",
      paidBy: null,
    });
  });
});

/** A line of the "Internet - Netco" box (#449) that paid its occurrence of `occursOn`. */
const paid = (occursOn: string, bookedOn: string, minor: number): MatchRow => ({
  paymentId: "netco",
  occursOn,
  lineId: `line-${occursOn}`,
  byUser: false,
  label: "PRLV NETCO BOX",
  bookedOn,
  amountMinor: -minor,
});

describe("occurrencesOf", () => {
  // "Internet - Netco" (#449): 24.99 from 2026-01-05, 29.99 from 2026-04-05.
  const netco: PlannedPayment = {
    ...payment("netco", "Internet - Netco", "expense", 2999),
    schedule: { ...PHONE.schedule, startsOn: "2026-01-05" },
    amounts: [
      { from: "2026-01-05", amount: eur(2499), tolerance: { kind: "exact" } },
      { from: "2026-04-05", amount: eur(2999), tolerance: { kind: "exact" } },
    ],
  };

  const read = occurrencesOf(
    netco,
    new Set(),
    [paid("2026-03-05", "2026-03-05", 2499), paid("2026-04-05", "2026-04-06", 2999)],
    { from: "2026-03-01", to: "2026-05-31" },
    () => false,
    "2026-05-20",
  );

  test("each occurrence expects the amount of its own day", () => {
    expect(read.map((each) => [each.occursOn, each.amount.minor])).toEqual([
      ["2026-03-05", 2499],
      ["2026-04-05", 2999],
      ["2026-05-05", 2999],
    ]);
  });

  test("a line of the old amount before the change and of the new one after are both paid, not changed", () => {
    expect(read.map((each) => [each.state, each.paidBy?.difference.minor ?? null])).toEqual([
      ["paid", 0],
      ["paid", 0],
      ["late", null],
    ]);
  });

  test("the month reads the amount of the occurrence's day", () => {
    const [march] = read;

    expect(march === undefined ? null : plannedOccurrenceOf(netco, march).amount).toEqual(
      eur(2499),
    );
  });
});

describe("toComeOf", () => {
  test("the salary is still to come, and the current account's end of month adds it", () => {
    const toCome = toComeOf(MARCH, "EUR", BALANCES);

    expect(toCome.incomes).toEqual(eur(215_000));
    expect(toCome.expenses).toEqual(eur(0));
    expect(toCome.elsewhere).toEqual([]);

    // The savings account is no available account and has nothing to come: left out.
    expect(toCome.accounts).toEqual([
      {
        accountId: "current",
        account: "Everyday account",
        balance: eur(-65_630),
        toCome: eur(215_000),
        expected: eur(149_370),
      },
    ]);
  });

  test("only what is to come counts: a late, paid or changed occurrence does not", () => {
    const toCome = toComeOf(
      MARCH.filter((each) => each.state !== "to_come"),
      "EUR",
      BALANCES,
    );

    expect(toCome.incomes).toEqual(eur(0));
    expect(toCome.expenses).toEqual(eur(0));
    expect(toCome.accounts[0]?.expected).toEqual(eur(-65_630));
  });

  test("an expense to come lowers its account's end of month, on any account it is on", () => {
    const rent: MonthOccurrence = {
      ...plannedOccurrenceOf(PHONE, { ...phoneOccurrence, state: "to_come" }),
      account: { id: "savings", name: "Rainy day savings", kind: "savings" },
      amount: eur(30_000),
    };

    const toCome = toComeOf([...MARCH, rent], "EUR", BALANCES);

    expect(toCome.expenses).toEqual(eur(30_000));

    expect(toCome.accounts.map((each) => [each.account, each.expected.minor])).toEqual([
      ["Everyday account", 149_370],
      ["Rainy day savings", 70_000],
    ]);
  });

  test("another currency is given apart, never converted; its account's end of month in it", () => {
    const dollars: MonthOccurrence = {
      ...plannedOccurrenceOf(SALARY, salaryOccurrence),
      id: "planned:freelance:2026-03-25",
      account: { id: "usd", name: "Dollar account", kind: "current" },
      amount: { minor: 50_000, currency: "USD" },
    };

    const toCome = toComeOf([...MARCH, dollars], "EUR", [
      ...BALANCES,
      {
        id: "usd",
        name: "Dollar account",
        available: true,
        balance: { minor: 0, currency: "USD" },
      },
    ]);

    expect(toCome.incomes).toEqual(eur(215_000));

    expect(toCome.elsewhere).toEqual([
      {
        currency: "USD",
        incomes: { minor: 50_000, currency: "USD" },
        expenses: { minor: 0, currency: "USD" },
      },
    ]);

    expect(toCome.accounts.find((each) => each.accountId === "usd")?.expected).toEqual({
      minor: 50_000,
      currency: "USD",
    });
  });

  test("with no balances (a past month), no account's end of month is read", () => {
    expect(toComeOf(MARCH, "EUR", null).accounts).toEqual([]);
  });

  test("a loan's instalment to come counts, though no account's end of month knows who pays it", () => {
    const instalment = instalmentOccurrenceOf(
      {
        id: "instalment-march",
        loanAccountId: "loan",
        loan: "Home loan",
        dueOn: "2026-03-25",
        amount: eur(61_240),
        capital: eur(48_000),
        paidBy: null,
      },
      TODAY,
    );

    const toCome = toComeOf([...MARCH, instalment], "EUR", BALANCES);

    expect(toCome.expenses).toEqual(eur(61_240));
    expect(toCome.accounts[0]?.expected).toEqual(eur(149_370));
    // Its capital is set aside, not spent (#508).
    expect(instalment.setAside).toEqual(eur(48_000));
  });
});

describe("instalmentOccurrenceOf", () => {
  const instalment = {
    id: "instalment-march",
    loanAccountId: "loan",
    loan: "Home loan",
    dueOn: "2026-03-10",
    amount: eur(61_240),
    capital: eur(48_000),
    paidBy: null,
  };

  test("a loan's instalment no line paid is to come until five days after its day, late after", () => {
    expect(instalmentOccurrenceOf(instalment, "2026-03-15").state).toBe("to_come");
    expect(instalmentOccurrenceOf(instalment, "2026-03-16").state).toBe("late");
  });

  test("the line that paid it makes it paid, its expense of its whole amount", () => {
    const paid = instalmentOccurrenceOf(
      {
        ...instalment,
        paidBy: {
          id: "line-loan",
          label: "PRLV HOME LOAN",
          bookedOn: "2026-03-10",
          amount: eur(61_240),
          difference: eur(0),
          byUser: false,
        },
      },
      TODAY,
    );

    expect(paid).toMatchObject({
      id: "loan:instalment-march",
      source: "loan",
      plannedPaymentId: null,
      name: "Home loan",
      kind: "expense",
      account: null,
      occursOn: "2026-03-10",
      dueOn: "2026-03-10",
      state: "paid",
    });
  });
});

describe("plannedFlagsOf", () => {
  test("the phone is late and the insurance changed by +12.10", () => {
    expect(plannedFlagsOf(MARCH)).toEqual([
      {
        kind: "late",
        occurrenceId: "planned:phone:2026-03-01",
        name: "Phone - Mobileco",
        account: "Everyday account",
        dueOn: "2026-03-01",
        amount: eur(999),
      },
      {
        kind: "changed",
        occurrenceId: "planned:insurance:2026-03-15",
        name: "Car insurance",
        dueOn: "2026-03-16",
        paidOn: "2026-03-16",
        planned: eur(64_000),
        paid: eur(65_210),
        difference: eur(1210),
      },
    ]);
  });
});

describe("withPlannedFlags", () => {
  test("the planned flags come after the subscriptions', before the credits and the imports", () => {
    const stopped: MonthFlag = {
      kind: "stopped",
      subscriptionId: "streamflix",
      merchant: "Streamflix",
      merchantId: "streamflix",
      look: { color: null, logo: null },
      expectedOn: "2026-03-05",
      lastOn: "2026-02-05",
      last: eur(1299),
    };

    const notImported: MonthFlag = {
      kind: "not-imported",
      accountId: "current",
      account: "Everyday account",
      reached: "2026-03-18",
    };

    const merged = withPlannedFlags(
      { month: "2026-03", flags: [stopped, notImported] },
      plannedFlagsOf(MARCH),
    );

    expect(merged.flags.map((flag) => flag.kind)).toEqual([
      "stopped",
      "late",
      "changed",
      "not-imported",
    ]);
  });
});

/** The current account of the memory store, -656.30 from its opening. */
const CURRENT_RECORD: AccountRecord = {
  id: "current",
  name: "Everyday account",
  ...storedAs("current"),
  institution: null,
  currency: "EUR",
  mode: "lines",
  openingBalanceMinor: -65_630,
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
};

describe("plannedInMonth", () => {
  const rows: PlannedRows = {
    country: "FR",
    payments: [
      { ...SALARY, schedule: { ...SALARY.schedule, dayRule: "last_business_day" } },
      PHONE,
      { ...INSURANCE, schedule: { ...INSURANCE.schedule, startsOn: "2026-03-15", shift: "after" } },
    ],
    skips: [],
    matches: [
      {
        paymentId: "insurance",
        occursOn: "2026-03-15",
        lineId: "line-insurance",
        byUser: false,
        label: "PRLV CAR INSURANCE EXAMPLE 2026",
        bookedOn: "2026-03-16",
        amountMinor: -65_210,
      },
    ],
    instalments: [],
  };

  /** Reads `month` on `day`, the planned rows above and Ada's current account. */
  function read(month: string, day: string) {
    return Effect.runPromise(
      plannedInMonth("ada", month, "EUR").pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(PlannedFacts, { read: () => Effect.succeed(rows) }),
            Layer.succeed(Today, { day: Effect.succeed(day) }),
            memoryAccountStore(new Map([["ada", { accounts: [CURRENT_RECORD] }]])),
          ),
        ),
      ),
    );
  }

  test("March read on 2026-03-20: the salary to come, the phone late, the insurance changed", async () => {
    const march = await read("2026-03", TODAY);
    const inMarch = march.occurrences.filter((each) => each.dueOn.startsWith("2026-03-"));

    expect(inMarch.map((each) => [each.name, each.dueOn, each.state])).toEqual([
      ["Phone - Mobileco", "2026-03-01", "late"],
      ["Car insurance", "2026-03-16", "changed"],
      ["Salary - Example Corp", "2026-03-31", "to_come"],
    ]);

    // The calendar's next month is read too.
    expect(march.occurrences.some((each) => each.dueOn === "2026-04-01")).toBe(true);
    expect(march.toCome.incomes).toEqual(eur(215_000));
    expect(march.toCome.accounts.map((each) => each.expected)).toEqual([eur(149_370)]);
    expect(march.flags.map((flag) => flag.kind)).toEqual(["late", "changed"]);
  });

  test("a past month gives no account's end of month", async () => {
    const march = await read("2026-03", "2026-05-02");

    expect(march.toCome.accounts).toEqual([]);
    expect(march.toCome.incomes).toEqual(eur(0));
  });
});
