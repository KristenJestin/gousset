import {
  DataExport,
  Expenses,
  HandPrices,
  ImportProfiles,
  Imports,
  Institutions,
  Investments,
  Merchants,
  MonthFacts,
  PlannedFacts,
  ReceiptStorage,
  RuleJobs,
  Subscriptions,
  Transfers,
  memoryAccountStore,
  memoryCategoryStore,
  memoryLineStore,
} from "@gousset/core";
import type { LineCategory, SubjectDetail, SubjectExpense, SubjectList } from "@gousset/core";
import { UserData } from "@gousset/db/user-data";
import { Effect, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, test } from "vite-plus/test";

import { goussetServer } from "../gousset";
import type { GoussetServices } from "../gousset";
import { ERROR_LIMIT } from "../results";
import { connectInProcess } from "../test-client";
import type { Caller, Runner } from "../tool";
import { listText, receiptsText, showText, waitingText } from "./subjects";

// The subjects tool through the official client: its place, title, annotations and description,
// the refusals that come before any subject is read, and the words it answers with. What it does
// to subjects and expenses is tried end to end, on the built app and a real database
// (apps/e2e/tests/subjects-mcp.spec.ts).

const TODAY = "2026-11-26";
const reader: Caller = { userId: "ada", canWrite: false, currency: "EUR" };
const writer: Caller = { ...reader, canWrite: true };

function onToday(): Runner<GoussetServices> {
  const layer = Layer.mergeAll(
    memoryAccountStore(),
    memoryLineStore(),
    memoryCategoryStore(),
    // The refusals tried here come before any subject, merchant or line is read.
    Layer.mock(Imports, {}),
    Layer.mock(ImportProfiles, {}),
    Layer.mock(DataExport, {}),
    Layer.mock(Merchants, {}),
    Layer.mock(Transfers, {}),
    Layer.mock(UserData, {}),
    Layer.mock(RuleJobs, {}),
    Layer.mock(Subscriptions, {}),
    Layer.mock(MonthFacts, {}),
    Layer.mock(PlannedFacts, {}),
    Layer.mock(ReceiptStorage, {}),
    Layer.mock(Expenses, {}),
    Layer.mock(Institutions, {}),
    Layer.mock(Investments, {}),
    Layer.mock(HandPrices, {}),
    TestClock.layer(),
  );

  return (effect) =>
    Effect.runPromiseExit(
      Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse(`${TODAY}T12:00:00Z`));

        return yield* effect;
      }).pipe(Effect.provide(layer)),
    );
}

type Arguments = { readonly [key: string]: Schema.Json };

