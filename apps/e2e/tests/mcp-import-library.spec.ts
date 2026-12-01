import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { LIBRARY } from "@gousset/core";
import { account, importProfile } from "@gousset/db/schema/ledger";
import { encodeWindows1252 } from "@gousset/fixture";
import { eq } from "drizzle-orm";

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

/** The library's French style as the app ships it, version 1. */
function libraryFrench() {
  const found = LIBRARY.find((each) => each.key === "fr-debit-credit");

  if (found === undefined) {
    throw new Error("The library has no French style.");
  }

  return found.profile;
}

test("an agent is told of a library profile's newer version: an unchanged copy takes it at an import, said once; a changed one is updated or kept", async ({
  app,
  user,
  page,
  baseURL,
  mcpClientId,
}, testInfo) => {
  test.setTimeout(120_000);

  const reader = await addUser(app.baseURL, user, {
    name: "Sacha Example",
    email: `sacha.library.worker${app.slot}.${testInfo.repeatEachIndex}@example.com`,
    password: `e2e-sacha-password-${app.slot}`,
  });

  // Copies taken from a version 0 of the French style, which the app's library has at version 1:
  // what an update bringing a newer version leaves. One the user never changed, two he changed.
  const french = libraryFrench();
  const data = openUserData(app.database);
  let owner = "";

  try {
    owner = await data.ownerOf(reader.email);

    const copy = (name: string, definition: typeof french, header: string | null) => ({
      userId: owner,
      name,
      definition,
      header,
      libraryKey: "fr-debit-credit",
      libraryVersion: 0,
      libraryDefinition: french,
    });

    await data.asUser(owner, async (transaction) => {
      await transaction
        .insert(account)
        .values({ userId: owner, name: ACCOUNT_NAME, kind: "current", currency: "EUR" });

      await transaction
        .insert(importProfile)
        .values([
          copy("Never changed", french, "date;date de valeur;libellé;débit;crédit"),
          copy("Changed, to update", { ...french, skipRows: 2 }, null),
          copy("Changed, to keep", { ...french, skipRows: 4 }, null),
        ]);
    });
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

  /** The version of the user's copy named `name`, as the database keeps it. */
  const versionOf = async (name: string) => {
    const reading = openUserData(app.database);

    try {
      const [row] = await reading.asUser(owner, (transaction) =>
        transaction
          .select({ version: importProfile.libraryVersion })
          .from(importProfile)
          .where(eq(importProfile.name, name)),
      );

      return row?.version;
    } finally {
      await reading.close();
    }
  };

  // A read says it all, and writes nothing.
  const read = await call({ action: "profiles" });

  expect(read.isError, read.text).toBe(false);
  expect(read.text).toContain(
    "- Never changed, the user's, from the library (fr-debit-credit, version 0; the library has a version 1, taken on its own at the next import):",
  );
  expect(read.text).toContain(
    "Gousset's library has a version 1 of Changed, to update, which the user changed after taking version 0.",
  );
  expect(await versionOf("Never changed")).toBe(0);

  // An import, a write, brings the unchanged copy up to date, reads with it, and says so once.
  const imported = await call({
    action: "upload",
    file_name: "releve-decembre.csv",
    content_base64: Buffer.from(frenchExport("02")).toString("base64"),
    account: ACCOUNT_NAME,
  });

  expect(imported.isError, imported.text).toBe(false);
  expect(imported.text).toMatch(
    /^Brought up to date from Gousset's library, never changed by the user: Never changed, from version 0 to 1\./,
  );
  expect(imported.text).toContain("2 lines read: 2 added");
  expect(await versionOf("Never changed")).toBe(1);

  const again = await call({ action: "profiles" });

  expect(again.text).not.toContain("Brought up to date");

  // The changed copies: one takes the newer version, the other keeps the user's changes.
  const updated = await call({ action: "update_profile", profile: "Changed, to update" });
  const kept = await call({ action: "keep_profile", profile: "changed, TO KEEP" });

  expect(updated.isError, updated.text).toBe(false);
  expect(updated.text).toContain("Changed, to update now reads as the library's version 1");
  expect(kept.isError, kept.text).toBe(false);
  expect(kept.text).toContain("Kept Changed, to keep as the user changed it");
  expect(await versionOf("Changed, to update")).toBe(1);
  expect(await versionOf("Changed, to keep")).toBe(0);

  const after = await call({ action: "profiles" });

  expect(after.text).not.toContain("Gousset's library has a version 1 of");
});
