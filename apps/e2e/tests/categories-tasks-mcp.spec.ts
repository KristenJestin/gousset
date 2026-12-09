import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import type { Schema } from "effect";

import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";

// The real tasks of docs/mcp.md §5 ("Measuring") that use `categories`, replayed through the
// official MCP client and the real OAuth flow on the default set of categories a user of the
// test's own is given at sign-up (#548), as #329 replays those of `lines`. Each task runs the
// calls an agent makes for it, as a session of its own that reads the `categories` listing first:
// when the listing does not say what a call needs, the agent reads that action's `help`, and the
// help must say it. The figures (calls, errors, characters read) go to the log, so that a pull
// request that moves a tool's text compares them before and after. A script is no model: the wrong
// calls a model would make are not measured here (docs/mcp.md, §5). The tasks run in order, on the
// one user: a later task finds what an earlier one left.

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

  async call(args: Arguments) {
    const result = await this.client.callTool({ name: "categories", arguments: args });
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

    const { text, isError } = await this.call({ action: "help", about: action });

    expect(isError, text).toBe(false);

    for (const said of missing) {
      expect(text, said).toContain(said);
    }
  }

  /** A write the task ends on: it goes through. */
  async write(args: Arguments) {
    const done = await this.call(args);

    expect(done.isError, done.text).toBe(false);

    return done.text;
  }
}

/** The tasks, each with the user's words an agent is given (docs/mcp.md, §5). */
const TASKS = [
  {
    prompt: "Which categories do I have, and what do I spend a month on each?",
    run: async (task: TaskRun) => {
      const listed = await task.call({ action: "list" });

      expect(listed.isError, listed.text).toBe(false);
      expect(listed.text).toContain("- Housing:");
      expect(listed.text).toContain("Other (fallback: unclassified lines go here)");
    },
  },
  {
    prompt: "Add a category Water under Housing.",
    run: async (task: TaskRun) => {
      await task.learn("create", ["the top-level category to go under"]);

      const done = await task.write({ action: "create", name: "Water", parent: "Housing" });

      expect(done).toContain('"Housing > Water"');
    },
  },
  {
    prompt: "Add a category Pets, with the pets icon, in green.",
    run: async (task: TaskRun) => {
      await task.learn("create", ["pets", "green"]);
      await task.write({ action: "create", name: "Pets", icon: "pets", color: "green" });
    },
  },
  {
    prompt: "Rename Bakery to Bakeries.",
    run: async (task: TaskRun) => {
      await task.learn("edit", ["edit: its new name"]);

      const done = await task.write({ action: "edit", category: "Bakery", name: "Bakeries" });

      expect(done).toContain('"Groceries > Bakery" is now "Groceries > Bakeries"');
    },
  },
  {
    prompt: "Put Public transport's monthly budget at 120.",
    run: async (task: TaskRun) => {
      await task.learn("edit", ["a fixed monthly amount"]);
      await task.write({ action: "edit", category: "Public transport", benchmark: "120" });
    },
  },
  {
    prompt: "Market belongs under Eating out, not Groceries.",
    run: async (task: TaskRun) => {
      await task.learn("edit", ["moves it under another top-level category (`parent`)"]);

      const done = await task.write({ action: "edit", category: "Market", parent: "Eating out" });

      expect(done).toContain('"Groceries > Market" is now "Eating out > Market"');
    },
  },
  {
    prompt: "Make a Mortgage category under Housing that takes my loan instalments.",
    run: async (task: TaskRun) => {
      await task.write({ action: "create", name: "Mortgage", parent: "Housing" });
      await task.learn("edit", ["the bank's lines it takes"]);

      const done = await task.write({
        action: "edit",
        category: "Housing > Mortgage",
        operation: "loan",
      });

      expect(done).toContain("takes loan instalments");
    },
  },
  {
    prompt: "I never use Takeaway: put what is in it in Restaurants and remove it.",
    run: async (task: TaskRun) => {
      await task.learn("merge", ["and every merchant's default category on it"]);

      const done = await task.write({ action: "merge", category: "Takeaway", into: "Restaurants" });

      expect(done).toContain('Merged "Eating out > Takeaway" into "Eating out > Restaurants"');
    },
  },
  {
    prompt: "Archive Family for now, and bring it back later.",
    run: async (task: TaskRun) => {
      await task.learn("archive", ["`restore: true` brings it back"]);
      await task.write({ action: "archive", category: "Family" });
      await task.write({ action: "archive", category: "Family", restore: true });
    },
  },
  {
    prompt: "Which of my categories are archived?",
    run: async (task: TaskRun) => {
      await task.write({ action: "archive", category: "Pets" });

      const listed = await task.call({ action: "list", archived: true });

      expect(listed.isError, listed.text).toBe(false);
      expect(listed.text).toMatch(/- Pets \(archived on \d{4}-\d\d-\d\d\)/);
    },
  },
];

test("the real tasks that use categories, replayed with their calls, errors and characters read", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(120_000);

  const person = await addUser(app.baseURL, user, personOfItsOwn("categories"));

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const { tools } = await client.listTools();
  const listing = JSON.stringify(tools.find((tool) => tool.name === "categories"));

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
      `categories tasks (#548): the listing of categories is ${listing.length} characters.`,
      "| Task | Calls | Errors | Characters read | Tokens (est.) |",
      ...figures,
      "",
    ].join("\n"),
  );
});