async function subjects(args: Arguments, caller: Caller = writer) {
  const client = await connectInProcess(goussetServer, { run: onToday() }, caller, "2025-11-25");
  const result = await client.callTool({ name: "subjects", arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

const ValidCall = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));

/** The valid call an error ends with, read back when it is a call of `subjects`. */
function exampleOf(text: string) {
  const [, call = ""] = /\nA valid call: subjects (.+)$/.exec(text) ?? [];

  return call === "" ? undefined : Schema.decodeUnknownSync(ValidCall)(call);
}

describe("the subjects tool", () => {
  test("comes after review in the fixed order, before investments, writes, and says proposals wait for the user's yes", async () => {
    const client = await connectInProcess(goussetServer, { run: onToday() }, reader, "2026-07-28");
    const { tools } = await client.listTools();
    const tool = tools.find((each) => each.name === "subjects");

    expect(tools.map((each) => each.name).slice(-4)).toEqual([
      "review",
      "subjects",
      "investments",
      "planned",
    ]);
    expect(tool?.title).toBe("Subjects");
    expect(tool?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });

    const description = tool?.description ?? "";

    expect(description.length).toBeLessThan(4000);

    for (const said of [
      "never attach one without their yes",
      '`month` `spending` with `by: "subject"`',
      "`lines` `search` with `subject`",
      "`lines` `split` with each share's `subjects`",
      '{"action":"help","about":"create"}',
    ]) {
      expect(description, said).toContain(said);
    }

    // Moved to the help of #388, word for word: the action it is about answers it.
    for (const [about, said] of [
      ["list", "counts whole in each, and once in a parent"],
      ["list", "`list` with `waiting: true`"],
      ["create", "`attach_past: true`"],
      ["create", '{"action":"create","name":"Van","merchants":["Fuelstop"],"attach_past":true}'],
      ["create", '{"action":"edit","subject":"Garden shed","parent":null}'],
      ["attach", "`decline: true` declines proposals, remembered"],
      ["attach_payback", "`attach_payback` `lines`"],
      [
        "create",
        '{"action":"attach_payback","subject":"Riverton trip","lines":["<a handle show gave>"]}',
      ],
    ] as const) {
      const { text } = await subjects({ action: "help", about });

      expect(text, `${about}: ${said}`).toContain(said);
    }
  });

  // #388: the detail is in the help, so the tool lists in what a call needs (docs/mcp.md, section 6).
  test("lists under 4,000 characters, its description under 2,000", async () => {
    const client = await connectInProcess(goussetServer, { run: onToday() }, reader, "2026-07-28");
    const { tools } = await client.listTools();
    const tool = tools.find((each) => each.name === "subjects");

    expect(JSON.stringify(tool).length).toBeLessThan(4000);
    expect(tool?.description?.length ?? 0).toBeLessThan(2000);
  });

  test("refuses every write to a token allowed to read only, and says how to get write", async () => {
    const writes = [
      ["create", { action: "create", name: "Van" }],
      ["edit", { action: "edit", subject: "Van", archived: true }],
      ["attach", { action: "attach", subject: "Van", expenses: ["an-expense"] }],
      ["attach_payback", { action: "attach_payback", subject: "Trip", lines: ["a-line"] }],
      ["create paid back", { action: "create", name: "Trip", payback_from: "Example Corp" }],
    ] as const;

    for (const [action, args] of writes) {
      const { text, isError } = await subjects(args, reader);

      expect(isError, action).toBe(true);
      expect(text, action).toContain("choose Read and write on Gousset's consent page");
    }
  });

  test("asks for what an action needs, with a valid call", async () => {
    const asked = [
      [{ action: "show" }, "show needs subject"],
      [{ action: "create" }, "create needs name"],
      [{ action: "create", name: "  " }, "create needs name"],
      [{ action: "edit" }, "edit needs subject"],
      [{ action: "edit", subject: "Van" }, "edit needs what changes"],
      [{ action: "attach", subject: "Van" }, "attach needs subject, by path or name, and expenses"],
      [
        { action: "attach", subject: "Van", expenses: ["an-expense"], remove: true, decline: true },
        "remove takes expenses off a subject; decline turns down its proposals",
      ],
      [
        { action: "create", name: "Van", value: "about 12000" },
        "value is what the subject is worth in EUR: a decimal from 0 with at most 2 decimals",
      ],
      [
        { action: "create", name: "Van", value: "12000.505" },
        "value is what the subject is worth in EUR",
      ],
      [{ action: "create", name: "Van", currency: "EUR" }, "currency goes with value"],
      [{ action: "attach_payback", subject: "Trip" }, "attach_payback needs subject"],
      [{ action: "attach_payback", lines: ["a-line"] }, "attach_payback needs subject"],
      [{ action: "edit", subject: "Trip" }, "payback_from, payback_asked_on"],
    ] as const;

    for (const [args, said] of asked) {
      const { text, isError } = await subjects(args);

      expect(isError, said).toBe(true);
      expect(text, said).toContain(said);
      expect(exampleOf(text), said).toBeDefined();
      expect(text.length).toBeLessThan(ERROR_LIMIT);
    }
  });

  test("refuses arguments that do not match its input, with a valid call", async () => {
    const { text, isError } = await subjects({ action: "show", subject: "Van", period: "2026" });

    expect(isError).toBe(true);
    expect(text).toContain("The arguments of subjects are not valid");
    expect(exampleOf(text)).toEqual({
      action: "show",
      subject: "House > Garden shed",
      period: "all",
    });
  });
});

const EUR = (minor: number) => ({ minor, currency: "EUR" });

/** A figure of the list without dates: `minor` a month over 11 months of 2026. */
const monthly = (minor: number) => ({
  kind: "monthly" as const,
  year: 2026,
  months: 11,
  total: EUR(minor * 11),
  perMonth: EUR(minor),
  elsewhere: [],
});

