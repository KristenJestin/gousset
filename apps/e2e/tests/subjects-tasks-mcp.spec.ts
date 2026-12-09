import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { merchantKey } from "@gousset/core";
import {
  account,
  category,
  entry,
  entryPart,
  merchant,
  merchantAlias,
  statementLine,
} from "@gousset/db/schema/ledger";
import { and, eq } from "drizzle-orm";
import type { Schema } from "effect";

import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// The real tasks of docs/mcp.md §5 ("Measuring") that use `subjects`, replayed through the official
// MCP client and the real OAuth flow on made-up lines of the test's own user (#388), as #329 did for
// `lines`. Each task runs the calls an agent makes for it, as a session of its own that reads the
// `subjects` listing first: when the listing does not say what a call needs, the agent reads that
// action's `help`, and the help must say it. The figures (calls, errors, characters read) go to the
// log, so that a pull request that moves a tool's text compares them before and after. A script is
// no model: the wrong calls a model would make are not measured here (docs/mcp.md, §5).

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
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
const TWO_MONTHS_AGO = monthFromNow(-2);

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = { readonly [key: string]: Schema.Json };

/** What a result writes after `marker` on each of its rows: line handles or expense ids. */
const idsAfter = (text: string, marker: string) =>
  [...text.matchAll(new RegExp(`; ${marker}: (\\S+)$`, "gm"))].map(([, id]) => id ?? "");

/** The id a row of `label` writes after `marker`; never the header, which may name it too. */
function idOf(text: string, label: string, marker: string) {
  const row =
    text.split("\n").find((each) => each.startsWith("- ") && each.includes(`"${label}"`)) ?? "";

  const [id = ""] = idsAfter(row, marker);

  expect(id, `${label} in ${text}`).not.toBe("");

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

  async call(name: string, args: Arguments) {
    const result = await this.client.callTool({ name, arguments: args });
    const [first] = result.content ?? [];
    const text = first?.type === "text" ? first.text : "";
    const isError = result.isError === true;

    this.calls += 1;
    this.read += text.length;
    this.errors += isError ? 1 : 0;

    return { text, isError };
  }

  /** A call the task needs answered. */
  async answer(name: string, args: Arguments) {
    const done = await this.call(name, args);

    expect(done.isError, done.text).toBe(false);

    return done.text;
  }

  /** What a call needs: read in the listing, or else in the action's help, which must say it. */
  async learn(action: string, needs: ReadonlyArray<string>) {
    const missing = needs.filter(
      (said) => !this.listing.includes(JSON.stringify(said).slice(1, -1)),
    );

    if (missing.length === 0) {
      return;
    }

    const text = await this.answer("subjects", { action: "help", about: action });

    for (const said of missing) {
      expect(text, said).toContain(said);
    }
  }

  /** A line's handle, from a search of its label. */
  async handleOf(label: string) {
    const found = await this.answer("lines", { action: "search", text: label });

    return idOf(found, label, "line");
  }
}

