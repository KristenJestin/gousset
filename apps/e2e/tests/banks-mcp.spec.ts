import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";

import { solidPng } from "../src/pictures";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";

// Issue #209 through the MCP door: the `accounts` tool gives an account its bank by name, made when
// the user has none of that name, lists the user's banks, gives one a colour and a logo, and merges
// two spellings of one bank, through the official MCP client over the real OAuth flow, against the
// built app and a real Postgres. The user is the test's own, so that no other test's banks meet
// these. The browser's half is banks.spec.ts.

/**
 * A bank's name, at the start of its line in an `institutions` answer, as `merchants` writes its
 * merchants: `- Northbank: 2 accounts, colour teal, a logo; total 1,500.00 EUR.`.
 */
const BANK_LINE = /^- ([^:\n]+):/gm;

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = { readonly [key: string]: string | boolean | ReadonlyArray<string> };

/** The text of a tool's answer, and whether it is an error. */
async function callText(client: Client, name: string, args: Arguments) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

/** The banks an `institutions` answer lists, by name, sorted. */
const bankNames = (text: string) =>
  [...text.matchAll(BANK_LINE)].map(([, name]) => name ?? "").toSorted();

/** The line of one bank in an `institutions` answer, empty when it is not listed. */
const bankLine = (text: string, name: string) =>
  text.split("\n").find((line) => line.startsWith(`- ${name}:`)) ?? "";

/** A logo made here, in base64 as the tool takes it: an 8 px square of one blue. */
const LOGO_BASE64 = solidPng(8, [30, 80, 140]).toString("base64");

test("an MCP client gives accounts a new bank then an existing one, lists the banks, gives one a logo and merges two spellings", async ({
  app,
  user,
  page,
  baseURL,
  mcpClientId,
}) => {
  const person = await addUser(app.baseURL, user, personOfItsOwn("banks.mcp"));

  await page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const accounts = (args: Arguments) => callText(session.client, "accounts", args);

  // A bank the user has none of is made with the account; the next account at it joins it.
  const first = await accounts({
    action: "create",
    name: "Everyday account",
    kind: "current",
    institution: "Northbank",
    opening_balance: "1,200.00",
  });

  expect(first.isError, first.text).toBe(false);
  expect(first.text).toContain("Created Everyday account (Northbank).");

  const second = await accounts({
    action: "create",
    name: "Rainy day pot",
    kind: "savings",
    institution: "Northbank",
    opening_balance: "300.00",
  });

  expect(second.isError, second.text).toBe(false);
  expect(second.text).toContain("Created Rainy day pot (Northbank).");

  // Spelled otherwise, it is another bank: names that only look alike are never merged alone.
  const third = await accounts({
    action: "create",
    name: "Old savings",
    kind: "savings",
    institution: "NorthBank",
    opening_balance: "50.00",
  });

  expect(third.isError, third.text).toBe(false);
  expect(third.text).toContain("Created Old savings (NorthBank).");

  // An account made without a bank is given one by edit, made as well.
  const brokerage = await accounts({ action: "create", name: "Brokerage", kind: "securities" });

  expect(brokerage.isError, brokerage.text).toBe(false);

  const moved = await accounts({
    action: "edit",
    name: "Brokerage",
    new_institution: "Harbor Broker",
  });

  expect(moved.isError, moved.text).toBe(false);
  expect((await accounts({ action: "show", name: "Brokerage" })).text).toContain(
    "Brokerage (Harbor Broker)",
  );

  // The user's banks, each with its accounts.
  const listed = await accounts({ action: "institutions" });

  expect(listed.isError, listed.text).toBe(false);
  expect(bankNames(listed.text)).toEqual(["Harbor Broker", "NorthBank", "Northbank"]);
  expect(bankLine(listed.text, "Northbank")).toContain("2 accounts");
  expect(bankLine(listed.text, "NorthBank")).toContain("1 account");
  expect(bankLine(listed.text, "Northbank")).not.toContain("a logo");

  // Its look: a colour of the palette, and a logo in base64, as merchants take one.
  const look = await accounts({
    action: "institution_edit",
    institution: "Northbank",
    color: "teal",
    logo: LOGO_BASE64,
  });

  expect(look.isError, look.text).toBe(false);

  const looked = bankLine((await accounts({ action: "institutions" })).text, "Northbank");

  expect(looked).toContain("colour teal");
  expect(looked).toContain("a logo");

  // Renamed, the accounts at it follow.
  const renamed = await accounts({
    action: "institution_edit",
    institution: "Harbor Broker",
    new_name: "Harbor Brokerage",
  });

  expect(renamed.isError, renamed.text).toBe(false);
  expect((await accounts({ action: "show", name: "Brokerage" })).text).toContain(
    "Brokerage (Harbor Brokerage)",
  );

  // The two spellings merged by the user: NorthBank's account moves to Northbank, which keeps its
  // look, and NorthBank goes.
  const merged = await accounts({
    action: "institution_merge",
    institution: "NorthBank",
    into: "Northbank",
  });

  expect(merged.isError, merged.text).toBe(false);

  const after = (await accounts({ action: "institutions" })).text;

  expect(bankNames(after)).toEqual(["Harbor Brokerage", "Northbank"]);
  expect(bankLine(after, "Northbank")).toContain("3 accounts");
  expect(bankLine(after, "Northbank")).toContain("a logo");

  // Each bank's total, its open accounts' balances, as the accounts page groups them by bank.
  expect(bankLine(after, "Northbank")).toContain("total 1,550.00 EUR");
  expect(bankLine(after, "Harbor Brokerage")).toContain("total 0.00 EUR");

  // Each account's list line and page name its bank.
  const list = (await accounts({ action: "list" })).text;

  for (const name of ["Everyday account", "Rainy day pot", "Old savings"]) {
    expect(list).toContain(`- ${name} (Northbank), `);
  }

  expect(list).toContain("- Brokerage (Harbor Brokerage), ");
  expect((await accounts({ action: "show", name: "Old savings" })).text).toContain(
    "Old savings (Northbank)",
  );

  // A bank the user does not have is refused, saying what to do.
  const unknown = await accounts({
    action: "institution_merge",
    institution: "Southbank",
    into: "Northbank",
  });

  expect(unknown.isError).toBe(true);
  expect(unknown.text).toContain("A valid call: ");
});
