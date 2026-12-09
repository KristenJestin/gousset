import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";

import { connectMcp, expect, test } from "../src/test";

// Issue #544, "How to verify", through the official MCP client and the real OAuth flow, on a token
// that reads only: `help` is a read. The detail of `imports` moved from its description and its
// fields' descriptions to its help, never lost (docs/mcp.md, §6, "Moved, never lost"): each text
// moved is read here in the answer of the help it moved to, word for word.

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

/** Each text moved, and the `about` whose help answers it. */
const MOVED = [
  [
    "upload",
    "Imports bank statement files into the user's accounts, without duplicates, and lists, follows and undoes imports. Use it when the user gives a statement file (OFX, QFX, QIF, CAMT.053, MT940, CSV) or asks what was imported. A broker's CSV of operations, read with an operations profile of the user's, goes the same way into an investment account, its summary counting operations.",
  ],
  [
    "list",
    "Imports bank statement files into the user's accounts, without duplicates, and lists, follows and undoes imports. Use it when the user gives a statement file (OFX, QFX, QIF, CAMT.053, MT940, CSV) or asks what was imported. A broker's CSV of operations, read with an operations profile of the user's, goes the same way into an investment account, its summary counting operations.",
  ],
  [
    "create_upload",
    'A file you can reach from a shell, larger than a few tens of kilobytes, goes through a file upload, so that its bytes never pass through the conversation: {"action":"create_upload","file_name":"2024-2026.ofx","size":1048576} (its exact size in bytes), then, from that shell, curl -sS -F \'file=@2024-2026.ofx\' <the address it gave>, then {"action":"upload","file_upload":"<the id it gave>"}. A smaller file goes in the call itself: {"action":"upload","file_name":"october.ofx","content":"OFXHEADER:100..."}',
  ],
  [
    "upload",
    'A file you can reach from a shell, larger than a few tens of kilobytes, goes through a file upload, so that its bytes never pass through the conversation: {"action":"create_upload","file_name":"2024-2026.ofx","size":1048576} (its exact size in bytes), then, from that shell, curl -sS -F \'file=@2024-2026.ofx\' <the address it gave>, then {"action":"upload","file_upload":"<the id it gave>"}. A smaller file goes in the call itself: {"action":"upload","file_name":"october.ofx","content":"OFXHEADER:100..."}',
  ],
  [
    "upload",
    "Refused: an empty file, a file over 10 MB (through content, a request carries 4 MB at most, about 3 MB of file in base64: send a larger one through create_upload), a format not recognised, an account name matching none or several of the user's accounts (the refusal names them), more than 5 file uploads waiting, a file upload used, expired or not received whole, an import id the user does not have, and undoing an import still running. A CSV file no profile reads waits for its columns: map them with test_profile, save_profile and confirm, or on Gousset's import screen. Writes need a connection allowed to read and write.",
  ],
  [
    "upload",
    "upload (writes): imports one file. Give file_name and exactly one of content (the file's text) or content_base64 (its bytes, for a file not in UTF-8); or file_upload alone, for a file sent to a file upload. The format is told from the file; name it with format when it is not. The account is recognised from the file (IBAN, number); name it with account, the user's name for it, when the file does not say it (QIF and CSV never do). It waits up to 15 seconds and answers the summary: lines read, added, already known (duplicates, never added twice) and held for review as near duplicates. A file imported before adds nothing again, and the answer says so.",
  ],
  [
    "create_upload",
    "create_upload (writes): for a file you can reach from a shell, larger than a few tens of kilobytes: file_name and size (its exact size in bytes), and account or format when needed; see help.",
  ],
  [
    "give_isins",
    "give_isins (writes): import and isins, the ISINs the user gives for the securities a waiting broker's file names without one, as its answer writes the call.",
  ],
  [
    "security_names",
    "security_names (reads), change_isins, forget_isin (writes): the ISINs the user gave for names: see help.",
  ],
  [
    "change_isins",
    "security_names (reads), change_isins, forget_isin (writes): the ISINs the user gave for names: see help.",
  ],
  [
    "forget_isin",
    "security_names (reads), change_isins, forget_isin (writes): the ISINs the user gave for names: see help.",
  ],
  [
    "status",
    "status (reads): one import's state, step and counts; or, with file_upload, whether the file upload is pending, uploaded or expired.",
  ],
  ["list", "list (reads): the imports, newest first, 50 a page."],
  [
    "undo",
    "undo (writes, destructive): removes exactly the lines one import added; lines of other imports it held count again.",
  ],
  [
    "profiles",
    "profiles (reads): the user's CSV import profiles, and how each reads a file. With import (a CSV import's id): those that read its file, and the one it used.",
  ],
  ["library", "library (reads), take_profile, update_profile, keep_profile (writes): see help."],
  [
    "take_profile",
    "library (reads), take_profile, update_profile, keep_profile (writes): see help.",
  ],
  [
    "update_profile",
    "library (reads), take_profile, update_profile, keep_profile (writes): see help.",
  ],
  [
    "keep_profile",
    "library (reads), take_profile, update_profile, keep_profile (writes): see help.",
  ],
  [
    "test_profile",
    "test_profile (reads): import (a CSV import waiting for its columns) and profile_json: the file's first row and lines as the profile reads them, or where it fails.",
  ],
  [
    "save_profile",
    "save_profile (writes): name, profile_json and import, once test_profile reads it: the user's profile, recognising the next such file.",
  ],
  [
    "confirm",
    "confirm (writes): imports the waiting file with profile (a name) or profile_json, once it reads it; account if it waits for one.",
  ],
  [
    "upload",
    '{"action":"upload","file_name":"export.csv","content":"date;label;amount...","account":"Joint account"}',
  ],
  ["undo", '{"action":"undo","import":"<the id that upload or list gave>"}'],
  ["file_name", "upload: the file's name, with its extension (statement-2026-10.ofx)."],
  ["content", "upload: the file's text, whole, as it is."],
  [
    "content_base64",
    "upload, instead of content: the file's bytes in base64, for a file not in UTF-8.",
  ],
  [
    "file_upload",
    "upload, instead of content: the id create_upload gave, once the file was sent to its address. status: that id, to see whether the file arrived.",
  ],
  ["size", "create_upload: the file's exact size in bytes (wc -c < statement.ofx)."],
  [
    "parts",
    "create_upload: how many parts the file is sent in, 1 by default, 20 at most: more than one only when a proxy refuses a request that large.",
  ],
  ["format", "upload, create_upload: the file's format, when its name and content do not tell it."],
  ["account", "upload, create_upload: the account's name, as the user calls it (any case)."],
  [
    "import",
    "status, undo: the import's id, as upload and list give it. profiles: a CSV import's id, to see which profiles read its file. test_profile, save_profile, confirm: the CSV import waiting for its columns.",
  ],
  [
    "profile_json",
    'test_profile, save_profile, confirm: a profile as the JSON text of a profile file (what Gousset exports). A broker\'s operations: {"version":2,"reads":"operations","separator":";","encoding":"utf8","skipRows":0,"headerRow":true,"dateFormat":"DD/MM/YYYY","decimalMark":",","columns":{"bookedOn":1,"kind":2,"isin":3,"securityName":4,"quantity":5,"unitPrice":6,"amount":7},"kinds":[{"word":"Achat","kind":"purchase"},{"word":"Vente","kind":"sale"}],"referenceUnique":false} Columns count from 1, or are found by the header\'s names ({"names":["Montant net"]}, "optional":true when a file may lack it; {"after":["Price"]}: the unnamed column after it); leave out those the file lacks. Others: valueOn, label, reference, securityCurrency, amountCurrency, feesCurrency, priceCurrency, value (the trade\'s worth in the account\'s currency, for a price in another). kinds: each word of the kind column as purchase, sale, dividend, fee, deposit or withdrawal; kind null: the quantity\'s sign tells a purchase from a sale. referenceUnique: true when the broker\'s reference is unique to each row. An account\'s statement: {"version":1,"separator":";","encoding":"utf8","skipRows":0,"headerRow":true,"dateFormat":"DD/MM/YYYY","decimalMark":",","columns":{"bookedOn":1,"valueOn":null,"amount":{"kind":"signed","column":3},"label":2,"memo":null,"bankId":null,"currency":null}}',
  ],
  ["name", "save_profile: the profile's name, for the user. forget_isin: the security's."],
  [
    "profile",
    "confirm, instead of profile_json: a profile's name, as profiles lists it. library, take_profile: a library profile's key or name. update_profile, keep_profile: the name of the user's copy. save_profile: the key of the library profile it started from, to keep the link.",
  ],
  ["before", "list: an import's id, to list the older ones, as a list's last line writes it."],
  ["after", "security_names: the last name listed, to read on."],
  ["isins", "give_isins, change_isins: each security's name, as asked or listed, and its ISIN."],
] as const;

