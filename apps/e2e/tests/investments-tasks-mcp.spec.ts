import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";

import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// The real tasks of docs/mcp.md §5 ("Measuring") that use `investments`, replayed through the
// official MCP client and the real OAuth flow on the made-up data's PEA of the test's own user
// (#547), as #329 replays those of `lines`. Each task runs the calls an agent makes for it, as a
// session of its own that reads the `investments` listing first: when the listing does not say what
// a call needs, the agent reads that action's `help`, and the help must say it. The figures (calls,
// errors, characters read) go to the log, so that a pull request that moves a tool's text compares
// them before and after. A script is no model: the wrong calls a model would make are not measured
// here (docs/mcp.md, §5).

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = { readonly [key: string]: string };

/** The made-up World Index ETF's invented ISIN, in the PEA of the made-up data. */
const WORLD = "XX0000000002";

/** The day `back` days before the door's today, which reads the server's clock, not the browser's. */
function daysAgo(back: number): string {
  return new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
}

/** The text of a tool's answer, and whether it is an error. */
async function callInvestments(client: Client, args: Arguments) {
  const result = await client.callTool({ name: "investments", arguments: args });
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

  async investments(args: Arguments) {
    const { text, isError } = await callInvestments(this.client, args);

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

    const { text, isError } = await this.investments({ action: "help", about: action });

    expect(isError, text).toBe(false);

    for (const said of missing) {
      expect(text, said).toContain(said);
    }
  }

  /** A read: it goes through, and says what the task asks. */
  async look(args: Arguments, says: string) {
    const done = await this.investments(args);

    expect(done.isError, done.text).toBe(false);
    expect(done.text).toContain(says);

    return done.text;
  }

  /** A write: it goes through, and says what it did. */
  async write(args: Arguments, says: string) {
    const done = await this.investments(args);

    expect(done.isError, done.text).toBe(false);
    expect(done.text).toContain(says);

    return done.text;
  }
}

/** The handle the operation row of a write's answer gives. */
const handleOf = (text: string) => /; operation: (\S+)$/m.exec(text)?.[1] ?? "";

/** The tasks, each with the user's words an agent is given (docs/mcp.md, §5). */
const TASKS = [
  {
    prompt: "What do I hold, what is it worth, and what did I put in and gain?",
    run: async (task: TaskRun) => {
      await task.look({ action: "list" }, "Northbank PEA");
    },
  },
  {
    prompt: "What are my PEA's last operations?",
    run: async (task: TaskRun) => {
      await task.look({ action: "show", account: "Northbank PEA" }, "Northbank PEA");
    },
  },
  {
    prompt: "How is my World Index ETF doing?",
    run: async (task: TaskRun) => {
      await task.look({ action: "show", isin: WORLD }, "World Index ETF");
    },
  },
  {
    prompt: "How has my PEA's value moved over time?",
    run: async (task: TaskRun) => {
      await task.look({ action: "history", account: "Northbank PEA" }, "Northbank PEA");
    },
  },
  {
    prompt:
      "I bought 2.9791 units of the World Index ETF three days ago at 112.4519, with 0.99 of fees.",
    run: async (task: TaskRun) => {
      await task.learn("add_operation", ["negative for a purchase, a fee or a withdrawal"]);
      await task.write(
        {
          action: "add_operation",
          account: "Northbank PEA",
          kind: "purchase",
          day: daysAgo(3),
          isin: WORLD,
          quantity: "2.9791",
          unit_price: "112.4519",
          fees: "0.99",
          amount: "-335.99",
        },
        "Added to Northbank PEA",
      );
    },
  },
  {
    prompt: "My PEA's dividend three days ago was 12.00, not what I entered: correct it.",
    run: async (task: TaskRun) => {
      const added = await task.write(
        {
          action: "add_operation",
          account: "Northbank PEA",
          kind: "dividend",
          day: daysAgo(3),
          isin: WORLD,
          amount: "10.00",
        },
        "Added to Northbank PEA",
      );

      await task.learn("edit_operation", ["given whole as for add"]);
      await task.write(
        {
          action: "edit_operation",
          operation: handleOf(added),
          account: "Northbank PEA",
          kind: "dividend",
          day: daysAgo(3),
          isin: WORLD,
          amount: "12.00",
        },
        "Corrected on Northbank PEA",
      );
    },
  },
  {
    prompt: "That fee I entered was a mistake: delete it.",
    run: async (task: TaskRun) => {
      const added = await task.write(
        {
          action: "add_operation",
          account: "Northbank PEA",
          kind: "fee",
          day: daysAgo(2),
          amount: "-1.50",
        },
        "Added to Northbank PEA",
      );

      await task.learn("delete_operation", ["deletes one and its cash line"]);
      await task.write(
        { action: "delete_operation", operation: handleOf(added) },
        "Deleted, with its cash line, from Northbank PEA",
      );
    },
  },
  {
    prompt: "The World Index ETF closed at 116.40 two days ago: enter it.",
    run: async (task: TaskRun) => {
      await task.learn("enter_price", ["in the security's currency"]);
      await task.write(
        { action: "enter_price", isin: WORLD, day: daysAgo(2), unit_price: "116.40" },
        "116.4",
      );
    },
  },
  {
    prompt: "Remove the price I entered for the World Index ETF two days ago.",
    run: async (task: TaskRun) => {
      await task.learn("delete_price", ["deletes one, by `isin` and `day`"]);
      await task.write(
        { action: "delete_price", isin: WORLD, day: daysAgo(2) },
        "Deleted the price",
      );
    },
  },
];

test("the real tasks that use investments, replayed with their calls, errors and characters read", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(120_000);

  const person = await addUser(app.baseURL, user, personOfItsOwn("investments-tasks"));
  const owner = await data.ownerOf(person.email);

  await data.seed(owner);
  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const { tools } = await client.listTools();
  const listing = JSON.stringify(tools.find((tool) => tool.name === "investments"));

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
      `investments tasks (#547): the listing of investments is ${listing.length} characters.`,
      "| Task | Calls | Errors | Characters read | Tokens (est.) |",
      ...figures,
      "",
    ].join("\n"),
  );
});