const fuel: LineCategory = {
  id: "fuel",
  name: "Fuel",
  parentName: "Transport",
  kind: "expense",
  icon: null,
  color: null,
};

describe("what the user waits for, in words", () => {
  test("gives each subject with how much and where it stands, and the call that shows one", () => {
    const text = waitingText(
      [
        {
          subjectId: "pool",
          name: "Gift pool",
          path: "Gift pool",
          from: "Friends",
          askedOn: null,
          state: "to_ask",
          spent: EUR(3000),
          paidBack: EUR(0),
          waiting: EUR(3000),
        },
        {
          subjectId: "lyon",
          name: "Lyon",
          path: "Work > Lyon",
          from: "Example Corp",
          askedOn: "2026-10-02",
          state: "asked",
          spent: EUR(12_000),
          paidBack: EUR(0),
          waiting: EUR(12_000),
        },
      ],
      "EUR",
    );

    expect(text).toContain("The user waits to be paid back for 2 subject(s), in EUR");
    expect(text).toContain(
      "\n- Gift pool, by Friends: waits for 30.00 EUR (spent 30.00 EUR, paid back 0.00 EUR); to ask\n- Work > Lyon, by Example Corp: waits for 120.00 EUR (spent 120.00 EUR, paid back 0.00 EUR); asked on 2026-10-02, nothing back yet",
    );
    expect(text).toContain(
      'One subject\'s payback lines and candidates: subjects {"action":"show","subject":"Gift pool","period":"all"}',
    );
  });

  test("says when the user waits for nothing", () => {
    expect(waitingText([], "EUR")).toContain("The user waits to be paid back for nothing");
  });
});