/** The tasks, each with the user's words an agent is given (docs/mcp.md, §5). */
const TASKS = [
  {
    prompt: "Make a subject for the van, and put every Fuelstop expense in it, the past ones too.",
    run: async (task: TaskRun) => {
      await task.learn("create", ["`attach_past: true` attaches their past ones too"]);

      const made = await task.answer("subjects", {
        action: "create",
        name: "Van",
        merchants: ["Fuelstop"],
        attach_past: true,
      });

      expect(made).toContain("2 past expense(s) of theirs attached now.");
    },
  },
  {
    prompt: "What did the van cost this year?",
    run: async (task: TaskRun) => {
      expect(await task.answer("subjects", { action: "show", subject: "Van" })).toContain(
        "Subject: Van.",
      );
    },
  },
  {
    prompt: "What has the house cost since I made it?",
    run: async (task: TaskRun) => {
      await task.learn("show", ['or "all" for all time']);
      expect(
        await task.answer("subjects", { action: "show", subject: "House", period: "all" }),
      ).toContain("Subject: House. Period: all time");
    },
  },
  {
    prompt: "Put the Greenmarket run in the garden shed, under House.",
    run: async (task: TaskRun) => {
      const line = await task.handleOf("GREENMARKET");

      await task.learn("attach", ['by its path ("House > Garden shed")', "lines search gives"]);
      expect(
        await task.answer("subjects", {
          action: "attach",
          subject: "House > Garden shed",
          lines: [line],
        }),
      ).toContain("Attached 1 expense(s)");
    },
  },
  {
    prompt:
      "My Alps trip ran from the 15th to the 24th of last month: the lodge goes in it, never the cable car.",
    run: async (task: TaskRun) => {
      await task.learn("create", ["the first day of its dates, YYYY-MM-DD"]);
      await task.answer("subjects", {
        action: "create",
        name: "Alps 2026",
        starts_on: `${LAST_MONTH}-15`,
        ends_on: `${LAST_MONTH}-24`,
      });
      await task.learn("show", ['or "all" for all time']);

      const shown = await task.answer("subjects", {
        action: "show",
        subject: "Alps 2026",
        period: "all",
      });

      const lodge = idOf(shown, "ALPINE LODGE", "expense");
      const cableCar = idOf(shown, "CABLE CAR", "expense");

      await task.learn("attach", [
        "`attach` `expenses` (the ids show writes)",
        "`decline: true` declines proposals, remembered",
      ]);
      await task.answer("subjects", { action: "attach", subject: "Alps 2026", expenses: [lodge] });
      expect(
        await task.answer("subjects", {
          action: "attach",
          subject: "Alps 2026",
          expenses: [cableCar],
          decline: true,
        }),
      ).toContain("Declined 1 proposal(s) for Alps 2026");
    },
  },
  {
    prompt:
      "Example Consulting pays back the Riverton trip, and their transfer came in: count it as what pays it back.",
    run: async (task: TaskRun) => {
      await task.learn("edit", ['`payback_from` (who pays it back) turns "paid back" on']);
      await task.answer("subjects", {
        action: "edit",
        subject: "Riverton trip",
        payback_from: "Example Consulting",
      });

      const shown = await task.answer("subjects", {
        action: "show",
        subject: "Riverton trip",
        period: "all",
      });

      const line = idOf(shown, "VIR EXAMPLE CONSULTING NOTE DE FRAIS", "line");

      await task.learn("attach_payback", ["`attach_payback` `lines` (handles of lines coming in"]);
      expect(
        await task.answer("subjects", {
          action: "attach_payback",
          subject: "Riverton trip",
          lines: [line],
        }),
      ).toContain("Attached 1 line(s) to Riverton trip as what pays it back.");
    },
  },
  {
    prompt: "What am I still waiting to be paid back for?",
    run: async (task: TaskRun) => {
      await task.learn("list", ["`list` with `waiting: true`"]);
      expect(await task.answer("subjects", { action: "list", waiting: true })).toContain(
        "Shared holiday",
      );
    },
  },
  {
    prompt: "The garden shed is worth 8,500, bought with the home loan.",
    run: async (task: TaskRun) => {
      // edit's help sends to create's for the fields they share, which is where an agent reads them.
      await task.learn("create", [
        'what it is worth, a decimal from 0 in currency ("12000", "8500.50")',
        "the loan accounts it is bought with",
      ]);
      expect(
        await task.answer("subjects", {
          action: "edit",
          subject: "Garden shed",
          value: "8500",
          loans: ["Home loan"],
        }),
      ).toContain("Home loan");
    },
  },
  {
    prompt: "Delete the subject Spring trip 2024: that trip never happened.",
    run: async (task: TaskRun) => {
      await task.learn("delete", ["show says first what keeps it, or what goes with it"]);

      const shown = await task.answer("subjects", { action: "show", subject: "Spring trip 2024" });

      expect(shown).toContain('subjects {"action":"delete","subject":"Spring trip 2024"}');
      expect(
        await task.answer("subjects", { action: "delete", subject: "Spring trip 2024" }),
      ).toContain("Deleted the subject Spring trip 2024 for good");
    },
  },
];

/** A line to seed: the day, its amount in cents (out negative), its label. */
type Seeded = readonly [day: string, minor: number, label: string];

