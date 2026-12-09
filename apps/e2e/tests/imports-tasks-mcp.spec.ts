import type { Client } from "@modelcontextprotocol/client";
import { request } from "@playwright/test";
import type { Page } from "@playwright/test";
import { securityNameKey } from "@gousset/core";
import { account } from "@gousset/db/schema/ledger";
import {
  BROKER_ISINS,
  FORTUNEO_PEA_FUND,
  encodeWindows1252,
  exampleStatement,
  fortuneoPeaExport,
  writeStatement,
} from "@gousset/fixture";
import { Schema } from "effect";

import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// The real tasks of docs/mcp.md §5 ("Measuring") that use `imports`, replayed through the official
// MCP client and the real OAuth flow on made-up files of the test's own user (#544), as #329
// replays those of `lines`. Each task runs the calls an agent makes for it, as a session of its
// own that reads the `imports` listing first: when the listing does not say what a call needs, the
// agent reads that action's or field's `help`, and the help must say it. The figures (calls,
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

type Arguments = { readonly [key: string]: Schema.Json };

const EVERYDAY = "Everyday account";
const PEA = "Harbour PEA";
const { name: FUND } = FORTUNEO_PEA_FUND;
const FUND_ISIN = FORTUNEO_PEA_FUND.isin;

/** The id of the import an answer names, in its summary or in the call it writes. */
const importIdOf = (text: string) =>
  /(?:Import id: |"import":")([\da-f-]{36})/.exec(text)?.[1] ?? "";

/** What a CSV file no profile reads is, to an account's statement profile: the user's bank's. */
const BANK_CSV = [
  "Date;Label;Amount",
  "05/11/2026;CB EXEMPLE MAGASIN;-12,40",
  "06/11/2026;VIR SEPA EXEMPLE REMBOURSEMENT;100,00",
  "",
].join("\n");

/** An invented export in the French style the library has: it waits for its columns. */
const FRENCH_CSV = encodeWindows1252(
  [
    "Relevé de compte",
    "Compte courant",
    "Période du 01/12/2026 au 12/12/2026",
    "Date;Date de valeur;Libellé;Débit;Crédit",
    '01/12/2026;01/12/2026;"CB MARCHÉ DES HALLES";18,40;',
    '01/12/2026;01/12/2026;"VIR SEPA DOMINIQUE EXEMPLE";;75,00',
    "",
  ].join("\r\n"),
);

/** The file a shell sends to a file upload's address, as `curl -F file=@<name>` does. */
async function send(address: string, contents: string, name: string) {
  const context = await request.newContext();
  const multipart = new FormData();

  multipart.set("file", new Blob([Buffer.from(contents)]), name);

  try {
    const answer = await context.post(address, { multipart });

    return { status: answer.status(), text: await answer.text() };
  } finally {
    await context.dispose();
  }
}

const GiveIsins = Schema.fromJsonString(
  Schema.Struct({
    action: Schema.String,
    import: Schema.String,
    isins: Schema.Array(Schema.Struct({ name: Schema.String, isin: Schema.String })),
  }),
);

/** The give_isins call a waiting answer writes, its ISINs given: what an agent sends back. */
function giveIsinsCall(text: string, isin: string): Arguments {
  const written = /imports (\{"action":"give_isins".*\})$/m.exec(text)?.[1] ?? "";

  return Schema.decodeUnknownSync(GiveIsins)(written.replaceAll("<its ISIN>", isin));
}

/** What the tasks share: the id of the import one task made, for the next to follow. */
const made = { october: "" };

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
    const result = await this.client.callTool({ name: "imports", arguments: args });
    const [first] = result.content ?? [];
    const text = first?.type === "text" ? first.text : "";
    const isError = result.isError === true;

    this.calls += 1;
    this.read += text.length;
    this.errors += isError ? 1 : 0;

    return { text, isError };
  }

  /** What a call needs: read in the listing, or else in the help about it, which must say it. */
  async learn(about: string, needs: ReadonlyArray<string>) {
    const missing = needs.filter(
      (said) => !this.listing.includes(JSON.stringify(said).slice(1, -1)),
    );

    if (missing.length === 0) {
      return;
    }

    const { text, isError } = await this.call({ action: "help", about });

    expect(isError, text).toBe(false);

    for (const said of missing) {
      expect(text, said).toContain(said);
    }
  }

  /** A call the task goes on from: it goes through. */
  async step(args: Arguments) {
    const done = await this.call(args);

    expect(done.isError, done.text).toBe(false);

    return done.text;
  }

  /** Follows an import to its end, without counting: an agent waits as it likes. */
  async settled(importId: string) {
    let status = "";

    await expect
      .poll(
        async () => {
          const result = await this.client.callTool({
            name: "imports",
            arguments: { action: "status", import: importId },
          });

          const [first] = result.content ?? [];

          status = first?.type === "text" ? first.text : "";

          return status;
        },
        { timeout: 60_000 },
      )
      .toContain("done: all 3 steps");

    return status;
  }
}

