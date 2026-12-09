import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";
import type { Schema } from "effect";

import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// The real tasks of docs/mcp.md §5 ("Measuring") that use `merchants`, replayed through the
// official MCP client and the real OAuth flow on made-up lines of the test's own user (#389), as
// #329 replays those of `lines`. Each task runs the calls an agent makes for it, as a session of
// its own that reads the `merchants` listing first: when the listing does not say what a call
// needs, the agent reads that action's `help`, and the help must say it. The figures (calls,
// errors, characters read) go to the log, so that a pull request that moves a tool's text compares
// them before and after. A script is no model: the wrong calls a model would make are not measured
// here (docs/mcp.md, §5).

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

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = { readonly [key: string]: Schema.Json };

/** The merchants a list or search page gives, by name. */
const namesOf = (text: string) =>
  [...text.matchAll(/^- (.+?)(?: \(payment intermediary\))?: \d+ cleaned labels?/gm)].map(
    ([, name]) => name ?? "",
  );

/** The cleaned labels a merchant's page lists, in its second paragraph. */
function aliasesOf(text: string): Array<string> {
  const [, section = ""] = text.split("\n\n");

  return section
    .split("\n")
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2));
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

  merchants(args: Arguments) {
    return this.call("merchants", args);
  }

  /** What a call needs: read in the listing, or else in the action's help, which must say it. */
  async learn(action: string, needs: ReadonlyArray<string>) {
    const missing = needs.filter(
      (said) => !this.listing.includes(JSON.stringify(said).slice(1, -1)),
    );

    if (missing.length === 0) {
      return;
    }

    const { text, isError } = await this.merchants({ action: "help", about: action });

    expect(isError, text).toBe(false);

    for (const said of missing) {
      expect(text, said).toContain(said);
    }
  }

  /** A search, and the names of the merchants it gives. */
  async find(text: string) {
    const found = await this.merchants({ action: "search", text });
    const names = namesOf(found.text);

    expect(names.length, found.text).toBeGreaterThan(0);

    return names;
  }

  /** One merchant's page. */
  async show(merchant: string) {
    const shown = await this.merchants({ action: "show", merchant });

    expect(shown.isError, shown.text).toBe(false);

    return shown.text;
  }

  /** A write the task ends on: it goes through. */
  async write(args: Arguments) {
    const done = await this.merchants(args);

    expect(done.isError, done.text).toBe(false);
  }
}

