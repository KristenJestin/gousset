import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import type { Client } from "@modelcontextprotocol/client";
import { request } from "@playwright/test";
import type { Page } from "@playwright/test";
import { EXPORT_FORMAT, EXPORT_TABLES, EXPORT_VERSION, MERCHANT_LOGOS_FOLDER } from "@gousset/core";
import { Schema } from "effect";

import { addUser, createUser, signIn } from "../src/auth";
import type { TestUser } from "../src/auth";
import { readArchive } from "../src/export";
import { connectMcp, expect, test, visit } from "../src/test";
import { NOT_EXPORTED, SEED_LOGO, USER_TABLES, keysOf, openUserData } from "../src/user-data";

/** The user tables an export carries, as rows or as files. */
const EXPORTED = USER_TABLES.filter((table) => !NOT_EXPORTED.has(table.name));

/**
 * The user tables an export carries as files, each in its folder: imported files, merchants' logos
 * (#204), banks' logos (#209).
 */
const AS_FILES = new Set(["import_file", "merchant_logo", "institution_logo"]);

/** The folder an export writes each bank's logo in (#209): `<bank id>.png`, `.jpg` or `.webp`. */
const BANK_LOGOS_FOLDER = "institution-logos";

// Issue #22, exporting one's data: from Settings, Data, a user downloads one archive of every row
// of theirs as JSON and CSV, and every file they imported, with a manifest; the MCP door's `data`
// tool says what it holds and where to download it. Each test has a user of its own, seeded with
// the made-up data, so that no other test's rows meet theirs.

/** A user of the test's own, holding the made-up data of two months. */
async function personWithData(
  app: { baseURL: string; database: string; slot: number },
  admin: TestUser,
  local: string,
): Promise<{ person: TestUser; owner: string }> {
  const person = await addUser(app.baseURL, admin, {
    name: "Kim Example",
    email: `kim.${local}.worker${app.slot}@example.com`,
    password: `e2e-kim-password-${app.slot}`,
  });

  const data = openUserData(app.database);

  try {
    const owner = await data.ownerOf(person.email);
    const seeded = await data.seed(owner);

    expect(seeded.lines).toBeGreaterThan(0);

    return { person, owner };
  } finally {
    await data.close();
  }
}

const Imports = Schema.Array(Schema.Struct({ id: Schema.String, file_sha256: Schema.String }));

/** An operation's exact decimals: text, or nothing for a kind that has none. */
const Operations = Schema.Array(
  Schema.Struct({
    kind: Schema.String,
    quantity: Schema.NullOr(Schema.String),
    unit_price: Schema.NullOr(Schema.String),
  }),
);

const Merchants = Schema.Array(
  Schema.Struct({ id: Schema.String, color: Schema.NullOr(Schema.String) }),
);

const Banks = Schema.Array(
  Schema.Struct({ id: Schema.String, color: Schema.NullOr(Schema.String) }),
);

