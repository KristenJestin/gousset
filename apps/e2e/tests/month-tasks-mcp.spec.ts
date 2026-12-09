import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";
import type { Schema } from "effect";

import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// The real tasks of docs/mcp.md §5 ("Measuring") that use `month`, replayed through the official
// MCP client and the real OAuth flow on made-up lines of the test's own user (#549), as #329
// replays those of `lines`. Each task runs the calls an agent makes for it, as a session of its own
// that reads the `month` listing first: when the listing does not say what a call needs, the agent
// reads that action's `help`, and the help must say it. The figures (calls, errors, characters
// read) go to the log, so that a pull request that moves a tool's text compares them before and
// after. A script is no model: the wrong calls a model would make are not measured here
// (docs/mcp.md, §5).
//
// The MCP door reads today from the server's clock: every month is computed from the run's today.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** The month `offset` months from the current one, `YYYY-MM`, as the server's clock reads it. */
function monthFromNow(offset: number): string {
  const now = new Date();

  return new Date(Date.UTC(now.getFullYear(), now.getMonth() + offset, 1))
    .toISOString()
    .slice(0, 7);
}

const LAST_MONTH = monthFromNow(-1);

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

type Arguments = { readonly [key: string]: Schema.Json };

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

  async month(args: Arguments) {
    const result = await this.client.callTool({ name: "month", arguments: args });
    const [first] = result.content ?? [];
    const text = first?.type === "text" ? first.text : "";
    const isError = result.isError === true;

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

    const { text, isError } = await this.month({ action: "help", about: action });

    expect(isError, text).toBe(false);

    for (const said of missing) {
      expect(text, said).toContain(said);
    }
  }

  /** A read: it goes through, and says what the task asks. */
  async look(args: Arguments, says: string) {
    const done = await this.month(args);

    expect(done.isError, done.text).toBe(false);
    expect(done.text).toContain(says);

    return done.text;
  }
}

/** The tasks, each with the user's words an agent is given (docs/mcp.md, §5). */
const TASKS = [
  {
    prompt: "How did my month go?",
    run: async (task: TaskRun) => {
      await task.look({ action: "summary" }, "The month ");
    },
  },
  {
    prompt: "What is left of last month?",
    run: async (task: TaskRun) => {
      await task.look({ action: "summary", month: LAST_MONTH }, `The month ${LAST_MONTH}, in EUR`);
    },
  },
  {
    prompt: "Where did my money go last month?",
    run: async (task: TaskRun) => {
      await task.look(
        { action: "spending", month: LAST_MONTH },
        `Where the money went in ${LAST_MONTH}, by category`,
      );
    },
  },
  {
    prompt: "Which shops did I spend the most at last month?",
    run: async (task: TaskRun) => {
      await task.look(
        { action: "spending", by: "merchant", month: LAST_MONTH },
        `Where the money went in ${LAST_MONTH}, by merchant`,
      );
    },
  },
  {
    prompt: "What did my subjects cost last month?",
    run: async (task: TaskRun) => {
      await task.learn("spending", ["an expense counts whole in each of its subjects"]);
      await task.look(
        { action: "spending", by: "subject", month: LAST_MONTH },
        `Where the money went in ${LAST_MONTH}, by subject`,
      );
    },
  },
  {
    prompt: "Show me my biggest shop's spending last month, day by day.",
    run: async (task: TaskRun) => {
      const spent = await task.look(
        { action: "spending", by: "merchant", month: LAST_MONTH },
        "\n- ",
      );

      const name =
        [...spent.matchAll(/^- (.+?): spent /gm)]
          .map(([, row]) => row ?? "")
          .find((row) => row !== "no merchant") ?? "";

      expect(name, spent).not.toBe("");

      await task.look(
        { action: "days", by: "merchant", name, month: LAST_MONTH },
        `${name} (merchant) in ${LAST_MONTH}`,
      );
    },
  },
  {
    prompt: "Which subscriptions do I pay, and did a price rise?",
    run: async (task: TaskRun) => {
      await task.learn("subscriptions", ["the prices that rose"]);
      await task.look(
        { action: "subscriptions", month: LAST_MONTH },
        `Subscriptions of ${LAST_MONTH}`,
      );
    },
  },
  {
    prompt: "Which of my purchases are paid in instalments?",
    run: async (task: TaskRun) => {
      await task.learn("subscriptions", ["the purchases paid in instalments"]);
      await task.look(
        { action: "subscriptions", month: LAST_MONTH },
        `Subscriptions of ${LAST_MONTH}`,
      );
    },
  },
  {
    prompt: "Am I spending more than usual?",
    run: async (task: TaskRun) => {
      await task.look(
        { action: "benchmarks", month: LAST_MONTH },
        `Benchmarks of ${LAST_MONTH}, in EUR`,
      );
    },
  },
];

const line = (month: string, day: string, amountMinor: number, label: string) => ({
  bookedOn: `${month}-${day}`,
  amountMinor,
  label,
});

/** The tasks' lines, as one bank wrote them: every name, label and amount is invented. */
const LINES: ReadonlyArray<Omit<StatementLine, "reference">> = [
  line(LAST_MONTH, "01", 200_000, "VIR SEPA SALARY EXAMPLE"),
  line(LAST_MONTH, "06", -7500, "CB MARKET HALL 0610 RIVERTON"),
  line(LAST_MONTH, "09", -9000, "CB LANTERN STORES 0910 RIVERTON"),
  // A monthly bill, and a purchase paid in four instalments: both look like subscriptions.
  ...[-5, -4, -3, -2, -1].map((offset) =>
    line(monthFromNow(offset), "02", -1299, "PRLV SEPA STREAMLY"),
  ),
  ...[-5, -4, -3, -2].map((offset) => line(monthFromNow(offset), "05", -4972, "PRLV SEPA BIGSHOP")),
];

test("the real tasks that use month, replayed with their calls, errors and characters read", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(120_000);

  const person = await addUser(app.baseURL, user, personOfItsOwn("month"));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, "Everyday account");

  const statement: Statement = {
    ...exampleStatement,
    from: `${monthFromNow(-5)}-01`,
    to: `${LAST_MONTH}-28`,
    lines: LINES.map((each, index) => ({ ...each, reference: `MO-${index + 1}` })),
  };

  const done = await imports.importFile(owner, accountId, statementFile("ofx", statement));

  expect(done.status).toBe("done");

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadOnly,
    scope: "read",
    clientId: mcpClientId,
  });

  const { tools } = await client.listTools();
  const listing = JSON.stringify(tools.find((tool) => tool.name === "month"));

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
      `month tasks (#549): the listing of month is ${listing.length} characters.`,
      "| Task | Calls | Errors | Characters read | Tokens (est.) |",
      ...figures,
      "",
    ].join("\n"),
  );
});