/** The tasks' lines, each of one entry in its kind's fallback: every name and amount is invented. */
const LINES: ReadonlyArray<Seeded> = [
  [`${TWO_MONTHS_AGO}-05`, -12_000, "CB RAILWAYS"],
  [`${TWO_MONTHS_AGO}-06`, -9000, "CB GRAND HOTEL"],
  [`${TWO_MONTHS_AGO}-10`, -5200, "FUELSTOP"],
  [`${TWO_MONTHS_AGO}-14`, -6000, "CB LAKE CABIN"],
  [`${LAST_MONTH}-04`, -4500, "FUELSTOP"],
  [`${LAST_MONTH}-08`, 21_000, "VIR EXAMPLE CONSULTING NOTE DE FRAIS"],
  [`${LAST_MONTH}-12`, -8000, "GREENMARKET"],
  [`${LAST_MONTH}-18`, -3100, "ALPINE LODGE"],
  [`${LAST_MONTH}-20`, -1900, "CABLE CAR"],
];

function seed(owner: string) {
  return data.asUser(owner, async (transaction) => {
    const [everyday] = await transaction
      .insert(account)
      .values({ userId: owner, name: "Everyday account", kind: "current", currency: "EUR" })
      .returning({ id: account.id });

    await transaction
      .insert(account)
      .values({ userId: owner, name: "Home loan", kind: "loan", currency: "EUR" });

    const [station] = await transaction
      .insert(merchant)
      .values({ userId: owner, name: "Fuelstop" })
      .returning({ id: merchant.id });

    if (everyday === undefined || station === undefined) {
      throw new Error("The account or the merchant was not made.");
    }

    await transaction.insert(merchantAlias).values({
      userId: owner,
      merchantId: station.id,
      alias: merchantKey("FUELSTOP", null) ?? "FUELSTOP",
    });

    for (const [bookedOn, amountMinor, label] of LINES) {
      const kind = amountMinor < 0 ? "expense" : "income";

      const [fallback] = await transaction
        .select({ id: category.id })
        .from(category)
        .where(and(eq(category.kind, kind), eq(category.isFallback, true)));

      const [line] = await transaction
        .insert(statementLine)
        .values({
          userId: owner,
          accountId: everyday.id,
          source: "manual",
          bookedOn,
          amountMinor,
          label,
        })
        .returning({ id: statementLine.id });

      const [written] = await transaction
        .insert(entry)
        .values({
          userId: owner,
          kind,
          happenedOn: bookedOn,
          categoryId: fallback?.id ?? "",
          classifiedBy: "default",
        })
        .returning({ id: entry.id });

      if (line === undefined || written === undefined) {
        throw new Error("The line was not made.");
      }

      await transaction.insert(entryPart).values({
        userId: owner,
        entryId: written.id,
        lineId: line.id,
        role: "payment",
        amountMinor: Math.abs(amountMinor),
      });
    }
  });
}

/** What the tasks find made already, through the door, outside the figures. */
async function prepare(client: Client) {
  const setUp = async (name: string, args: Arguments) => {
    const result = await client.callTool({ name, arguments: args });
    const [first] = result.content ?? [];
    const text = first?.type === "text" ? first.text : "";

    expect(result.isError === true, text).toBe(false);

    return text;
  };

  const handleOf = async (label: string) =>
    idOf(await setUp("lines", { action: "search", text: label }), label, "line");

  await setUp("subjects", { action: "create", name: "House" });
  await setUp("subjects", { action: "create", name: "Garden shed", parent: "House" });
  await setUp("subjects", { action: "create", name: "Riverton trip" });
  await setUp("subjects", {
    action: "attach",
    subject: "Riverton trip",
    lines: [await handleOf("CB RAILWAYS"), await handleOf("CB GRAND HOTEL")],
  });
  await setUp("subjects", {
    action: "create",
    name: "Shared holiday",
    payback_from: "Sam Example",
  });
  await setUp("subjects", {
    action: "attach",
    subject: "Shared holiday",
    lines: [await handleOf("CB LAKE CABIN")],
  });
  await setUp("subjects", { action: "create", name: "Spring trip 2024" });
}

test("the real tasks that use subjects, replayed with their calls, errors and characters read", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(120_000);

  const person = await addUser(app.baseURL, user, personOfItsOwn("planner"));
  const owner = await data.ownerOf(person.email);

  await seed(owner);
  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  await prepare(client);

  const { tools } = await client.listTools();
  const listing = JSON.stringify(tools.find((tool) => tool.name === "subjects"));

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
      `subjects tasks (#388): the listing of subjects is ${listing.length} characters.`,
      "| Task | Calls | Errors | Characters read | Tokens (est.) |",
      ...figures,
      "",
    ].join("\n"),
  );
});
