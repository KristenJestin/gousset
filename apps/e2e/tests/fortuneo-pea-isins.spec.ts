import { writeFile } from "node:fs/promises";

import type { Client } from "@modelcontextprotocol/client";
import type { Page, TestInfo } from "@playwright/test";
import {
  DatabaseAccountStore,
  Today,
  investmentOperations,
  investmentsLayer,
  securityNameKey,
} from "@gousset/core";
import { securityName } from "@gousset/db/schema/investments";
import { account, statementLine } from "@gousset/db/schema/ledger";
import type { UserTransaction } from "@gousset/db/user-data";
import {
  BROKER_ISINS,
  FORTUNEO_PEA_FUND,
  FORTUNEO_PEA_ROWS,
  fortuneoPeaExport,
  fortuneoPeaRow,
} from "@gousset/fixture";
import { eq, sql } from "drizzle-orm";
import { Effect, Layer, Schema } from "effect";

import { addUser } from "../src/auth";
import { importsOn } from "../src/imports";
import { animationsDone, connectMcp, expect, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #453: Fortuneo's export of a PEA's history names its securities without their ISIN. With
// the library's Fortuneo profile, taken by the user, the import waits on each security's name, the
// user (or an agent over MCP, in the call the waiting answer writes) gives its ISIN once, and the
// next file naming it is read with no question. The export is the issue's, invented
// (`@gousset/fixture`, `fortuneoPeaExport`): ISO-8859-1, CRLF, a decimal point, every row ended by a
// `;`. The ISIN is in the country code XX, which no country has. Each test has a user of its own.
//
// Issue #472: the ISINs given are listed in Settings, Investments and through `imports`, changed
// there (from XX0000000010, given by mistake, to XX0000000002) or forgotten, the next export then
// asking again; and an import undone says they stay.

const PEA = "Harbour PEA";
const { name: FUND, isin: ISIN } = FORTUNEO_PEA_FUND;

/** The fund's name as Gousset compares and lists it (#472). */
const FUND_KEPT = securityNameKey(FUND);

/** The ISIN given by mistake: another invented one, its check digit holding. */
const WRONG_ISIN = BROKER_ISINS.share;

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** A user of the test's own with a PEA kept by its lines, who took the library's Fortuneo profile. */
async function investor(
  app: { baseURL: string; slot: number },
  admin: Parameters<typeof addUser>[1],
  name: string,
) {
  const person = await addUser(app.baseURL, admin, {
    name: "Ines Example",
    email: `ines.${name}.worker${String(app.slot)}.${crypto.randomUUID().slice(0, 8)}@example.com`,
    password: `e2e-ines-password-${String(app.slot)}`,
  });

  const owner = await data.ownerOf(person.email);

  const [pea] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(account)
      .values({ userId: owner, name: PEA, kind: "investment", envelope: "pea", currency: "EUR" })
      .returning({ id: account.id }),
  );

  await importsOn(data).withProfiles((service) => service.take(owner, "fortuneo-operations"));

  return { person, owner, pea: pea?.id ?? "" };
}

/** The PEA's operations, oldest first: kind, amount, quantity, unit price, fees and ISIN. */
async function operationsOf(owner: string, pea: string) {
  const page = await Effect.runPromise(
    investmentOperations(owner, pea, { limit: 500 }).pipe(
      Effect.provide(
        Layer.mergeAll(investmentsLayer, DatabaseAccountStore).pipe(Layer.provideMerge(data.layer)),
      ),
      Effect.provideService(Today, { day: Effect.succeed("2026-12-31") }),
    ),
  );

  return page.operations
    .map((each) => [
      each.bookedOn,
      each.kind,
      each.amount.minor,
      each.quantity,
      each.unitPrice?.value ?? null,
      each.fees.minor,
      each.security?.isin ?? null,
    ])
    .toReversed();
}

/** The two purchases of the issue's file, as read once the ISIN is given. */
const TWO_PURCHASES = [
  ["2026-09-03", "purchase", -4816, "8", "6.02", 0, ISIN],
  ["2026-10-14", "purchase", -7458, "12", "6.215", 0, ISIN],
];

/** A later export of the same PEA: one more purchase of the same fund, no fees. */
const LATER_ROWS = [
  fortuneoPeaRow({
    name: FUND,
    kind: "Achat Comptant",
    date: "05/11/2026",
    quantity: "5.0",
    price: "6.3",
    amount: "-31.50",
  }),
];

