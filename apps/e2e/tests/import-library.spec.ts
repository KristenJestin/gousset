import { writeFile } from "node:fs/promises";

import type { Page, TestInfo } from "@playwright/test";
import { LIBRARY } from "@gousset/core";
import { account, importProfile, statementImport } from "@gousset/db/schema/ledger";
import { encodeWindows1252 } from "@gousset/fixture";
import { and, eq } from "drizzle-orm";

import { addUser } from "../src/auth";
import { animationsDone, expect, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #258 on the import screen: Gousset ships no import profile. A new user's CSV in a style it
// shipped until 0.6 (the French debit and credit columns) is read by no profile: it waits for its
// columns, and the screen says he can map them and save them, or start from a profile of the
// library. Started from the library's, saved as his own, it reads the file as the shipped one did,
// and his next file of that style on its own. Each test has a user of its own, with one account.

const ACCOUNT = "Everyday account";

const LIBRARY_FRENCH = "French style: debit and credit columns";

/** A user of the test's own, signed in on `page`, with one account; the user's id. */
async function importer(
  app: { baseURL: string; database: string; slot: number },
  admin: Parameters<typeof addUser>[1],
  page: Page,
  name: string,
): Promise<string> {
  const person = await addUser(app.baseURL, admin, {
    name: "Noa Example",
    email: `noa.${name}.worker${String(app.slot)}.${crypto.randomUUID().slice(0, 8)}@example.com`,
    password: `e2e-noa-password-${String(app.slot)}`,
  });

  const data = openUserData(app.database);

  try {
    const owner = await data.ownerOf(person.email);

    await data.asUser(owner, (transaction) =>
      transaction
        .insert(account)
        .values({ userId: owner, name: ACCOUNT, kind: "current", currency: "EUR" }),
    );

    await page.context().addCookies([...person.cookies]);

    return owner;
  } finally {
    await data.close();
  }
}

/**
 * An invented export in the French style Gousset shipped until 0.6, its very header, in
 * Windows-1252, three lines above its table, its days the 12th or before: detection cannot tell
 * the day from the month, and only a profile reads it.
 */
async function frenchExport(testInfo: TestInfo, fileName: string, day: string) {
  const path = testInfo.outputPath(fileName);

  await writeFile(
    path,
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
    ),
  );

  return path;
}

const drop = (page: Page, path: string) =>
  page.locator('[data-slot="file-drop-input"]').setInputFiles(path);

/** Chooses an option of a list named `list`, as a user does. */
async function choose(page: Page, list: string, option: string | RegExp) {
  await page.getByRole("combobox", { name: list }).click();
  await page.getByRole("option", { name: option }).click();
  await expect(page.getByRole("listbox")).toBeHidden();
}

const testRead = (page: Page) => page.getByRole("region", { name: "Test read" });

/** A file's summary, by its name. */
const summaryOf = (page: Page, file: string) =>
  page.getByRole("region", { name: `What ${file} brought` });

const added = (page: Page, file: string) =>
  summaryOf(page, file).first().locator('[data-figure="added"] dd .sr-only');

/** The profile an import of `fileName` recorded: one of the user's, by its name, or a key. */
async function profileOfImport(database: string, owner: string, fileName: string) {
  const data = openUserData(database);

  try {
    const [row] = await data.asUser(owner, (transaction) =>
      transaction
        .select({ profile: importProfile.name, shipped: statementImport.shippedProfile })
        .from(statementImport)
        .leftJoin(importProfile, eq(importProfile.id, statementImport.profileId))
        .where(and(eq(statementImport.fileName, fileName), eq(statementImport.status, "done"))),
    );

    return row;
  } finally {
    await data.close();
  }
}