describe("the list in words", () => {
  test("says when the user has no subject, with the call that makes one", () => {
    expect(listText({ currency: "EUR", today: TODAY, subjects: [] })).toBe(
      'The user has no subject yet. A subject is what money is spent for (a van, a house, a trip); make one with: subjects {"action":"create","name":"Van","merchants":["Fuelstop"],"attach_past":true}',
    );
  });

  test("gives each subject by its path, its figure and its options", () => {
    const record = {
      archived: false,
      value: null,
      loans: [],
      startsOn: null,
      endsOn: null,
      accounts: [],
      payback: null,
      within: 0,
      lastExpense: null,
    };

    const list: SubjectList = {
      currency: "EUR",
      today: TODAY,
      subjects: [
        {
          ...record,
          id: "alps",
          name: "Alps 2026",
          parentId: null,
          parentName: null,
          depth: 0,
          startsOn: "2026-07-01",
          endsOn: "2026-07-14",
          headline: {
            kind: "dated",
            startsOn: "2026-07-01",
            endsOn: "2026-07-14",
            total: EUR(98_000),
            elsewhere: [{ minor: 12_000, currency: "CHF" }],
          },
        },
        {
          ...record,
          id: "house",
          name: "House",
          parentId: null,
          parentName: null,
          depth: 0,
          within: 1,
          lastExpense: "2026-11",
          value: EUR(30_000_000),
          loans: [{ id: "mortgage", name: "Mortgage", institution: "Northbank" }],
          headline: {
            kind: "monthly",
            year: 2026,
            months: 11,
            total: EUR(110_000),
            perMonth: EUR(10_000),
            elsewhere: [],
          },
        },
        {
          ...record,
          id: "shed",
          name: "Garden shed",
          parentId: "house",
          parentName: "House",
          depth: 1,
          archived: true,
          accounts: [{ id: "joint", name: "Joint account", institution: null }],
          headline: {
            kind: "monthly",
            year: 2026,
            months: 0,
            total: EUR(0),
            perMonth: null,
            elsewhere: [],
          },
        },
      ],
    };

    const text = listText(list);

    expect(text).toContain(
      "3 subject(s), in EUR, read on 2026-11-26, each by its path, a parent before its children. A parent counts its children's expenses with its own, each once; an expense on several subjects counts whole in each, so the figures never add up.",
    );
    expect(text).toContain(
      "\n- Alps 2026: from 2026-07-01 to 2026-07-14: 980.00 EUR, and 120.00 CHF in another currency, not converted in all\n",
    );
    expect(text).toContain(
      "\n- House (a group of 1 subject, its figure counting theirs): 1,100.00 EUR in 2026, 100.00 EUR a month over 11 month(s); worth 300,000.00 EUR; bought with the loan Mortgage (Northbank)\n",
    );
    expect(text).toContain(
      "\n- House > Garden shed (archived): 0.00 EUR in 2026; linked to Joint account\n",
    );

    const paidBack = listText({
      ...list,
      subjects: list.subjects.map((each) =>
        each.id === "alps"
          ? {
              ...each,
              payback: {
                from: "Sam Example",
                askedOn: "2026-08-01",
                settledOn: null,
                spent: EUR(98_000),
                paidBack: EUR(50_000),
                difference: EUR(-48_000),
                state: "partly" as const,
              },
            }
          : each,
      ),
    });

    expect(paidBack).toContain(
      "not converted in all; paid back by Sam Example, asked on 2026-08-01: partly paid back, spent 980.00 EUR, paid back 500.00 EUR, difference -480.00 EUR\n",
    );
    expect(text).toContain(
      `One subject's costs, month by month and by category: subjects {"action":"show","subject":"Alps 2026","period":"all"}`,
    );
  });

  // #300: a group reads as one, and a subject with nothing this year says when it last cost.
  test("marks a group, and gives a subject with nothing this year its last expense's month", () => {
    const record = {
      archived: false,
      value: null,
      loans: [],
      startsOn: null,
      endsOn: null,
      accounts: [],
      payback: null,
      depth: 1,
      within: 0,
      parentId: "vehicles",
      parentName: "Vehicles",
    };

    const text = listText({
      currency: "EUR",
      today: TODAY,
      subjects: [
        {
          ...record,
          id: "vehicles",
          name: "Vehicles",
          parentId: null,
          parentName: null,
          depth: 0,
          within: 2,
          headline: monthly(6800),
          lastExpense: "2026-11",
        },
        {
          ...record,
          id: "hatchback",
          name: "Old hatchback",
          headline: monthly(0),
          lastExpense: "2022-06",
        },
        { ...record, id: "van", name: "Van", headline: monthly(6800), lastExpense: "2026-11" },
      ],
    });

    expect(text).toContain(
      "\n- Vehicles (a group of 2 subjects, its figure counting theirs): 748.00 EUR in 2026, 68.00 EUR a month over 11 month(s)\n",
    );
    expect(text).toContain("\n- Vehicles > Old hatchback: nothing in 2026, last expense 2022-06\n");
    expect(text).toContain(
      "\n- Vehicles > Van: 748.00 EUR in 2026, 68.00 EUR a month over 11 month(s)\n",
    );
  });
});

const expense = (id: string, happenedOn: string, minor: number): SubjectExpense => ({
  entryId: id,
  happenedOn,
  merchant: "Fuelstop",
  label: "FUELSTOP",
  category: fuel,
  net: EUR(minor),
});

const detail: SubjectDetail = {
  id: "alps",
  name: "Alps 2026",
  parentId: null,
  parentName: null,
  archived: false,
  value: null,
  startsOn: "2026-07-01",
  endsOn: "2026-07-14",
  currency: "EUR",
  today: TODAY,
  period: { kind: "all", from: null, to: TODAY },
  total: EUR(9700),
  elsewhere: [],
  months: [{ month: "2026-07", spent: EUR(9700) }],
  categories: [{ category: fuel, spent: EUR(9700) }],
  accounts: [],
  loans: [],
  owed: [],
  owned: [],
  children: [
    {
      id: "hut",
      name: "Mountain hut",
      archived: false,
      total: EUR(4500),
      elsewhere: [],
      lastExpense: "2026-07",
    },
  ],
  itself: { total: EUR(5200), elsewhere: [] },
  lastExpense: "2026-07",
  expenses: {
    latest: [expense("e-2", "2026-07-09", 5200), expense("e-1", "2026-07-02", 4500)],
    count: 2,
  },
  proposals: { expenses: [expense("e-3", "2026-07-12", 3100)], more: 0 },
  merchants: [{ id: "fuelstop", name: "Fuelstop" }],
  otherRules: 1,
  payback: null,
};

