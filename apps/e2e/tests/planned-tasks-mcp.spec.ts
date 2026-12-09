import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";
import type { Schema } from "effect";

import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// The real tasks of docs/mcp.md section 5 ("Measuring") that use `planned`, replayed through the
// official MCP client and the real OAuth flow on a user of the test's own (#546), as #329 replays
// those of `lines`. Each task runs the calls an agent makes for it, as a session of its own that
// reads the `planned` listing first: when the listing does not say what a call needs, the agent
// reads that action's or field's `help`, and the help must say it. The figures (calls, errors,
// characters read) go to the log, so that a pull request that moves a tool's text compares them
// before and after. The door reads today from the server's clock, which `fixDay` does not reach:
// every date here is computed from the run's own today. A script is no model: the wrong calls a
// model would make are not measured here (docs/mcp.md, section 5).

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

/** The last day of a month, `YYYY-MM-DD`. */
function lastDayOf(month: string): string {
  const [year = 0, number = 0] = month.split("-").map(Number);

  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}

const LAST_MONTH = monthFromNow(-1);
const NEXT_MONTH = monthFromNow(1);

/** Today as the server's clock reads it, the day the tasks that end or pause start from. */
const TODAY = new Date().toISOString().slice(0, 10);

const ACCOUNT = "Everyday account";

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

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

  async call(tool: string, args: Arguments) {
    const result = await this.client.callTool({ name: tool, arguments: args });
    const [first] = result.content ?? [];
    const text = first?.type === "text" ? first.text : "";
    const isError = result.isError === true;

    this.calls += 1;
    this.read += text.length;
    this.errors += isError ? 1 : 0;

    return { text, isError };
  }

  planned(args: Arguments) {
    return this.call("planned", args);
  }

  /** What a call needs: read in the listing, or else in the help about `about`, which must say it. */
  async learn(about: string, needs: ReadonlyArray<string>) {
    const missing = needs.filter(
      (said) => !this.listing.includes(JSON.stringify(said).slice(1, -1)),
    );

    if (missing.length === 0) {
      return;
    }

    const { text, isError } = await this.planned({ action: "help", about });

    expect(isError, text).toBe(false);

    for (const said of missing) {
      expect(text, said).toContain(said);
    }
  }

  /** A call of the task, read or write: it must not be refused. */
  async write(args: Arguments) {
    const done = await this.planned(args);

    expect(done.isError, done.text).toBe(false);

    return done.text;
  }
}