/** The text of `imports`' help about one action or field, and whether it is an error. */
async function helpAbout(client: Client, about: string) {
  const result = await client.callTool({ name: "imports", arguments: { action: "help", about } });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

async function readOnlyClient(page: Page, baseURL: string | undefined, clientId: string) {
  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadOnly,
    scope: "read",
    clientId,
  });

  return client;
}

test("every moved sentence is found in an answer of imports help", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const answers = new Map<string, string>();

  for (const [about] of MOVED) {
    if (!answers.has(about)) {
      const { text, isError } = await helpAbout(client, about);

      expect(isError, text).toBe(false);
      answers.set(about, text);
    }
  }

  for (const [about, said] of MOVED) {
    expect(answers.get(about), `${about}: ${said}`).toContain(said);
  }
});

test("imports lists under 4,000 characters, its description under 2,000", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const { tools } = await client.listTools();
  const imports = tools.find((tool) => tool.name === "imports");

  expect(JSON.stringify(imports).length).toBeLessThan(4000);
  expect(imports?.description?.length ?? 0).toBeGreaterThan(0);
  expect(imports?.description?.length ?? 0).toBeLessThan(2000);
});

test("every action and field with help answers, and the index names them", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const client = await readOnlyClient(userPage, baseURL, mcpClientId);
  const listed = await client.callTool({ name: "imports", arguments: { action: "help" } });
  const [first] = listed.content ?? [];
  const text = first?.type === "text" ? first.text : "";

  for (const [about] of MOVED) {
    expect(text, about).toContain(about);
  }
});