test("a new user's CSV in a former shipped style is not read by any profile until he maps it or imports the library's; the library's profile then reads it as before", async ({
  app,
  user,
  page,
}, testInfo) => {
  test.setTimeout(150_000);

  const owner = await importer(app, user, page, "library");

  await visit(page, "/import");

  // No profile reads it: it waits for its account, then for its columns, where until 0.6 the
  // shipped French style read it at once.
  await drop(page, await frenchExport(testInfo, "first.csv", "01"));
  await expect(page.getByRole("cell", { name: "Account to choose" })).toBeVisible({
    timeout: 30_000,
  });
  await choose(page, "Account of first.csv", ACCOUNT);
  await page.getByRole("button", { name: "Import into this account" }).click();
  await expect(page.getByRole("cell", { name: "Columns to confirm" })).toBeVisible({
    timeout: 30_000,
  });
  // Its columns are confirmed in the side sheet its card opens (#231).
  await page.getByRole("button", { name: "Confirm the columns" }).click();
  await expect(page.getByRole("table", { name: "The first lines of first.csv" })).toBeVisible({
    timeout: 30_000,
  });

  // The sheet says what to do: map it and save it, or start from the library.
  await expect(page.getByText("No profile of yours reads this file.")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Start from the library" })).toBeVisible();

  // The library's French style, the one Gousset shipped, reads it as it did.
  await choose(page, "Start from the library", new RegExp(LIBRARY_FRENCH));
  await expect(page.getByText("From Gousset's library, version 1")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "What Débit holds" })).toHaveText("Debit");
  await expect(page.getByRole("combobox", { name: "What Crédit holds" })).toHaveText("Credit");
  await expect(testRead(page)).toContainText("CB MARCHÉ DES HALLES");
  await expect(testRead(page)).toContainText("−€18.40");
  await expect(testRead(page)).toContainText("€75.00");

  // Saved as his own under the library's name, which the field offers.
  await expect(page.getByRole("textbox", { name: "Name of the profile" })).toHaveValue(
    LIBRARY_FRENCH,
  );
  await page.getByRole("button", { name: "Save as a profile" }).click();
  await expect(page.getByText(`Saved as ${LIBRARY_FRENCH}`)).toBeVisible();

  await page.getByRole("button", { name: "Read the file this way" }).click();
  await expect(summaryOf(page, "first.csv")).toBeVisible({ timeout: 30_000 });
  await expect(added(page, "first.csv")).toHaveText("2");

  // His next file of that style is read with it on its own, without a preview.
  await drop(page, await frenchExport(testInfo, "second.csv", "05"));
  await choose(page, "Account of second.csv", ACCOUNT);
  await page.getByRole("button", { name: "Import into this account" }).click();
  await expect(summaryOf(page, "second.csv")).toBeVisible({ timeout: 30_000 });
  await expect(added(page, "second.csv")).toHaveText("2");

  expect(await profileOfImport(app.database, owner, "second.csv")).toEqual({
    profile: LIBRARY_FRENCH,
    shipped: null,
  });

  await animationsDone(page);
});

/** The library's French style as the app ships it, version 1. */
function libraryFrench() {
  const found = LIBRARY.find((each) => each.key === "fr-debit-credit");

  if (found === undefined) {
    throw new Error("The library has no French style.");
  }

  return found.profile;
}

test("the import screen says once a copy was brought up to date, and asks for a changed one", async ({
  app,
  user,
  page,
}) => {
  test.setTimeout(90_000);

  const owner = await importer(app, user, page, "notices");

  // Copies taken from a version 0 of the French style, which the app's library has at version 1:
  // what an update bringing a newer version leaves. One never changed, one changed.
  const french = libraryFrench();
  const data = openUserData(app.database);

  try {
    await data.asUser(owner, (transaction) =>
      transaction.insert(importProfile).values([
        {
          userId: owner,
          name: "Never changed",
          definition: french,
          header: "date;date de valeur;libellé;débit;crédit",
          libraryKey: "fr-debit-credit",
          libraryVersion: 0,
          libraryDefinition: french,
        },
        {
          userId: owner,
          name: "Changed by me",
          definition: { ...french, skipRows: 2 },
          libraryKey: "fr-debit-credit",
          libraryVersion: 0,
          libraryDefinition: french,
        },
      ]),
    );
  } finally {
    await data.close();
  }

  await visit(page, "/import");

  const updated = page.getByText(
    "Brought up to date from Gousset's library: Never changed now reads as its version 1.",
  );

  const newer = page.locator('[data-slot="import-prompt"]', {
    hasText: "Gousset's library has a version 1 of Changed by me",
  });

  await expect(updated).toBeVisible();
  await expect(newer).toBeVisible();

  // Kept: the question goes at once.
  await newer.getByRole("button", { name: "Keep mine" }).click();
  await expect(newer).toBeHidden();

  // Said once, answered: neither is said again.
  await visit(page, "/import");
  await animationsDone(page);
  await expect(updated).toBeHidden();
  await expect(newer).toBeHidden();

  await animationsDone(page);
});
