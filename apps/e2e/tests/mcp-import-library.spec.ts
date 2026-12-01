import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { account } from "@gousset/db/schema/ledger";
import { encodeWindows1252 } from "@gousset/fixture";

import { addUser } from "../src/auth";
import { connectMcp, expect, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #258 through the MCP door: the `imports` tool, called by the official MCP client over the
// real OAuth flow, against the built app, its job queue and a real Postgres. Gousset ships no
// import profile: a new user's CSV in a style it shipped until 0.6 waits for its columns, and the
// answer says the agent can map them or start from the library. The agent lists the library, reads
// its French style, takes it as the user's own, and imports with it; the user's next file of that
// style is read with it on its own, as the shipped one read it.

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

/** The text of a tool's answer, and whether it is an error. */
async function callText(client: Client, name: string, args: { [key: string]: string }) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

const ACCOUNT_NAME = "Everyday account";

const LIBRARY_FRENCH = "French style: debit and credit columns";

/** An invented export in the French style shipped until 0.6; its days leave detection unsure. */
const frenchExport = (day: string) =>
  encodeWindows1252(
    [
      "Relevé de compte",
      "Compte courant",
      `Période du ${day}/12/2026 au 12/12/2026`,
      "Date;Date de valeur;Libellé;Débit;Crédit",
      `${day}/12/2026;${day}/12/2026;"CB MARCHÉ DES HALLES";18,40;`,
      `${day}/12/2026;${day}/12/2026;"VIR SEPA DOMINIQUE EXEMPLE";;75,00`,
      "",
    ].join("\r\n"),
  );

test("a new user's CSV in a former shipped style is not read by any profile until his agent maps it or takes the library's; the library's profile then reads it as before", async ({
  app,
  user,
  page,
  baseURL,
  mcpClientId,
}, testInfo) => {
  test.setTimeout(120_000);

  const reader = await addUser(app.baseURL, user, {
    name: "Ari Example",
    email: `ari.library.worker${app.slot}.${testInfo.repeatEachIndex}@example.com`,
    password: `e2e-ari-password-${app.slot}`,
  });

  const data = openUserData(app.database);

  try {
    const owner = await data.ownerOf(reader.email);

    await data.asUser(owner, (transaction) =>
      transaction
        .insert(account)
        .values({ userId: owner, name: ACCOUNT_NAME, kind: "current", currency: "EUR" }),
    );
  } finally {
    await data.close();
  }

  await page.context().addCookies([...reader.cookies]);

  const session = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const call = (args: { [key: string]: string }) => callText(session.client, "imports", args);

  const upload = (fileName: string, day: string) =>
    call({
      action: "upload",
      file_name: fileName,
      content_base64: Buffer.from(frenchExport(day)).toString("base64"),
      account: ACCOUNT_NAME,
    });

  // No profile reads it: it waits for its columns, and the answer names the library.
  const waiting = await upload("releve-decembre.csv", "01");

  expect(waiting.isError, waiting.text).toBe(false);
  expect(waiting.text).toContain("waits for its CSV columns to be confirmed");
  expect(waiting.text).toContain('"action":"library"');

  const importId = /"import":"([\da-f-]{36})"/.exec(waiting.text)?.[1] ?? "";

  expect(importId).not.toBe("");

  // The library lists its profiles, none of them the user's, each checked or guessed.
  const library = await call({ action: "library" });

  expect(library.isError, library.text).toBe(false);
  expect(library.text).toContain(`- ${LIBRARY_FRENCH} (fr-debit-credit), version 1, guessed`);
  expect(library.text).toContain("- PayPal activity (paypal-activity), version 1, guessed");

  // One shown whole: what it reads, and its profile file, for test_profile or save_profile.
  const shown = await call({ action: "library", profile: "fr-debit-credit" });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain('"skipRows": 3');
  expect(shown.text).toContain('"kind": "debit-credit"');

  // Taken, it is the user's; the waiting file is imported with it, as the shipped one read it.
  const taken = await call({ action: "take_profile", profile: "fr-debit-credit" });

  expect(taken.isError, taken.text).toBe(false);
  expect(taken.text).toContain(LIBRARY_FRENCH);

  const confirmed = await call({ action: "confirm", import: importId, profile: LIBRARY_FRENCH });

  expect(confirmed.isError, confirmed.text).toBe(false);
  expect(confirmed.text).toContain("2 lines read: 2 added");

  // The user's next file of that style is read with it on its own.
  const next = await upload("releve-decembre-2.csv", "05");

  expect(next.isError, next.text).toBe(false);
  expect(next.text).toContain("2 lines read: 2 added");

  const profiles = await call({ action: "profiles" });

  expect(profiles.isError, profiles.text).toBe(false);
  expect(profiles.text).toContain(`- ${LIBRARY_FRENCH}, the user's, from the library`);
});