const LATER_PURCHASE = ["2026-11-05", "purchase", -3150, "5", "6.3", 0, ISIN];

/** A second fund the same PEA holds, named without its ISIN too. */
const BONDS = "EXAMPLE EURO GOVERNMENT BOND UCITS ETF - Dist";
const BONDS_ISIN = BROKER_ISINS.bond;

const BONDS_ROW = fortuneoPeaRow({
  name: BONDS,
  kind: "Achat Comptant",
  date: "12/11/2026",
  quantity: "3.0",
  price: "10.5",
  amount: "-31.50",
});

const BONDS_PURCHASE = ["2026-11-12", "purchase", -3150, "3", "10.5", 0, BONDS_ISIN];

async function exportFile(testInfo: TestInfo, fileName: string, rows = FORTUNEO_PEA_ROWS) {
  const path = testInfo.outputPath(fileName);

  await writeFile(path, fortuneoPeaExport(rows));

  return path;
}

/** Drops the file on the import screen and chooses the PEA. */
async function dropIntoPea(page: Page, path: string, file: string) {
  await page.locator('[data-slot="file-drop-input"]').setInputFiles(path);
  await expect(page.getByRole("cell", { name: "Account to choose" })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("combobox", { name: `Account of ${file}` }).click();
  await page.getByRole("option", { name: PEA, exact: true }).click();
  await page.getByRole("button", { name: "Import into this account" }).click();
}

const notifications = (page: Page) => page.getByRole("region", { name: "Notifications" });

const summaryOf = (page: Page, file: string) =>
  page.getByRole("region", { name: `What ${file} brought` });

const figure = (page: Page, file: string, name: string) =>
  summaryOf(page, file).first().locator(`[data-figure="${name}"] dd .sr-only`);

test("the invented Fortuneo PEA export with the library's profile waits on its fund, read once its ISIN is given; a second file with the same name is read with no question", async ({
  app,
  user,
  page,
}, testInfo) => {
  test.setTimeout(120_000);

  const { person, owner, pea } = await investor(app, user, "screen");

  await page.context().addCookies([...person.cookies]);
  await visit(page, "/import");

  const file = "HistoriqueOperationsBourse_du_01_09_2026_au_31_10_2026.csv";

  await dropIntoPea(page, await exportFile(testInfo, file), file);

  // It waits on the fund's name, never guessing its ISIN.
  await expect(page.getByRole("cell", { name: "ISINs to give" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(FUND, { exact: true })).toBeVisible();
  expect(await operationsOf(owner, pea)).toEqual([]);

  // An ISIN whose check digit does not hold is refused, and nothing is kept.
  await page.getByRole("textbox", { name: `ISIN of ${FUND}` }).fill("XX0000000003");
  await page.getByRole("button", { name: "Import with these ISINs" }).click();
  await expect(page.getByText("This is not an ISIN")).toBeVisible();

  await page.getByRole("textbox", { name: `ISIN of ${FUND}` }).fill(ISIN);
  await page.getByRole("button", { name: "Import with these ISINs" }).click();
  await expect(figure(page, file, "added")).toHaveText("2", { timeout: 30_000 });
  await expect(summaryOf(page, file)).toContainText("Operations read");

  // Two purchases: 8 at 6.02 for 48.16 and 12 at 6.215 for 74.58, no fees.
  expect(await operationsOf(owner, pea)).toEqual(TWO_PURCHASES);

  // The next export naming the same fund is read alone.
  const later = "HistoriqueOperationsBourse_du_01_11_2026_au_30_11_2026.csv";

  await dropIntoPea(page, await exportFile(testInfo, later, LATER_ROWS), later);
  await expect(figure(page, later, "added")).toHaveText("1", { timeout: 30_000 });
  await expect(page.getByRole("cell", { name: "ISINs to give" })).toHaveCount(0);
  expect(await operationsOf(owner, pea)).toEqual([...TWO_PURCHASES, LATER_PURCHASE]);

  await animationsDone(page);
});

test("the import screen takes the ISINs filled, and says under its field which one is none", async ({
  app,
  user,
  page,
}, testInfo) => {
  test.setTimeout(120_000);

  const { person, owner, pea } = await investor(app, user, "partial");

  await page.context().addCookies([...person.cookies]);
  await visit(page, "/import");

  const file = "two-funds.csv";
  const path = await exportFile(testInfo, file, [...FORTUNEO_PEA_ROWS, BONDS_ROW]);

  await dropIntoPea(page, path, file);
  await expect(page.getByRole("cell", { name: "ISINs to give" })).toBeVisible({ timeout: 30_000 });

  const fund = page.getByRole("textbox", { name: `ISIN of ${FUND}` });
  const bonds = page.getByRole("textbox", { name: `ISIN of ${BONDS}` });
  const give = page.getByRole("button", { name: "Import with these ISINs" });

  // One field wrong, the other left empty: the refusal is the wrong field's.
  await fund.fill("XX0000000003");
  await give.click();
  await expect(fund).toHaveAccessibleDescription(/This is not an ISIN/);
  await expect(fund).toHaveAttribute("aria-invalid", "true");
  await expect(bonds).not.toHaveAttribute("aria-invalid", "true");

  // The one filled is kept; the other is still asked, its field empty.
  await fund.fill(ISIN);
  await give.click();
  await expect(fund).toHaveCount(0);
  await expect(bonds).toHaveValue("");

  await give.click();
  await expect(page.getByText("Give at least one ISIN.")).toBeVisible();

  await bonds.fill(BONDS_ISIN);
  await give.click();
  await expect(figure(page, file, "added")).toHaveText("3", { timeout: 30_000 });
  expect(await operationsOf(owner, pea)).toEqual([...TWO_PURCHASES, BONDS_PURCHASE]);

  await animationsDone(page);
});

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = {
  readonly [key: string]: string | ReadonlyArray<{ readonly name: string; readonly isin: string }>;
};

/** A third export of the same PEA, after the later one. */
const LAST_ROWS = [
  fortuneoPeaRow({
    name: FUND,
    kind: "Achat Comptant",
    date: "19/11/2026",
    quantity: "2.0",
    price: "6.4",
    amount: "-12.80",
  }),
];

/** The two purchases of the issue's file, filed under the ISIN given by mistake. */
const TWO_WRONG = TWO_PURCHASES.map((each) => [...each.slice(0, -1), WRONG_ISIN]);

/** The text of a tool's answer, and whether it is an error. */
async function callText(client: Client, args: Arguments) {
  const result = await client.callTool({ name: "imports", arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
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

test("the same through MCP imports: the ISIN given in the call the waiting import's result writes", async ({
  app,
  user,
  page,
  baseURL,
  mcpClientId,
}) => {
  test.setTimeout(120_000);

  const { person, owner, pea } = await investor(app, user, "mcp");

  await page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const upload = (fileName: string, bytes: Uint8Array) =>
    callText(session.client, {
      action: "upload",
      file_name: fileName,
      content_base64: Buffer.from(bytes).toString("base64"),
      account: PEA,
    });

  const waiting = await upload("HistoriqueOperationsBourse.csv", fortuneoPeaExport());

  expect(waiting.isError, waiting.text).toBe(false);
  expect(waiting.text).toContain(`"${FUND}"`);
  expect(waiting.text).toContain("never guess one");
  expect(await operationsOf(owner, pea)).toEqual([]);

  const answered = await callText(session.client, giveIsinsCall(waiting.text, ISIN));

  expect(answered.isError, answered.text).toBe(false);
  expect(answered.text).toContain(`Imported HistoriqueOperationsBourse.csv into ${PEA}`);
  expect(answered.text).toContain("2 operations read: 2 added, 0 already known (duplicates).");
  expect(await operationsOf(owner, pea)).toEqual(TWO_PURCHASES);

  // The next export naming the same fund is read with no question.
  const later = await upload("HistoriqueOperationsBourse-later.csv", fortuneoPeaExport(LATER_ROWS));

  expect(later.isError, later.text).toBe(false);
  expect(later.text).toContain("1 operations read: 1 added");
  expect(later.text).not.toContain("give_isins");
  expect(await operationsOf(owner, pea)).toEqual([...TWO_PURCHASES, LATER_PURCHASE]);
});

// The review's cases (#453): an agent may answer several names at once, and two files may wait on the
// same name. No browser: the imports run on the database as the app runs them.

test("two partial answers given at once end with the import queued again", async ({
  app,
  user,
}) => {
  const { owner, pea } = await investor(app, user, "at-once");
  const imports = importsOn(data);

  const waiting = await imports.importFile(owner, pea, {
    fileName: "two-funds.csv",
    bytes: fortuneoPeaExport([...FORTUNEO_PEA_ROWS, BONDS_ROW]),
  });

  expect(waiting.securityNamesAsked).toEqual([FUND, BONDS]);

  const give = (name: string, isin: string) =>
    imports.withImports((service) => service.nameSecurities(owner, waiting.id, [{ name, isin }]));

  await Promise.all([give(FUND, ISIN), give(BONDS, BONDS_ISIN)]);

  expect(await imports.show(owner, waiting.id)).toMatchObject({
    status: "queued",
    securityNamesAsked: [],
  });

  await imports.run(owner, waiting.id);
  expect(await operationsOf(owner, pea)).toEqual([...TWO_PURCHASES, BONDS_PURCHASE]);
});

test("an ISIN given in one import reads the others waiting on its name, and narrows those asking more", async ({
  app,
  user,
}) => {
  const { owner, pea } = await investor(app, user, "several");
  const imports = importsOn(data);

  const wait = (fileName: string, rows: ReadonlyArray<ReadonlyArray<string>>) =>
    imports.importFile(owner, pea, { fileName, bytes: fortuneoPeaExport(rows) });

  const first = await wait("first.csv", FORTUNEO_PEA_ROWS);
  const same = await wait("same-fund.csv", LATER_ROWS);
  const more = await wait("two-funds.csv", [...LATER_ROWS, BONDS_ROW]);

  expect([first.status, same.status, more.status]).toEqual(["waiting", "waiting", "waiting"]);

  await imports.withImports((service) =>
    service.nameSecurities(owner, first.id, [{ name: FUND, isin: ISIN }]),
  );

  expect(await imports.show(owner, same.id)).toMatchObject({ status: "queued" });
  expect(await imports.show(owner, more.id)).toMatchObject({
    status: "waiting",
    waitingFor: "securities",
    securityNamesAsked: [BONDS],
  });

  await imports.run(owner, first.id);
  await imports.run(owner, same.id);
  expect(await operationsOf(owner, pea)).toEqual([...TWO_PURCHASES, LATER_PURCHASE]);
});

/** The investor's first export, read with the ISIN given by mistake (#472), without a browser. */
async function answeredByMistake(owner: string, pea: string, fileName: string) {
  const imports = importsOn(data);

  const waiting = await imports.importFile(owner, pea, { fileName, bytes: fortuneoPeaExport() });

  await imports.withImports((service) =>
    service.nameSecurities(owner, waiting.id, [{ name: FUND, isin: WRONG_ISIN }]),
  );
  await imports.run(owner, waiting.id);

  return waiting.id;
}

test("an answered name is listed; changed to another invented ISIN, the next export files under it; forgotten, the next export asks again", async ({
  app,
  user,
  page,
}, testInfo) => {
  test.setTimeout(120_000);

  const { person, owner, pea } = await investor(app, user, "settings");

  await answeredByMistake(owner, pea, "first.csv");
  await page.context().addCookies([...person.cookies]);
  await visit(page, "/settings/investments");

  const row = page.getByRole("listitem").filter({ hasText: FUND_KEPT });

  await expect(row).toContainText(WRONG_ISIN);

  // An ISIN whose check digit does not hold is refused under the field, and nothing changes.
  await page.getByRole("button", { name: `Change the ISIN of ${FUND_KEPT}` }).click();

  const dialog = page.getByRole("dialog", { name: "Change the ISIN" });
  const field = dialog.getByRole("textbox", { name: "ISIN" });

  await field.fill("XX0000000003");
  await dialog.getByRole("button", { name: "Save the ISIN" }).click();
  await expect(field).toHaveAttribute("aria-invalid", "true");

  await field.fill(ISIN);
  await dialog.getByRole("button", { name: "Save the ISIN" }).click();

  // The two purchases saved under the old one would be added again by a file repeating them.
  const changedDialog = page.getByRole("dialog", { name: "ISIN changed" });

  await expect(changedDialog).toContainText(
    `2 operations saved under ${WRONG_ISIN} would be added again`,
  );
  await changedDialog.getByRole("button", { name: "Done" }).click();
  await expect(changedDialog).toBeHidden();
  await expect(row).toContainText(ISIN);

  // The next export files under the new one; what was saved has not moved.
  const later = "later.csv";

  await visit(page, "/import");
  await dropIntoPea(page, await exportFile(testInfo, later, LATER_ROWS), later);
  await expect(figure(page, later, "added")).toHaveText("1", { timeout: 30_000 });
  expect(await operationsOf(owner, pea)).toEqual([...TWO_WRONG, LATER_PURCHASE]);

  await visit(page, "/settings/investments");
  await page.getByRole("button", { name: `Forget the ISIN of ${FUND_KEPT}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Forget the ISIN" }).click();
  await expect(page.getByText("No ISIN given yet")).toBeVisible();

  const last = "last.csv";

  await visit(page, "/import");
  await dropIntoPea(page, await exportFile(testInfo, last, LAST_ROWS), last);
  await expect(page.getByRole("cell", { name: "ISINs to give" })).toBeVisible({ timeout: 30_000 });
  expect(await operationsOf(owner, pea)).toEqual([...TWO_WRONG, LATER_PURCHASE]);

  await animationsDone(page);
});

test("undoing an import says the ISINs given with it stay, and where to change them", async ({
  app,
  user,
  page,
}, testInfo) => {
  test.setTimeout(120_000);

  const { person } = await investor(app, user, "undo");

  await page.context().addCookies([...person.cookies]);
  await visit(page, "/import");

  const file = "first.csv";

  await dropIntoPea(page, await exportFile(testInfo, file), file);
  await page.getByRole("textbox", { name: `ISIN of ${FUND}` }).fill(ISIN);
  await page.getByRole("button", { name: "Import with these ISINs" }).click();
  await expect(figure(page, file, "added")).toHaveText("2", { timeout: 30_000 });

  await summaryOf(page, file).getByRole("button", { name: "Undo this import" }).click();
  await expect(
    notifications(page).getByText("change or forget them in Settings, Investments", {
      exact: false,
    }),
  ).toBeVisible();

  await visit(page, "/settings/investments");
  await expect(page.getByRole("listitem").filter({ hasText: FUND_KEPT })).toContainText(ISIN);
});

test("the same through the tool: listed, changed, forgotten, and an undone import says they stay", async ({
  app,
  user,
  page,
  baseURL,
  mcpClientId,
}) => {
  test.setTimeout(120_000);

  const { person, owner, pea } = await investor(app, user, "mcp-names");
  const first = await answeredByMistake(owner, pea, "first.csv");

  await page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const upload = (fileName: string, bytes: Uint8Array) =>
    callText(session.client, {
      action: "upload",
      file_name: fileName,
      content_base64: Buffer.from(bytes).toString("base64"),
      account: PEA,
    });

  const listed = await callText(session.client, { action: "security_names" });

  expect(listed.text).toContain(`"${FUND_KEPT}": ${WRONG_ISIN}`);

  const changed = await callText(session.client, {
    action: "change_isins",
    isins: [{ name: FUND, isin: ISIN }],
  });

  expect(changed.isError, changed.text).toBe(false);
  expect(changed.text).toContain(
    `2 operations saved under ${WRONG_ISIN} would be added again by a file repeating them`,
  );

  const later = await upload("later.csv", fortuneoPeaExport(LATER_ROWS));

  expect(later.text).toContain("1 operations read: 1 added");
  expect(await operationsOf(owner, pea)).toEqual([...TWO_WRONG, LATER_PURCHASE]);

  // The first import was answered with the name: undone, it says the answer stays.
  const undone = await callText(session.client, { action: "undo", import: first });

  expect(undone.text).toContain(`The ISINs given with it stay: "${FUND_KEPT}": ${ISIN}.`);
  expect(undone.text).toContain("Settings, Investments");

  // With nothing left saved under the ISIN replaced, a change warns of nothing.
  const back = await callText(session.client, {
    action: "change_isins",
    isins: [{ name: FUND, isin: WRONG_ISIN }],
  });

  const again = await callText(session.client, {
    action: "change_isins",
    isins: [{ name: FUND, isin: BONDS_ISIN }],
  });

  expect(back.isError, back.text).toBe(false);
  expect(again.text).not.toContain("added again");

  const forgotten = await callText(session.client, { action: "forget_isin", name: FUND });

  expect(forgotten.isError, forgotten.text).toBe(false);

  const last = await upload("last.csv", fortuneoPeaExport(LAST_ROWS));

  expect(last.text).toContain('"action":"give_isins"');
  expect(await operationsOf(owner, pea)).toEqual([LATER_PURCHASE]);
});

test("an import read alone with an ISIN given before says nothing of it when undone", async ({
  app,
  user,
}) => {
  const { owner, pea } = await investor(app, user, "alone");
  const imports = importsOn(data);

  const first = await answeredByMistake(owner, pea, "first.csv");

  const later = await imports.importFile(owner, pea, {
    fileName: "later.csv",
    bytes: fortuneoPeaExport(LATER_ROWS),
  });

  const undo = (importId: string) =>
    imports.withImports((service) => service.undo(owner, importId));

  expect((await undo(later.id)).answersKept).toEqual([]);
  expect((await undo(first)).answersKept).toEqual([{ name: FUND_KEPT, isin: WRONG_ISIN }]);
});

/** The user's answers as they stand. */
const namesOf = (owner: string) =>
  importsOn(data).withImports((service) => service.securityNames(owner));

test("change_isins with one ISIN that is none, or one name never answered, changes nothing", async ({
  app,
  user,
  page,
  baseURL,
  mcpClientId,
}) => {
  test.setTimeout(120_000);

  const { person, owner, pea } = await investor(app, user, "all-or-none");

  await answeredByMistake(owner, pea, "first.csv");
  await page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const change = (isins: ReadonlyArray<{ readonly name: string; readonly isin: string }>) =>
    callText(session.client, { action: "change_isins", isins });

  const invalid = await change([
    { name: FUND, isin: ISIN },
    { name: BONDS, isin: "XX0000000003" },
  ]);

  expect(invalid.isError, invalid.text).toBe(true);
  expect(invalid.text).toContain("XX0000000003 is no ISIN");

  // The second name was never answered, and comes after the fund: the fund's update is undone.
  const unknown = await change([
    { name: FUND, isin: ISIN },
    { name: "EXAMPLE ZZ FUND NEVER ANSWERED", isin: BONDS_ISIN },
  ]);

  expect(unknown.isError, unknown.text).toBe(true);
  expect(unknown.text).toContain('No ISIN was given for "EXAMPLE ZZ FUND NEVER ANSWERED"');
  expect(await namesOf(owner)).toEqual([{ name: FUND_KEPT, isin: WRONG_ISIN }]);
});

const Blocked = Schema.Struct({ rows: Schema.Array(Schema.Struct({ blocked: Schema.Boolean })) });

/** Whether another connection waits for a lock this transaction holds. */
async function blocksAnother(transaction: UserTransaction): Promise<boolean> {
  const result = await transaction.execute(
    sql`select exists (
          select from pg_locks
          where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))
        ) as blocked`,
  );

  return Schema.decodeUnknownSync(Blocked)(result).rows[0]?.blocked === true;
}

test("a name forgotten while its ISIN is being changed stays forgotten", async ({ app, user }) => {
  const { owner, pea } = await investor(app, user, "forgotten-meanwhile");

  await answeredByMistake(owner, pea, "first.csv");

  // A connection of its own forgets the name, and holds its transaction while the change runs.
  const forgetting = openUserData(app.database);
  let changing: Promise<string> = Promise.resolve("not started");

  try {
    await forgetting.asUser(owner, async (transaction) => {
      await transaction.delete(securityName).where(eq(securityName.name, FUND_KEPT));

      changing = importsOn(data).withImports((service) =>
        service.changeSecurityNames(owner, [{ name: FUND, isin: ISIN }]).pipe(
          Effect.as("changed"),
          Effect.catchTag("SecurityNameNotAnswered", () => Effect.succeed("not answered")),
        ),
      );

      await expect.poll(() => blocksAnother(transaction), { timeout: 10_000 }).toBe(true);
    });

    expect(await changing).toBe("not answered");
    expect(await namesOf(owner)).toEqual([]);
  } finally {
    await forgetting.close();
  }
});

test("a change counts the saved operations whose key holds the ISIN replaced, none otherwise", async ({
  app,
  user,
}) => {
  const { owner, pea } = await investor(app, user, "counted");

  await answeredByMistake(owner, pea, "first.csv");

  // One of the two purchases keyed by a broker's reference: a file repeating it knows it.
  await data.asUser(owner, async (transaction) => {
    const [line] = await transaction
      .select({ id: statementLine.id })
      .from(statementLine)
      .where(eq(statementLine.bookedOn, "2026-09-03"));

    await transaction
      .update(statementLine)
      .set({ dedupKey: "reference:EXAMPLE-1" })
      .where(eq(statementLine.id, line?.id ?? ""));
  });

  const change = (isin: string) =>
    importsOn(data).withImports((service) =>
      service.changeSecurityNames(owner, [{ name: FUND, isin }]),
    );

  // The same ISIN again replaces nothing.
  expect((await change(WRONG_ISIN)).repeatable).toEqual([]);
  expect((await change(ISIN)).repeatable).toEqual([{ isin: WRONG_ISIN, operations: 1 }]);
  // Nothing is saved under the one replaced now.
  expect((await change(WRONG_ISIN)).repeatable).toEqual([]);
});
