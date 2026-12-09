import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { createSubject } from "@gousset/core";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";
import { Effect } from "effect";
import type { Schema } from "effect";

import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// The real tasks of docs/mcp.md §5 ("Measuring") that use `rules`, replayed through the official
// MCP client and the real OAuth flow on made-up lines of the test's own user (#550), as #329 replays
// those of `lines`. Each task runs the calls an agent makes for it, as a session of its own that
// reads the `rules` listing first: when the listing does not say what a call needs, the agent reads
// that action's or field's `help`, and the help must say it. The figures (calls, errors, characters
// read) go to the log, so that a pull request that moves a tool's text compares them before and
// after. A script is no model: the wrong calls a model would make are not measured here
// (docs/mcp.md, §5).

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

/** The id of the rule whose sentence in a `list` has `snippet`. */
function idOf(list: string, snippet: string): string {
  const row = list.split("\n").find((each) => each.includes(snippet)) ?? "";
  const id = /Id: (\S+)$/.exec(row)?.[1] ?? "";

  expect(id, `${snippet}: ${list}`).not.toBe("");

  return id;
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

  rules(args: Arguments) {
    return this.call("rules", args);
  }

  /** What a call needs: read in the listing, or else in the help about `about`, which must say it. */
  async learn(about: string, needs: ReadonlyArray<string>) {
    const missing = needs.filter(
      (said) => !this.listing.includes(JSON.stringify(said).slice(1, -1)),
    );

    if (missing.length === 0) {
      return;
    }

    const { text, isError } = await this.rules({ action: "help", about });

    expect(isError, text).toBe(false);

    for (const said of missing) {
      expect(text, said).toContain(said);
    }
  }

  /** The user's rules. */
  async list() {
    const listed = await this.rules({ action: "list" });

    expect(listed.isError, listed.text).toBe(false);

    return listed.text;
  }

  /** A write the task ends on: it goes through. */
  async write(args: Arguments) {
    const done = await this.rules(args);

    expect(done.isError, done.text).toBe(false);

    return done.text;
  }
}

/** The tasks, each with the user's words an agent is given (docs/mcp.md, §5). */
const TASKS = [
  {
    prompt: "Every SILVERLINE line is Leisure > Culture from now on.",
    run: async (task: TaskRun) => {
      await task.learn("conditions", [
        "label (contains, startsWith, endsWith, eq, notContains; any case)",
      ]);
      await task.write({
        action: "create",
        conditions: [{ field: "label", operator: "contains", value: "SILVERLINE" }],
        category: "Leisure > Culture",
      });
    },
  },
  {
    prompt: "Only the GREENMARKET lines over 50 on my Everyday account are Groceries > Market.",
    run: async (task: TaskRun) => {
      await task.learn("conditions", [
        "amount (eq, neq, gte, lte, gt, lt, between; no sign, in the account's currency: 12.5 for 12.50)",
        "account (eq, neq; by name as `accounts` lists it",
      ]);
      await task.write({
        action: "create",
        conditions: [
          { field: "label", operator: "contains", value: "GREENMARKET" },
          { field: "amount", operator: "gt", value: 50 },
          { field: "account", operator: "eq", value: "Everyday account" },
        ],
        category: "Groceries > Market",
      });
    },
  },
  {
    prompt: "Fuelstop is always Transport > Fuel.",
    run: async (task: TaskRun) => {
      const found = await task.call("merchants", { action: "search", text: "fuelstop" });

      const merchant = /^- (.+?)(?: \(payment intermediary\))?: \d+ cleaned labels?/m.exec(
        found.text,
      )?.[1];

      expect(merchant, found.text).toBeDefined();

      await task.learn("conditions", [
        "merchant: the line's merchant, eq and its name as merchants lists it",
      ]);
      await task.write({
        action: "create",
        conditions: [{ field: "merchant", operator: "eq", value: merchant ?? "" }],
        category: "Transport > Fuel",
      });
    },
  },
  {
    prompt: "Everything I pay Fuelstop goes in the garden shed, under House.",
    run: async (task: TaskRun) => {
      await task.learn("subject", ["the subject it attaches, by its path or its own name"]);
      await task.write({
        action: "create",
        conditions: [{ field: "label", operator: "contains", value: "FUELSTOP" }],
        subject: "House > Garden shed",
      });
    },
  },
  {
    prompt: "What would my Greenmarket rule change on the lines I already have?",
    run: async (task: TaskRun) => {
      const rule = idOf(await task.list(), "GREENMARKET");
      const shown = await task.rules({ action: "show", rule });

      expect(shown.isError, shown.text).toBe(false);
      expect(shown.text).toContain("would change");
    },
  },
  {
    prompt: "Put the Fuelstop rule with the garden shed first.",
    run: async (task: TaskRun) => {
      const rule = idOf(await task.list(), "attach subject House > Garden shed");

      await task.learn("edit", ["`place` (from 1)"]);
      await task.write({ action: "edit", rule, place: 1 });
    },
  },
  {
    prompt: "Apply my Greenmarket rule to the lines I already have.",
    run: async (task: TaskRun) => {
      const rule = idOf(await task.list(), "GREENMARKET");

      await task.learn("apply_to_past", [
        "which leaves earlier rules' lines, and hand-classified ones unless `include_by_hand: true`",
      ]);

      const applied = await task.write({ action: "apply_to_past", rule });

      expect(applied).toContain("to the lines already there");
    },
  },
  {
    prompt: "Turn off my Silverline rule for now.",
    run: async (task: TaskRun) => {
      const rule = idOf(await task.list(), "SILVERLINE");

      await task.write({ action: "disable", rule });
    },
  },
  {
    prompt: "Delete my Silverline rule.",
    run: async (task: TaskRun) => {
      const rule = idOf(await task.list(), "SILVERLINE");

      await task.write({ action: "delete", rule });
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
  line(LAST_MONTH, "03", -3200, "CB GREENMARKET 0310 RIVERTON"),
  line(LAST_MONTH, "17", -6800, "CB GREENMARKET 1710 RIVERTON"),
  line(LAST_MONTH, "05", -5500, "CB FUELSTOP 0510 RIVERTON"),
  line(LAST_MONTH, "12", -1100, "CB SILVERLINE CINEMA 1210 RIVERTON"),
  line(LAST_MONTH, "20", -450, "CB CORNER BAKERY 2010 RIVERTON"),
];

test("the real tasks that use rules, replayed with their calls, errors and characters read", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(120_000);

  const person = await addUser(app.baseURL, user, personOfItsOwn("rules"));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, "Everyday account");

  const statement: Statement = {
    ...exampleStatement,
    from: `${monthFromNow(-5)}-01`,
    to: `${LAST_MONTH}-28`,
    lines: LINES.map((each, index) => ({ ...each, reference: `RT-${index + 1}` })),
  };

  const done = await imports.importFile(owner, accountId, statementFile("ofx", statement));

  expect(done.status).toBe("done");

  // The subject the fourth task attaches: made in Gousset, as the user does, not by an agent.
  const house = await Effect.runPromise(
    createSubject(owner, { name: "House" }).pipe(Effect.provide(data.layer)),
  );

  await Effect.runPromise(
    createSubject(owner, { name: "Garden shed", parentId: house.id }).pipe(
      Effect.provide(data.layer),
    ),
  );

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const { tools } = await client.listTools();
  const listing = JSON.stringify(tools.find((tool) => tool.name === "rules"));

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
      `rules tasks (#550): the listing of rules is ${listing.length} characters.`,
      "| Task | Calls | Errors | Characters read | Tokens (est.) |",
      ...figures,
      "",
    ].join("\n"),
  );
});