/** The tasks, each with the user's words an agent is given (docs/mcp.md, §5). */
const TASKS = [
  {
    prompt: "Who is CB CORNER BISTRO on my statement, and what did I pay there lately?",
    run: async (task: TaskRun) => {
      const [merchant = ""] = await task.find("corner bistro");
      const shown = await task.show(merchant);

      expect(shown).toContain('"CB CORNER BISTRO 0310 RIVERTON"');
    },
  },
  {
    prompt: "Make a merchant Riverside Bakery for the bank label CB RIVERSIDE BAKERY.",
    run: async (task: TaskRun) => {
      await task.write({
        action: "create",
        name: "Riverside Bakery",
        labels: ["CB RIVERSIDE BAKERY"],
      });
    },
  },
  {
    prompt: "Rename Harbor Home to Harbor Home and Garden.",
    run: async (task: TaskRun) => {
      const [merchant = ""] = await task.find("harbor home");

      await task.learn("edit", ["edit: its new name"]);
      await task.write({ action: "edit", merchant, name: "Harbor Home and Garden" });
    },
  },
  {
    prompt: "What I buy at Market Hall goes in Home and garden, under Shopping, by default.",
    run: async (task: TaskRun) => {
      const [merchant = ""] = await task.find("market hall");

      await task.learn("edit", ['"Parent > Child"']);
      await task.write({ action: "edit", merchant, category: "Shopping > Home and garden" });
    },
  },
  {
    prompt: "LNTRN STORES on my statement is Lantern Stores: make them one merchant.",
    run: async (task: TaskRun) => {
      const [away = ""] = await task.find("lntrn");
      const into = (await task.find("lantern")).find((name) => name !== away) ?? "";

      expect(into).not.toBe("");

      await task.learn("merge", ["then deletes `merchant`"]);
      await task.write({ action: "merge", merchant: away, into });
    },
  },
  {
    prompt:
      "My Verdant Pantry online orders are another shop: give them a merchant of their own, Verdant Pantry Online.",
    run: async (task: TaskRun) => {
      const [merchant = ""] = await task.find("verdant");
      const alias = aliasesOf(await task.show(merchant)).find((each) => each.includes("ONLINE"));

      expect(alias).toBeDefined();

      await task.learn("edit", ["made when none has it"]);
      await task.write({
        action: "edit",
        merchant,
        alias: alias ?? "",
        to: "Verdant Pantry Online",
      });
    },
  },
  {
    prompt: "The PayPal payment of 19.99 was to Pixelplay.",
    run: async (task: TaskRun) => {
      const found = await task.call("lines", { action: "search", text: "paypal" });
      const line = /; line: (\S+)$/m.exec(found.text)?.[1] ?? "";

      expect(line, found.text).not.toBe("");

      await task.learn("assign", [
        "the line's handle, exactly as lines gives it",
        "made when none has the name",
      ]);
      await task.write({ action: "assign", line, merchant: "Pixelplay" });
    },
  },
  {
    prompt: "Streamly is no subscription: stop proposing it.",
    run: async (task: TaskRun) => {
      const [merchant = ""] = await task.find("streamly");

      await task.learn("edit", ["false, its payments are no subscription"]);
      await task.write({ action: "edit", merchant, subscription: false });
    },
  },
  {
    prompt: "The 49.72 I pay Bigshop each month is a purchase in 4 instalments.",
    run: async (task: TaskRun) => {
      const [merchant = ""] = await task.find("bigshop");
      const shown = await task.show(merchant);
      const paidOn = /^- (\d{4}-\d{2}-\d{2}), .*49\.72/m.exec(shown)?.[1] ?? "";

      expect(paidOn, shown).not.toBe("");

      await task.learn("edit", ["a day one payment of the series was made", "2 to 36"]);
      await task.write({ action: "edit", merchant, paid_on: paidOn, instalments: 4 });
    },
  },
  {
    prompt: "Delete the merchant Pixel Arcade.",
    run: async (task: TaskRun) => {
      const [merchant = ""] = await task.find("pixel arcade");

      await task.write({ action: "delete", merchant });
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
  line(LAST_MONTH, "03", -4290, "CB CORNER BISTRO 0310 RIVERTON"),
  line(LAST_MONTH, "04", -2318, "CB VERDANT PANTRY 0412 RIVERTON"),
  line(LAST_MONTH, "06", -7500, "CB MARKET HALL 0610 RIVERTON"),
  line(LAST_MONTH, "08", -2500, "CB HARBOR HOME 0810 RIVERTON"),
  line(LAST_MONTH, "09", -9000, "CB LANTERN STORES 0910 RIVERTON"),
  line(LAST_MONTH, "11", -1250, "CB LNTRN STORES 1110 RIVERTON"),
  line(LAST_MONTH, "14", -1999, "CB PAYPAL *PIXELPLAY 14/10"),
  line(LAST_MONTH, "15", -4105, "CB VERDANT PANTRY RIVERTON 1510"),
  line(LAST_MONTH, "18", -3500, "CB PIXEL ARCADE 1810 RIVERTON"),
  line(LAST_MONTH, "20", -999, "PRLV SEPA VERDANT PANTRY ONLINE"),
  // A monthly bill, and a purchase paid in four instalments: both look like subscriptions.
  ...[-5, -4, -3, -2, -1].map((offset) =>
    line(monthFromNow(offset), "02", -1299, "PRLV SEPA STREAMLY"),
  ),
  ...[-5, -4, -3, -2].map((offset) => line(monthFromNow(offset), "05", -4972, "PRLV SEPA BIGSHOP")),
];

test("the real tasks that use merchants, replayed with their calls, errors and characters read", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(120_000);

  const person = await addUser(app.baseURL, user, personOfItsOwn("merchants"));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, "Everyday account");

  const statement: Statement = {
    ...exampleStatement,
    from: `${monthFromNow(-5)}-01`,
    to: `${LAST_MONTH}-28`,
    lines: LINES.map((each, index) => ({ ...each, reference: `MT-${index + 1}` })),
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

  const { tools } = await client.listTools();
  const listing = JSON.stringify(tools.find((tool) => tool.name === "merchants"));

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
      `merchants tasks (#389): the listing of merchants is ${listing.length} characters.`,
      "| Task | Calls | Errors | Characters read | Tokens (est.) |",
      ...figures,
      "",
    ].join("\n"),
  );
});