describe("a subject's page in words", () => {
  test("gives its costs, its subjects within by path, and each expense with its id", () => {
    const text = showText(detail, "Alps 2026");

    expect(text).toContain("Subject: Alps 2026. Period: all time, to 2026-11-26, in EUR.");
    expect(text).toContain(
      "Cost: 97.00 EUR, its subjects within counted with it, each expense once.",
    );
    expect(text).toContain("Dates: from 2026-07-01 to 2026-07-14.");
    expect(text).toContain("Its merchants, whose rule attaches it to their expenses: Fuelstop.");
    expect(text).toContain('1 other rule(s) attach it: rules {"action":"list"}.');
    expect(text).toContain("By month:\n- 2026-07: 97.00 EUR");
    expect(text).toContain("By category, the largest first:\n- Transport > Fuel: 97.00 EUR");
    expect(text).toContain("\n- Alps 2026 > Mountain hut: 45.00 EUR");
    expect(text).toContain(
      '\n- 2026-07-09, Fuelstop, "FUELSTOP", in Transport > Fuel: 52.00 EUR; expense: e-2',
    );
  });

  test("gives a dated subject's proposals, to confirm with the user, never attached unasked", () => {
    const text = showText(detail, "Alps 2026");

    expect(text).toContain(
      "Proposals: 1 expense(s) of its period attached neither to it nor to a subject within it, the oldest first. They are the user's to confirm: never attach one without the user's yes.",
    );
    expect(text).toContain(
      '\n- 2026-07-12, Fuelstop, "FUELSTOP", in Transport > Fuel: 31.00 EUR; expense: e-3',
    );
    expect(text).toContain(
      'Once the user says yes: subjects {"action":"attach","subject":"Alps 2026","expenses":["e-3"]}; one the user says is not for it: subjects {"action":"attach","subject":"Alps 2026","expenses":["e-3"],"decline":true}',
    );
  });

  test("gives a paid-back subject's figures, its payback lines and its candidates", () => {
    const line = (lineId: string, bookedOn: string, minor: number, label: string) => ({
      lineId,
      bookedOn,
      label,
      account: { id: "everyday", name: "Everyday account", institution: null },
      amount: EUR(minor),
    });

    const text = showText(
      {
        ...detail,
        payback: {
          from: "Example Corp",
          askedOn: "2026-08-01",
          settledOn: null,
          spent: EUR(25_185),
          paidBack: EUR(91_450),
          difference: EUR(66_265),
          state: "paid_back",
          lines: [line("l-1", "2026-08-10", 91_450, "VIR EXAMPLE CORP")],
          through: [],
          candidates: [line("l-2", "2026-08-12", 2500, "VIR EXAMPLE CORP MILEAGE")],
        },
      },
      "Alps 2026",
    );

    expect(text).toContain(
      "Paid back by Example Corp, all time, in EUR: spent 251.85 EUR, paid back 914.50 EUR, difference +662.65 EUR (paid back less spent). State: paid back.",
    );
    expect(text).toContain(
      '\n- 2026-08-10, Everyday account: 914.50 EUR, "VIR EXAMPLE CORP"; line: l-1\nTo detach one: subjects {"action":"attach_payback","subject":"Alps 2026","lines":["l-1"],"remove":true}',
    );
    expect(text).toContain(
      "Candidates: 1 line(s) coming in that may pay it back, the payer's words first, then the newest. They are the user's to confirm: never attach one without the user's yes.",
    );
    expect(text).toContain(
      'Once the user says yes: subjects {"action":"attach_payback","subject":"Alps 2026","lines":["l-2"]}',
    );
  });

  test("says when no line pays it back, nor may", () => {
    const text = showText(
      {
        ...detail,
        payback: {
          from: "Sam Example",
          askedOn: null,
          settledOn: "2026-09-01",
          spent: EUR(46_000),
          paidBack: EUR(0),
          difference: EUR(-46_000),
          state: "paid_back",
          lines: [],
          through: [],
          candidates: [],
        },
      },
      "Alps 2026",
    );

    expect(text).toContain(
      "difference -460.00 EUR (paid back less spent). State: paid back, settled by hand on 2026-09-01.",
    );
    expect(text).toContain("No line pays it back yet.");
    expect(text).toContain("No line coming in may pay it back");
    expect(text).not.toContain("subjects within it");
  });

  // #357: what came back through the subjects within it, named each with its own lines' sum.
  test("names the subjects within it that what came back went through, by their own lines", () => {
    const text = showText(
      {
        ...detail,
        payback: {
          from: "Example Insurer",
          askedOn: null,
          settledOn: null,
          spent: EUR(86_000),
          paidBack: EUR(74_000),
          difference: EUR(-12_000),
          state: "partly",
          lines: [],
          through: [
            { subjectId: "roof", names: ["Repairs", "Roof"], paidBack: EUR(70_000), lines: 2 },
            {
              subjectId: "gutter",
              names: ["Repairs", "Roof", "Gutter"],
              paidBack: EUR(4000),
              lines: 1,
            },
          ],
          candidates: [],
        },
      },
      "Home",
    );

    expect(text).toContain(
      "State: partly paid back. Of what came back, 740.00 EUR pays back subjects within it, by lines of their own: Home > Repairs > Roof 700.00 EUR (2 lines); Home > Repairs > Roof > Gutter 40.00 EUR (1 line). Show one to read its lines.",
    );
  });

  test("gives a subject bought with a loan what is owed and owned: its value less the capital left", () => {
    const text = showText(
      {
        ...detail,
        value: EUR(30_000_000),
        loans: [
          {
            id: "mortgage",
            name: "Mortgage",
            institution: "Northbank",
            kind: "loan",
            closedOn: null,
            balance: EUR(-11_959_200),
          },
        ],
        owed: [EUR(11_959_200)],
        owned: [EUR(18_040_800)],
      },
      "House",
    );

    expect(text).toContain("Value: 300,000.00 EUR.");
    expect(text).toContain("Loans: Mortgage (Northbank), balance -119,592.00 EUR.");
    expect(text).toContain("Owed on its loans, their capital left: 119,592.00 EUR.");
    expect(text).toContain("Owned (value less owed): 180,408.00 EUR.");
  });

  // #295: a flat bought with a home loan and a zero-rate loan, the home loan ticked as linked too.
  test("lists each account once: its loans apart, then its other linked accounts", () => {
    const balance = (id: string, name: string, minor: number) => ({
      id,
      name,
      institution: null,
      kind: "loan" as const,
      closedOn: null,
      balance: EUR(minor),
    });

    const text = showText(
      {
        ...detail,
        name: "Flat",
        value: EUR(15_000_000),
        loans: [
          balance("home", "Home loan", -9_800_000),
          balance("zero", "Zero-rate loan", -1_200_000),
        ],
        accounts: [{ ...balance("everyday", "Everyday account", 0), kind: "current" }],
        owed: [EUR(11_000_000)],
        owned: [EUR(4_000_000)],
      },
      "Flat",
    );

    expect(text).toContain(
      "Loans: Home loan, balance -98,000.00 EUR; Zero-rate loan, balance -12,000.00 EUR.",
    );
    expect(text).toContain("Owed on its loans, their capital left: 110,000.00 EUR.");
    expect(text).toContain("Owned (value less owed): 40,000.00 EUR.");
    expect(text).toContain("Other linked accounts: Everyday account, balance 0.00 EUR.");
    expect(text.split("Home loan")).toHaveLength(2);
  });

  test("gives what is owed in another currency apart, never converted", () => {
    const text = showText(
      {
        ...detail,
        value: EUR(15_000_000),
        loans: [
          {
            id: "swiss",
            name: "Swiss loan",
            institution: null,
            kind: "loan",
            closedOn: null,
            balance: { minor: -500_000, currency: "CHF" },
          },
        ],
        owed: [{ minor: 500_000, currency: "CHF" }],
        owned: [EUR(15_000_000), { minor: -500_000, currency: "CHF" }],
      },
      "House",
    );

    expect(text).toContain("Owed on its loans, their capital left: 5,000.00 CHF.");
    expect(text).toContain("Owned (value less owed): 150,000.00 EUR and -5,000.00 CHF.");
  });

  test("says nothing owed nor owned for a subject without a loan: its value says it", () => {
    const text = showText({ ...detail, value: EUR(30_000_000), owned: [EUR(30_000_000)] }, "House");

    expect(text).toContain("Value: 300,000.00 EUR.");
    expect(text).not.toContain("Owed");
    expect(text).not.toContain("Owned");
  });

  // #300: a group's page leads with its subjects within, before its months and its categories.
  test("leads a group's page with each subject within and what it cost, its own part apart", () => {
    const text = showText(
      {
        ...detail,
        name: "Vehicles",
        startsOn: null,
        endsOn: null,
        proposals: null,
        period: { kind: "year", year: 2026, from: "2026-01-01", to: TODAY },
        total: EUR(82_800),
        children: [
          {
            id: "hatchback",
            name: "Old hatchback",
            archived: false,
            total: EUR(0),
            elsewhere: [],
            lastExpense: "2022-06",
          },
          {
            id: "van",
            name: "Van",
            archived: false,
            total: EUR(74_800),
            elsewhere: [],
            lastExpense: "2026-11",
          },
        ],
        itself: { total: EUR(8000), elsewhere: [] },
        lastExpense: "2026-11",
      },
      "Vehicles",
    );

    expect(text).toContain(
      "A group of 2 subjects. What each cost in 2026, an expense on several of them counted once in Vehicles:\n- Vehicles > Old hatchback: 0.00 EUR; nothing in 2026, last expense 2022-06\n- Vehicles > Van: 748.00 EUR\n- Vehicles itself, its expenses on none of them: 80.00 EUR",
    );
    expect(text.indexOf("A group of 2 subjects")).toBeLessThan(text.indexOf("By month:"));
    expect(text.indexOf("By month:")).toBeLessThan(text.indexOf("By category"));
  });

  test("says when a subject with nothing in the period last cost, with the call that shows it", () => {
    const text = showText(
      {
        ...detail,
        name: "Old hatchback",
        startsOn: null,
        endsOn: null,
        proposals: null,
        period: { kind: "year", year: 2026, from: "2026-01-01", to: TODAY },
        total: EUR(0),
        months: [],
        categories: [],
        children: [],
        itself: { total: EUR(0), elsewhere: [] },
        expenses: { latest: [], count: 0 },
        lastExpense: "2022-06",
      },
      "Vehicles > Old hatchback",
    );

    expect(text).toContain(
      'Nothing in 2026; its last expense was in 2022-06: subjects {"action":"show","subject":"Vehicles > Old hatchback","period":2022}',
    );
    expect(text).not.toContain("A group of");
  });

  test("gives no proposal for a subject without dates", () => {
    const text = showText({ ...detail, startsOn: null, endsOn: null, proposals: null }, "House");

    expect(text).not.toContain("Proposals");
    expect(text).not.toContain("Dates:");
  });
});