/** The tasks, each with the user's words an agent is given (docs/mcp.md, section 5). */
const TASKS = [
  {
    prompt: "I pay Mobileco 9.99 a month for my phone, since the 1st of last month.",
    run: async (task: TaskRun) => {
      await task.write({
        action: "create",
        name: "Phone - Mobileco",
        account: ACCOUNT,
        kind: "expense",
        amount: "9.99",
        rhythm: "monthly",
        starts_on: `${LAST_MONTH}-01`,
      });
    },
  },
  {
    prompt:
      "My salary of about 2150 comes on the last business day of each month, give or take 5%.",
    run: async (task: TaskRun) => {
      await task.learn("create", ["last_business_day", '"5%"']);
      await task.write({
        action: "create",
        name: "Salary - Example Corp",
        account: ACCOUNT,
        kind: "income",
        amount: "2150",
        approx: "5%",
        rhythm: "monthly",
        day_rule: "last_business_day",
        starts_on: lastDayOf(LAST_MONTH),
      });
    },
  },
  {
    prompt: "What is due this month?",
    run: async (task: TaskRun) => {
      const shown = await task.write({ action: "month" });

      expect(shown).toContain("Phone - Mobileco");
    },
  },
  {
    prompt: "When is my salary expected?",
    run: async (task: TaskRun) => {
      const shown = await task.write({ action: "show", name: "Salary - Example Corp" });

      expect(shown).toContain("Salary - Example Corp");
    },
  },
  {
    prompt: "My internet goes up to 29.99 from the 5th of next month.",
    run: async (task: TaskRun) => {
      await task.learn("amount_from", ["edit: the day amount and approx take effect"]);
      await task.write({
        action: "edit",
        name: "Internet - Netco",
        amount: "29.99",
        amount_from: `${NEXT_MONTH}-05`,
      });
    },
  },
  {
    prompt: "I will not pay the phone next month: skip it.",
    run: async (task: TaskRun) => {
      await task.write({ action: "skip", name: "Phone - Mobileco", on: `${NEXT_MONTH}-01` });
    },
  },
  {
    prompt: "Pause my gym membership while I travel.",
    run: async (task: TaskRun) => {
      await task.write({ action: "pause", name: "Gym - Fitclub" });
    },
  },
  {
    prompt: "I cancelled the gym for good: stop expecting it.",
    run: async (task: TaskRun) => {
      await task.learn("end", ["A pause ends with it"]);
      await task.write({ action: "end", name: "Gym - Fitclub", on: TODAY });
    },
  },
  {
    prompt: "The 12.50 Mobileco roaming charge last month was my phone payment: mark it paid.",
    run: async (task: TaskRun) => {
      const found = await task.call("lines", { action: "search", text: "roaming" });
      const line = /; line: (\S+)$/m.exec(found.text)?.[1] ?? "";

      expect(line, found.text).not.toBe("");

      await task.learn("link", ["the line's handle, as lines gives it"]);
      await task.write({ action: "link", name: "Phone - Mobileco", on: `${LAST_MONTH}-01`, line });
    },
  },
  {
    prompt: "I live in Belgium now: use its public holidays.",
    run: async (task: TaskRun) => {
      await task.learn("set_country", ["a code whose holidays Gousset does not know is refused"]);
      await task.write({ action: "set_country", country: "BE" });
    },
  },
  {
    prompt: "Delete the Old gym payment, I made it by mistake.",
    run: async (task: TaskRun) => {
      await task.learn("delete", ["the lines that paid it are paid by none"]);
      await task.write({ action: "delete", name: "Old gym payment" });
    },
  },
];

const line = (day: string, amountMinor: number, label: string) => ({
  bookedOn: `${LAST_MONTH}-${day}`,
  amountMinor,
  label,
});

/** The tasks' lines, as one bank wrote them: every name, label and amount is invented. */
const LINES: ReadonlyArray<Omit<StatementLine, "reference">> = [
  line("20", -1250, "CB MOBILECO ROAMING 2010"),
  line("12", -450, "CB CORNER BISTRO 1210"),
];

/** Payments the tasks change, made before them with the tool itself. */
const BEFORE: ReadonlyArray<Arguments> = [
  {
    name: "Internet - Netco",
    amount: "24.99",
    starts_on: `${monthFromNow(-3)}-05`,
  },
  { name: "Gym - Fitclub", amount: "29.00", starts_on: `${monthFromNow(-2)}-10` },
  { name: "Old gym payment", amount: "19.00", starts_on: `${monthFromNow(-2)}-10` },
].map((each) => ({
  action: "create",
  account: ACCOUNT,
  kind: "expense",
  rhythm: "monthly",
  ...each,
}));

test("the real tasks that use planned, replayed with their calls, errors and characters read", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(120_000);

  const person = await addUser(app.baseURL, user, personOfItsOwn("planned-tasks"));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, ACCOUNT);

  const statement: Statement = {
    ...exampleStatement,
    from: `${LAST_MONTH}-01`,
    to: `${LAST_MONTH}-28`,
    lines: LINES.map((each, index) => ({ ...each, reference: `PT-${index + 1}` })),
  };

  const done = await imports.importFile(owner, accountId, statementFile("ofx", statement));

  expect(done.status).toBe("done");

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  for (const args of BEFORE) {
    const made = await client.callTool({ name: "planned", arguments: args });

    expect(made.isError, JSON.stringify(made.content)).not.toBe(true);
  }

  const { tools } = await client.listTools();
  const listing = JSON.stringify(tools.find((tool) => tool.name === "planned"));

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
      `planned tasks (#546): the listing of planned is ${listing.length} characters.`,
      "| Task | Calls | Errors | Characters read | Tokens (est.) |",
      ...figures,
      "",
    ].join("\n"),
  );
});
