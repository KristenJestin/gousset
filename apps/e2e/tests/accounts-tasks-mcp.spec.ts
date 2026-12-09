import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";

import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";

// The real tasks of docs/mcp.md §5 ("Measuring") that use `accounts`, replayed through the official
// MCP client and the real OAuth flow on made-up accounts of the test's own user (#387). Each task
// runs the calls an agent makes for it, as a session of its own that reads the `accounts` listing
// first: when the listing does not say what a call needs, the agent reads that action's `help`, and
// the help must say it. The figures (calls, errors, characters read) go to the log, so that a pull
// request that moves a tool's text compares them before and after. A script is no model: the wrong
// calls a model would make are not measured here (docs/mcp.md, §5).

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = { readonly [key: string]: string };

/** The issue #286's table: what was borrowed is the first row's capital and capital left. */
const SCHEDULE = [
  "date;instalment;interest;insurance;capital;capital left",
  "2026-02-10;640.00;208.00;25.00;407.00;119593.00",
  "2026-03-10;640.00;207.00;25.00;408.00;119185.00",
].join("\n");

/** The text of a tool's answer, and whether it is an error. */
async function callAccounts(client: Client, args: Arguments) {
  const result = await client.callTool({ name: "accounts", arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

/** One task as an agent runs it: the listing it reads, then its calls, counted. */
class TaskRun {
  readonly client: Client;
  readonly listing: string;
  calls = 0;
  errors = 0;
  read: number;

  constructor(client: Client, listing: string) {
    this.client = client;
    this.listing = listing;
    this.read = listing.length;
  }

  async accounts(args: Arguments) {
    const { text, isError } = await callAccounts(this.client, args);

    this.calls += 1;
    this.read += text.length;
    this.errors += isError ? 1 : 0;

    return { text, isError };
  }

  /** What a call needs: read in the listing, or else in the action's help, which must say it. */
  async learn(action: string, needs: ReadonlyArray<string>) {
    const missing = needs.filter(
      (said) => !this.listing.includes(JSON.stringify(said).slice(1, -1)),
    );

    if (missing.length === 0) {
      return;
    }

    const { text, isError } = await this.accounts({ action: "help", about: action });

    expect(isError, text).toBe(false);

    for (const said of missing) {
      expect(text, said).toContain(said);
    }
  }

  /** A read: it goes through, and says what the task asks. */
  async look(args: Arguments, says: string) {
    const done = await this.accounts(args);

    expect(done.isError, done.text).toBe(false);
    expect(done.text).toContain(says);
  }

  /** A write the task ends on: it goes through. */
  async write(args: Arguments) {
    const done = await this.accounts(args);

    expect(done.isError, done.text).toBe(false);
  }
}

/** The tasks, each with the user's words an agent is given (docs/mcp.md, §5). */
const TASKS = [
  {
    prompt: "How much do I have, and where?",
    run: async (task: TaskRun) => {
      await task.look({ action: "list" }, "Everyday account");
    },
  },
  {
    prompt: "Does my Everyday account's balance match my bank's?",
    run: async (task: TaskRun) => {
      await task.look({ action: "show", name: "Everyday account" }, "Everyday account");
    },
  },
  {
    prompt: "What expires when on my meal vouchers?",
    run: async (task: TaskRun) => {
      await task.look({ action: "show", name: "Lunch card" }, "Lunch card");
    },
  },
  {
    prompt:
      "Add my deferred debit card at Riverside Bank: it is taken from my Everyday account each month, and starts at -120.40.",
    run: async (task: TaskRun) => {
      await task.learn("create", ["the open current account it is debited from each month"]);
      await task.write({
        action: "create",
        name: "Deferred card",
        kind: "card",
        institution: "Riverside Bank",
        settles_into: "Everyday account",
        opening_balance: "-120.40",
      });
    },
  },
  {
    prompt:
      "Open my company retirement plan (a PER) at Northbank Retirement: its money is locked until 2050-03-01.",
    run: async (task: TaskRun) => {
      await task.learn("create", ["for a PER the retirement day"]);
      await task.write({
        action: "create",
        name: "Company PER",
        kind: "per",
        institution: "Northbank Retirement",
        envelope_key_date: "2050-03-01",
      });
    },
  },
  {
    prompt: "My Everyday account's IBAN is FR7699999000010001234567809: my bank's files go to it.",
    run: async (task: TaskRun) => {
      await task.learn("edit", ["the IBAN imported files recognise it by"]);
      await task.write({
        action: "edit",
        name: "Everyday account",
        iban: "FR7699999000010001234567809",
      });
    },
  },
  {
    prompt: "My mortgage stands at -149,500.00 today.",
    run: async (task: TaskRun) => {
      await task.learn("note_balance", ["a decimal in the account's currency"]);
      await task.write({ action: "note_balance", name: "Mortgage", balance: "-149,500.00" });
    },
  },
  {
    prompt: "Here is my car loan's amortization table from the bank: set it.",
    run: async (task: TaskRun) => {
      await task.learn("schedule", ["a header line naming its columns"]);
      await task.write({ action: "schedule", name: "Car loan", schedule: SCHEDULE });
    },
  },
  {
    prompt: "Northbank and NorthBank are the same bank: keep Northbank.",
    run: async (task: TaskRun) => {
      await task.look({ action: "institutions" }, "NorthBank");
      await task.learn("institution_merge", ["moves the accounts of institution to into"]);
      await task.write({
        action: "institution_merge",
        institution: "NorthBank",
        into: "Northbank",
      });
    },
  },
  {
    prompt: "Delete the Old savings account, I made it by mistake.",
    run: async (task: TaskRun) => {
      await task.learn("delete", ["only on the user's word"]);
      await task.look({ action: "show", name: "Old savings" }, "Old savings");
      await task.write({ action: "delete", name: "Old savings" });
    },
  },
];

/** The tasks' accounts, made through `accounts` `create` before any task: every name is invented. */
const ACCOUNTS: ReadonlyArray<Arguments> = [
  { name: "Everyday account", kind: "current", institution: "Riverside Bank" },
  { name: "Lunch card", kind: "benefit", institution: "MealPass" },
  {
    name: "Mortgage",
    kind: "loan",
    mode: "balance",
    opening_balance: "-150000",
    opened_on: "2026-01-10",
  },
  {
    name: "Car loan",
    kind: "loan",
    mode: "balance",
    opening_balance: "-120000",
    opened_on: "2026-01-10",
  },
  { name: "Joint account", kind: "current", institution: "Northbank" },
  { name: "Rainy day", kind: "savings", institution: "NorthBank" },
  { name: "Old savings", kind: "savings" },
];

test("the real tasks that use accounts, replayed with their calls, errors and characters read", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(120_000);

  const person = await addUser(app.baseURL, user, personOfItsOwn("accounts-tasks"));

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  for (const account of ACCOUNTS) {
    const created = await callAccounts(client, { action: "create", ...account });

    expect(created.isError, created.text).toBe(false);
  }

  const { tools } = await client.listTools();
  const listing = JSON.stringify(tools.find((tool) => tool.name === "accounts"));

  const figures: Array<string> = [];

  for (const { prompt, run } of TASKS) {
    const task = new TaskRun(client, listing);

    await run(task);
    figures.push(
      `| ${prompt} | ${task.calls} | ${task.errors} | ${task.read} | ${Math.ceil(task.read / 4)} |`,
    );
  }

  // The figures, in the log: tokens are estimated at four characters each, no tokenizer run.
  process.stdout.write(
    [
      `accounts tasks (#387): the listing of accounts is ${listing.length} characters.`,
      "| Task | Calls | Errors | Characters read | Tokens (est.) |",
      ...figures,
      "",
    ].join("\n"),
  );
});