test("an export of the made-up data holds every row", async ({ app, user, page }) => {
  test.setTimeout(90_000);

  const { person, owner } = await personWithData(app, user, "download");

  await page.context().addCookies([...person.cookies]);
  await visit(page, "/settings/data");

  const downloading = page.waitForEvent("download");

  await page.getByRole("link", { name: "Download the export" }).click();

  const download = await downloading;

  expect(download.suggestedFilename()).toMatch(/^gousset-export-\d{4}-\d{2}-\d{2}\.zip$/);

  const archive = readArchive(new Uint8Array(await readFile(await download.path())));

  expect(archive.manifest.format).toBe(EXPORT_FORMAT);
  expect(archive.manifest.version).toBe(EXPORT_VERSION);

  const data = openUserData(app.database);

  try {
    for (const table of EXPORTED) {
      // Every row the user has, as their own transaction sees it.
      const keys = await data.asUser(owner, (transaction) => keysOf(transaction, table));

      expect(keys.length, table.name).toBeGreaterThan(0);

      if (table.name === "import_file") {
        const folders = Object.keys(archive.files).flatMap((path) =>
          path.startsWith("import-files/") ? [path.split("/")[1] ?? ""] : [],
        );

        expect(folders.toSorted(), table.name).toEqual([...keys].toSorted());

        continue;
      }

      // Each merchant's logo (#204), named by its merchant, byte for byte as the seed wrote it.
      if (table.name === "merchant_logo") {
        const logos = Object.keys(archive.files).filter((path) =>
          path.startsWith(`${MERCHANT_LOGOS_FOLDER}/`),
        );

        expect(logos.toSorted(), table.name).toEqual(
          keys.map((key) => `${MERCHANT_LOGOS_FOLDER}/${key}.png`).toSorted(),
        );

        for (const path of logos) {
          expect(archive.files[path], path).toEqual(SEED_LOGO);
        }

        continue;
      }

      // Each bank's logo (#209), named by its bank, byte for byte as the seed wrote it.
      if (table.name === "institution_logo") {
        const logos = Object.keys(archive.files).filter((path) =>
          path.startsWith(`${BANK_LOGOS_FOLDER}/`),
        );

        expect(logos.toSorted(), table.name).toEqual(
          keys.map((key) => `${BANK_LOGOS_FOLDER}/${key}.png`).toSorted(),
        );

        for (const path of logos) {
          expect(archive.files[path], path).toEqual(SEED_LOGO);
        }

        continue;
      }

      const exported = EXPORT_TABLES.find((each) => each.table === table.name);

      expect(exported, `${table.name} is exported`).toBeDefined();

      const file = exported?.file ?? table.name;
      const rows = archive.rows(file);

      // By the column that names a row: its id, or a key of its own for a table of links (#37).
      expect(archive.texts(file, table.key).toSorted(), table.name).toEqual([...keys].toSorted());
      expect(rows, table.name).toHaveLength(keys.length);
      expect(new Set(archive.texts(file, "user_id")), table.name).toEqual(new Set([owner]));
      expect(
        archive.manifest.files.find((each) => each.path === `${file}.json`)?.rows,
        table.name,
      ).toBe(keys.length);
      // The CSV file: a header, then one line per row (no made-up label holds a line break).
      expect(archive.text(`${file}.csv`).trimEnd().split("\r\n"), table.name).toHaveLength(
        keys.length + 1,
      );
    }
  } finally {
    await data.close();
  }

  // A quantity and a unit price are exact decimals (v0.6): written as their text, never as a JSON
  // number a reader would round.
  const operations = Schema.decodeUnknownSync(Operations)(
    JSON.parse(archive.text("investment-operations.json")),
  );

  const bought = operations.filter((row) => row.kind === "purchase");

  expect(bought.length).toBeGreaterThan(0);

  for (const row of bought) {
    expect(row.quantity).toMatch(/^\d+\.\d+$/);
    expect(row.unit_price).toMatch(/^\d+\.\d+$/);
  }

  // A merchant's colour (#204) is in its row; its logo's merchant is one of the merchants.
  const merchants = Schema.decodeUnknownSync(Merchants)(JSON.parse(archive.text("merchants.json")));

  expect(merchants.filter((each) => each.color === "teal")).toHaveLength(1);
  expect(archive.manifest.about).toContain(`${MERCHANT_LOGOS_FOLDER}/`);

  // A bank's colour (#209) is in its row too, and its logo's folder is described.
  const banksFile = EXPORT_TABLES.find((each) => each.table === "institution")?.file ?? "";
  const banks = Schema.decodeUnknownSync(Banks)(JSON.parse(archive.text(`${banksFile}.json`)));

  expect(banks.filter((each) => each.color === "teal")).toHaveLength(1);
  expect(archive.manifest.about).toContain(`${BANK_LOGOS_FOLDER}/`);

  // Each file imported comes back byte for byte: its SHA-256 is the one its import recorded.
  const imports = Schema.decodeUnknownSync(Imports)(JSON.parse(archive.text("imports.json")));

  for (const imported of imports) {
    const [path] = Object.keys(archive.files).filter((each) =>
      each.startsWith(`import-files/${imported.id}/`),
    );

    const content = archive.files[path ?? ""] ?? new Uint8Array();

    expect(createHash("sha256").update(content).digest("hex"), path).toBe(imported.file_sha256);
  }
});

test("every column of every user table is described in the export's manifest", async ({ app }) => {
  const data = openUserData(app.database);

  try {
    // Every table holding a user's rows is exported, but those NOT_EXPORTED says; the imported
    // files go as files.
    expect(EXPORT_TABLES.map((table) => table.table).toSorted()).toEqual(
      EXPORTED.flatMap((table) => (AS_FILES.has(table.name) ? [] : [table.name])).toSorted(),
    );

    for (const table of EXPORT_TABLES) {
      expect(
        table.columns.map((column) => column.name),
        table.table,
      ).toEqual(await data.columnsOf(table.table));
    }
  } finally {
    await data.close();
  }
});