/** The tasks, each with the user's words an agent is given (docs/mcp.md, §5). */
const TASKS = [
  {
    prompt: "Import my October statement, here is the file.",
    run: async (task: TaskRun) => {
      const file = statementFile("ofx", exampleStatement, "october.ofx");

      await task.learn("upload", ["exactly one of content (the file's text)"]);

      const imported = await task.step({
        action: "upload",
        file_name: file.fileName,
        content: file.contents,
        account: EVERYDAY,
      });

      made.october = importIdOf(imported);

      expect(made.october, imported).not.toBe("");
      expect(await task.settled(made.october)).toContain("october.ofx (ofx): done");
    },
  },
  {
    prompt: "What did I import lately, and did it all go in?",
    run: async (task: TaskRun) => {
      const listed = await task.step({ action: "list" });

      expect(listed).toContain("october.ofx");

      await task.learn("status", ["or, with file_upload"]);

      const status = await task.step({ action: "status", import: made.october });

      expect(status).toContain("done: all 3 steps");
    },
  },
  {
    prompt: "That October import went into the wrong account: undo it.",
    run: async (task: TaskRun) => {
      const undone = await task.step({ action: "undo", import: made.october });

      expect(undone).toContain("october.ofx");
    },
  },
  {
    prompt: "My statement is several years long and sits in a file on my shell: import it.",
    run: async (task: TaskRun) => {
      const file = writeStatement("camt053", exampleStatement);

      await task.learn("create_upload", [
        "Send the file from your shell, as it is: curl -sS -F 'file=@statement.ofx' <address>.",
      ]);

      const created = await task.step({
        action: "create_upload",
        file_name: file.fileName,
        size: Buffer.byteLength(file.contents),
      });

      const id = /File upload id: ([\da-f-]{36})/.exec(created)?.[1] ?? "";
      const address = /^curl -sS(?: -F part=1)? -F '[^']*' (\S+)$/m.exec(created)?.[1] ?? "";

      expect(id, created).not.toBe("");
      expect(address, created).not.toBe("");

      const sent = await send(address, file.contents, file.fileName);

      expect(sent.status, sent.text).toBe(200);

      const imported = await task.step({ action: "upload", file_upload: id });
      const importId = importIdOf(imported);

      expect(importId, imported).not.toBe("");
      expect(await task.settled(importId)).toContain(`${file.fileName} (camt053): done`);
    },
  },
  {
    prompt: "Here is my bank's CSV: the date, the label and the amount. Import it.",
    run: async (task: TaskRun) => {
      const waiting = await task.step({
        action: "upload",
        file_name: "bank-export.csv",
        content: BANK_CSV,
        account: EVERYDAY,
      });

      expect(waiting).toContain("waits for its CSV columns to be confirmed");

      const importId = importIdOf(waiting);

      await task.learn("profile_json", ['An account\'s statement: {"version":1,"separator"']);

      const profile = {
        version: 1,
        separator: ";",
        encoding: "utf8",
        skipRows: 0,
        headerRow: true,
        dateFormat: "DD/MM/YYYY",
        decimalMark: ",",
        columns: {
          bookedOn: 1,
          valueOn: null,
          amount: { kind: "signed", column: 3 },
          label: 2,
          memo: null,
          bankId: null,
          currency: null,
        },
      };

      const profileJson = JSON.stringify(profile);

      await task.step({ action: "test_profile", import: importId, profile_json: profileJson });
      await task.step({
        action: "save_profile",
        import: importId,
        name: "My bank's CSV",
        profile_json: profileJson,
      });

      const confirmed = await task.step({
        action: "confirm",
        import: importId,
        profile: "My bank's CSV",
      });

      expect(confirmed).toContain("2 lines read: 2 added");
    },
  },
  {
    prompt:
      "My other bank's CSV is in the French style with a debit and a credit column: import it.",
    run: async (task: TaskRun) => {
      const waiting = await task.step({
        action: "upload",
        file_name: "releve-decembre.csv",
        content_base64: Buffer.from(FRENCH_CSV).toString("base64"),
        account: EVERYDAY,
      });

      expect(waiting).toContain("waits for its CSV columns to be confirmed");

      const importId = importIdOf(waiting);
      const library = await task.step({ action: "library" });

      expect(library).toContain("(fr-debit-credit)");

      await task.learn("take_profile", ["A copy never changed takes the library's newer versions"]);
      await task.step({ action: "take_profile", profile: "fr-debit-credit" });

      const confirmed = await task.step({
        action: "confirm",
        import: importId,
        profile: "French style: debit and credit columns",
      });

      expect(confirmed).toContain("2 lines read: 2 added");
    },
  },
  {
    prompt: `My PEA's export names its fund without an ISIN: it is ${FUND_ISIN}.`,
    run: async (task: TaskRun) => {
      const waiting = await task.step({
        action: "upload",
        file_name: "HistoriqueOperationsBourse.csv",
        content_base64: Buffer.from(fortuneoPeaExport()).toString("base64"),
        account: PEA,
      });

      expect(waiting).toContain(`"${FUND}"`);

      await task.learn("give_isins", ["Ask the user which ISIN each is; never guess one."]);

      const given = await task.step(giveIsinsCall(waiting, FUND_ISIN));

      expect(given).toContain("2 operations read: 2 added");
    },
  },
  {
    prompt: "Which ISINs have I given you for my broker's securities?",
    run: async (task: TaskRun) => {
      const listed = await task.step({ action: "security_names" });

      expect(listed).toContain(`"${securityNameKey(FUND)}": ${FUND_ISIN}`);
    },
  },
  {
    prompt: `I gave the wrong ISIN for that fund: it is ${BROKER_ISINS.share}.`,
    run: async (task: TaskRun) => {
      await task.learn("change_isins", ["all or none"]);
      await task.step({
        action: "change_isins",
        isins: [{ name: FUND, isin: BROKER_ISINS.share }],
      });
    },
  },
  {
    prompt: "Forget the ISIN I gave for that fund: my next file will ask again.",
    run: async (task: TaskRun) => {
      await task.step({ action: "forget_isin", name: FUND });
    },
  },
];

test("the real tasks that use imports, replayed with their calls, errors and characters read", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(240_000);

  const person = await addUser(app.baseURL, user, personOfItsOwn("imports"));
  const owner = await data.ownerOf(person.email);

  await importsOn(data).createAccount(owner, EVERYDAY, exampleStatement.account.iban);

  await data.asUser(owner, (transaction) =>
    transaction
      .insert(account)
      .values({ userId: owner, name: PEA, kind: "investment", envelope: "pea", currency: "EUR" }),
  );

  await importsOn(data).withProfiles((service) => service.take(owner, "fortuneo-operations"));

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const { tools } = await client.listTools();
  const listing = JSON.stringify(tools.find((tool) => tool.name === "imports"));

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
      `imports tasks (#544): the listing of imports is ${listing.length} characters.`,
      "| Task | Calls | Errors | Characters read | Tokens (est.) |",
      ...figures,
      "",
    ].join("\n"),
  );
});