describe("a subject's receipts in words", () => {
  const ORIGIN = "https://gousset.example.com";

  const receipts = Array.from({ length: 45 }, (_, index) => ({
    id: `r-${index + 1}`,
    lineId: `l-${index + 1}`,
    fileName: `scan-${index + 1}.jpg`,
    mediaType: "image/jpeg" as const,
    size: 2500,
    createdAt: "2026-07-20T10:00:00.000Z",
    bookedOn: "2026-07-09",
    label: "FUELSTOP",
  }));

  test("a page at a time, the next call written in the result", () => {
    const text = showText(detail, "Alps 2026", receipts, ORIGIN);

    expect(text).toContain("Its receipts (45),");
    expect(text).toContain(
      `\n- scan-30.jpg, JPEG, 2.5 KB, of the line of 2026-07-09 "FUELSTOP" (line: l-30): ${ORIGIN}/api/receipts/r-30`,
    );
    expect(text).not.toContain("scan-31.jpg");
    expect(text).toContain(
      'More receipts remain. Read them with: subjects {"action":"show","subject":"Alps 2026","after":"r-30"}',
    );
  });

  test("the page after one, and none more past the last", () => {
    const text = receiptsText(receipts, 30, { id: detail.id, path: "Alps 2026" }, ORIGIN).join(
      "\n",
    );

    expect(text).toContain("Its receipts 31 to 45 of 45,");
    expect(text).toContain("\n- scan-31.jpg,");
    expect(text).toContain("\n- scan-45.jpg,");
    expect(text).not.toContain("scan-30.jpg");
    expect(text).not.toContain("More receipts remain");
  });
});