test("the export needs a session", async ({ playwright, app }) => {
  const anonymous = await playwright.request.newContext({ baseURL: app.baseURL });

  try {
    const answer = await anonymous.get("/api/export");

    expect(answer.status()).toBe(401);
    expect(answer.headers()["content-type"]).toContain("application/json");
  } finally {
    await anonymous.dispose();
  }
});

test("a temporary password exports nothing until it is changed", async ({ app, user }) => {
  const person = {
    name: "Lou Example",
    email: `lou.export.worker${app.slot}@example.com`,
    password: `e2e-lou-temporary-${app.slot}`,
  };

  // Created by the administrator, as the users page does: the password is theirs, not Lou's.
  await createUser(app.baseURL, user, person);

  const held = await signIn(app.baseURL, { ...person, cookies: [] });

  const context = await request.newContext({
    baseURL: app.baseURL,
    storageState: { cookies: [...held.cookies], origins: [] },
  });

  try {
    const answer = await context.get("/api/export");

    expect(answer.status()).toBe(403);
    expect(await answer.json()).toEqual({ refused: "PASSWORD_CHANGE_REQUIRED" });
  } finally {
    await context.dispose();
  }
});

// Issue #565, "How to verify": the export starts only from Gousset's own pages.
test("a request to /api/export with Sec-Fetch-Site: cross-site is refused", async ({
  app,
  user,
}) => {
  const context = await request.newContext({
    baseURL: app.baseURL,
    storageState: { cookies: [...user.cookies], origins: [] },
  });

  try {
    for (const site of ["cross-site", "same-site"]) {
      const answer = await context.get("/api/export", { headers: { "Sec-Fetch-Site": site } });

      expect(answer.status()).toBe(403);
      expect(await answer.json()).toEqual({ refused: "CROSS_SITE_REQUEST" });
    }

    // A client with the session that is no browser sends no such header: it still downloads.
    const plain = await context.get("/api/export");

    expect(plain.status()).toBe(200);
    expect(plain.headers()["content-type"]).toBe("application/zip");
  } finally {
    await context.dispose();
  }
});

test("the Settings page's export still downloads", async ({ userPage }) => {
  await visit(userPage, "/settings/data");

  const downloading = userPage.waitForEvent("download");

  await userPage.getByRole("link", { name: "Download the export" }).click();

  expect((await downloading).suggestedFilename()).toMatch(
    /^gousset-export-\d{4}-\d{2}-\d{2}\.zip$/,
  );
});

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

/** The text of a tool's answer, and whether it is an error. */
async function callText(client: Client, name: string, args: { [key: string]: string }) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

test("an MCP client with read access learns what the export holds and where to get it", async ({
  app,
  user,
  page,
  baseURL,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { person, owner } = await personWithData(app, user, "mcp");

  await page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadOnly,
    scope: "read",
    clientId: mcpClientId,
  });

  const answer = await callText(session.client, "data", { action: "export" });

  expect(answer.isError, answer.text).toBe(false);

  const data = openUserData(app.database);

  try {
    for (const table of EXPORTED) {
      const count = (await data.asUser(owner, (transaction) => keysOf(transaction, table))).length;
      const exported = EXPORT_TABLES.find((each) => each.table === table.name);

      // The tables carried as files have a folder each: imported files, merchants' logos (#204),
      // banks' logos (#209).
      if (table.name === "merchant_logo") {
        expect(answer.text).toContain(
          `- ${MERCHANT_LOGOS_FOLDER}/: ${count} logo${count === 1 ? "" : "s"} you uploaded`,
        );

        continue;
      }

      if (table.name === "institution_logo") {
        expect(answer.text).toContain(
          `- ${BANK_LOGOS_FOLDER}/: ${count} logo${count === 1 ? "" : "s"} you uploaded`,
        );

        continue;
      }

      expect(answer.text).toContain(
        exported === undefined
          ? `- import-files/: ${count} files you imported`
          : `- ${exported.file}.json and ${exported.file}.csv: ${count} row${count === 1 ? "" : "s"}, `,
      );
    }
  } finally {
    await data.close();
  }

  expect(answer.text).toContain("Settings, Data (/settings/data)");
});
