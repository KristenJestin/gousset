import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { exampleStatement } from "@gousset/fixture";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #457's MCP scenarios: `lines` `note`, found by `search`, given by `show`; kept by a split's
// shares, carried to the expense a noted line joins, refused for a transfer. The issue's invented
// lines; every name, label and amount is invented.
//
// The MCP door reads today from the server's clock: June 2026 is past by then.

const GAMES = "CARTE 11/06 STEAMSHOP";
const REFUND = "VIR WORKSCOUNCIL";
const NOTE = "Skyforge + Tide Runner";
const INVOICE = "refund of Skyforge + Tide Runner, invoice 2026-118";

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = { readonly [key: string]: string | ReadonlyArray<{ [key: string]: string }> };

/** The text of `lines`' answer, and whether it is an error. */
async function callLines(client: Client, args: Arguments) {
  const result = await client.callTool({ name: "lines", arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

/** The text of an answer that is no error. */
async function answered(client: Client, args: Arguments) {
  const { text, isError } = await callLines(client, args);

  expect(isError, text).toBe(false);

  return text;
}

/** The handle of the one line `text` finds. */
async function handleOf(client: Client, text: string) {
  const found = await answered(client, { action: "search", text });
  const handle = /; line: (\S+)$/m.exec(found)?.[1] ?? "";

  expect(handle, found).not.toBe("");

  return handle;
}

/** A user of the test's own with the issue's two lines and their MCP client. */
async function june(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
  clientId: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const current = await imports.createAccount(owner, "Everyday account");
  const savings = await imports.createAccount(owner, "Rainy day");

  const file = statementFile("ofx", {
    ...exampleStatement,
    lines: [
      { bookedOn: "2026-06-12", amountMinor: -2998, label: GAMES, reference: "NOTE1" },
      { bookedOn: "2026-06-20", amountMinor: 2998, label: REFUND, reference: "NOTE2" },
      { bookedOn: "2026-06-25", amountMinor: -5000, label: "VIR TO RAINY DAY", reference: "NOTE3" },
    ],
  });

  await imports.importFile(owner, current, file);
  await imports.importFile(
    owner,
    savings,
    statementFile("ofx", {
      ...exampleStatement,
      lines: [
        {
          bookedOn: "2026-06-25",
          amountMinor: 5000,
          label: "VIR FROM EVERYDAY",
          reference: "NOTE4",
        },
      ],
    }),
  );
  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId,
  });

  return client;
}

test('e2e (MCP): `note` then `search` with "skyforge" finds the line; `"note":""` removes it', async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const client = await june(page, app, user, "line-note-mcp", mcpClientId);
  const games = await handleOf(client, "STEAMSHOP");

  expect(await answered(client, { action: "note", line: games, note: NOTE })).toContain(
    `Noted: ${NOTE}`,
  );

  const found = await answered(client, { action: "search", text: "skyforge" });

  expect(found).toContain("1 line(s) match");
  expect(found).toContain(`note "${NOTE}"`);
  expect(found).toContain(`; line: ${games}`);
  expect(await answered(client, { action: "show", line: games })).toContain(`\nNote: ${NOTE}`);

  expect(await answered(client, { action: "note", line: games, note: "" })).toContain(
    "Note removed",
  );
  expect(await answered(client, { action: "search", text: "skyforge" })).toContain(
    "0 line(s) match",
  );
  expect(await answered(client, { action: "show", line: games })).not.toContain("Note:");
});

test("a note stays with its expense: carried when its line is linked, kept by a split's shares, refused for a transfer", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const client = await june(page, app, user, "line-note-mcp-expense", mcpClientId);
  const games = await handleOf(client, "STEAMSHOP");
  const refund = await handleOf(client, "WORKSCOUNCIL");

  await answered(client, { action: "note", line: games, note: NOTE });
  await answered(client, { action: "note", line: refund, note: "invoice 2026-118" });
  await answered(client, { action: "link", line: refund, into: games });

  // One expense, one note: both lines read both texts.
  const joined = `${NOTE} · invoice 2026-118`;

  for (const line of [games, refund]) {
    expect(await answered(client, { action: "show", line })).toContain(`\nNote: ${joined}`);
  }

  expect(await answered(client, { action: "search", text: "tide" })).toContain("2 line(s) match");

  // Written from the refund's line, it is the expense's.
  expect(await answered(client, { action: "note", line: refund, note: INVOICE })).toContain(
    "1 other line",
  );
  expect(await answered(client, { action: "show", line: games })).toContain(`\nNote: ${INVOICE}`);

  await answered(client, { action: "unlink", line: refund });
  expect(await answered(client, { action: "show", line: refund })).not.toContain("Note:");

  await answered(client, {
    action: "split",
    line: games,
    shares: [
      { category: "Other", amount: "10" },
      { category: "Other", amount: "19.98" },
    ],
  });
  expect(await answered(client, { action: "show", line: games })).toContain(`\nNote: ${INVOICE}`);

  const long = await callLines(client, { action: "note", line: games, note: "x".repeat(501) });

  expect(long.isError).toBe(true);
  expect(long.text).toContain("500 characters");

  const transfer = await handleOf(client, "RAINY DAY");
  const refused = await callLines(client, { action: "note", line: transfer, note: "savings" });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("a side of a transfer");
  expect(refused.text).toContain('"action":"unpair"');
});
