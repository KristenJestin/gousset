import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { account } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";

import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// The real tasks of docs/mcp.md §5 ("Measuring") that use `lines`, replayed through the official
// MCP client and the real OAuth flow on made-up lines of the test's own user (#329). Each task runs
// the calls an agent makes for it, as a session of its own that reads the `lines` listing first:
// when the listing does not say what a call needs, the agent reads that action's `help`, and the
// help must say it. The figures (calls, errors, characters read) go to the log, so that a pull
// request that moves a tool's text compares them before and after. A script is no model: the wrong
// calls a model would make are not measured here (docs/mcp.md, §5).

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

type Share = { readonly category: string; readonly amount: string };

type Arguments = { readonly [key: string]: string | ReadonlyArray<Share> };

/** The handles a search result gives, in order (newest first). */
const handlesOf = (text: string) =>
  [...text.matchAll(/; line: (\S+)$/gm)].map(([, id]) => id ?? "");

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

  async lines(args: Arguments) {
    const result = await this.client.callTool({ name: "lines", arguments: args });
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

    const { text, isError } = await this.lines({ action: "help", about: action });

    expect(isError, text).toBe(false);

    for (const said of missing) {
      expect(text, said).toContain(said);
    }
  }

  /** A search, and the handles it gives. */
  async find(text: string) {
    const found = await this.lines({ action: "search", text });
    const handles = handlesOf(found.text);

    expect(handles.length, found.text).toBeGreaterThan(0);

    return handles;
  }

  /** A write the task ends on: it goes through. */
  async write(args: Arguments) {
    const done = await this.lines(args);

    expect(done.isError, done.text).toBe(false);
  }
}

/** The tasks, each with the user's words an agent is given (docs/mcp.md, §5). */
const TASKS = [
  {
    prompt: "When did I last pay Corner Bistro?",
    run: async (task: TaskRun) => {
      await task.find("corner bistro");
    },
  },
  {
    prompt: "What was this 42.90 I paid, and which import brought it?",
    run: async (task: TaskRun) => {
      await task.learn("search", ['a -42.90 EUR payment matches "amount_min":"40"']);

      const found = await task.lines({
        action: "search",
        amount_min: "42.90",
        amount_max: "42.90",
      });

      const [line = ""] = handlesOf(found.text);

      expect(line, found.text).not.toBe("");

      const shown = await task.lines({ action: "show", line });

      expect(shown.text).toContain("Imported from ");
    },
  },
  {
    prompt: "Put the Lantern Stores purchase in Home and garden, under Shopping.",
    run: async (task: TaskRun) => {
      const [line = ""] = await task.find("lantern stores");

      await task.learn("classify", ['"Parent > Child" names a child']);
      await task.write({
        action: "classify",
        line,
        kind: "expense",
        category: "Shopping > Home and garden",
      });
    },
  },
  {
    prompt: "Split the 75 at Market Hall: 30 of groceries, 45 for the home and garden.",
    run: async (task: TaskRun) => {
      const [line = ""] = await task.find("market hall");

      await task.learn("split", ["adding up to the line's absolute amount"]);
      await task.write({
        action: "split",
        line,
        shares: [
          { category: "Groceries", amount: "30" },
          { category: "Shopping > Home and garden", amount: "45" },
        ],
      });
    },
  },
  {
    prompt:
      "The two Harbor Home payments, 25 and 50 on two accounts, are one purchase of 75: count it once.",
    run: async (task: TaskRun) => {
      const [line = "", into = ""] = await task.find("harbor home");

      await task.learn("link", ["a payment if its money goes the same way"]);
      await task.write({ action: "link", line, into });
    },
  },
  {
    prompt: "Sam Example sent me 20 back for the Harbor Home purchase: it lowers what it cost.",
    run: async (task: TaskRun) => {
      const [line = ""] = await task.find("sam example");
      const [into = ""] = await task.find("harbor home");

      await task.learn("link", ["a payment if its money goes the same way"]);
      await task.write({ action: "link", line, into });
    },
  },
  {
    prompt:
      "The 40 I sent to my Projects savings went into it: it is a transfer, not spending. That account is kept by its balance.",
    run: async (task: TaskRun) => {
      const [line = ""] = await task.find("livret projets");

      await task.learn("pair", [
        "With `account` in place of `other`, an account kept by its balance",
      ]);
      await task.write({ action: "pair", line, account: "Projects savings" });
    },
  },
  {
    prompt: "The 30 that came back from PixelPlay is no refund: it is income.",
    run: async (task: TaskRun) => {
      const [line = ""] = await task.find("pixelplay");

      await task.learn("refuse_refund", [
        "a line coming back that show proposes as a refund is none",
      ]);
      await task.write({ action: "refuse_refund", line });
    },
  },
];

/** The tasks' lines, as two banks wrote them: every name and amount is invented. */
const EVERYDAY: ReadonlyArray<Omit<StatementLine, "reference">> = [
  { bookedOn: `${LAST_MONTH}-03`, amountMinor: -4290, label: "CB CORNER BISTRO 0310 RIVERTON" },
  { bookedOn: `${LAST_MONTH}-05`, amountMinor: -9000, label: "CB LANTERN STORES 0510 RIVERTON" },
  { bookedOn: `${LAST_MONTH}-06`, amountMinor: -7500, label: "CB MARKET HALL 0610 RIVERTON" },
  { bookedOn: `${LAST_MONTH}-08`, amountMinor: -2500, label: "CB HARBOR HOME 0810 RIVERTON" },
  {
    bookedOn: `${LAST_MONTH}-10`,
    amountMinor: 2000,
    label: "VIR SEPA RECU /DE SAM EXAMPLE /MOTIF HOME",
  },
  { bookedOn: `${LAST_MONTH}-12`, amountMinor: -4000, label: "VIR VERS LIVRET PROJETS" },
  { bookedOn: `${LAST_MONTH}-14`, amountMinor: -9000, label: "CARD PIXELPLAY STORE" },
  { bookedOn: `${LAST_MONTH}-15`, amountMinor: 3000, label: "CARD PIXELPLAY STORE" },
];

const TRAVEL: ReadonlyArray<Omit<StatementLine, "reference">> = [
  { bookedOn: `${LAST_MONTH}-08`, amountMinor: -5000, label: "CB HARBOR HOME 0810 RIVERTON" },
];

async function importInto(
  owner: string,
  name: string,
  lines: ReadonlyArray<Omit<StatementLine, "reference">>,
) {
  const accountId = await imports.createAccount(owner, name);

  const statement: Statement = {
    ...exampleStatement,
    from: `${LAST_MONTH}-01`,
    to: `${LAST_MONTH}-28`,
    lines: lines.map((line, index) => ({ ...line, reference: `${name}-${index + 1}` })),
  };

  const done = await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", statement, `${name}.ofx`),
  );

  expect(done.status, name).toBe("done");
}

test("the real tasks that use lines, replayed with their calls, errors and characters read", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(120_000);

  const person = await addUser(app.baseURL, user, personOfItsOwn("tasks"));
  const owner = await data.ownerOf(person.email);

  await importInto(owner, "Everyday account", EVERYDAY);
  await importInto(owner, "Travel card", TRAVEL);
  await data.asUser(owner, (transaction) =>
    transaction.insert(account).values({
      userId: owner,
      name: "Projects savings",
      kind: "savings",
      mode: "balance",
      currency: "EUR",
      openingBalanceMinor: 0,
    }),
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
  const listing = JSON.stringify(tools.find((tool) => tool.name === "lines"));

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
      `lines tasks (#329): the listing of lines is ${listing.length} characters.`,
      "| Task | Calls | Errors | Characters read | Tokens (est.) |",
      ...figures,
      "",
    ].join("\n"),
  );
});
