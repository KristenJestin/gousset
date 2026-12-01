import { createHash } from "node:crypto";

import { request } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { EXPORT_TABLES } from "@gousset/core";
import { account, institution } from "@gousset/db/schema/ledger";
import { Schema } from "effect";

import type { TestUser } from "../src/auth";
import { downloadExport, readArchive } from "../src/export";
import { solidPng } from "../src/pictures";
import {
  addUser,
  expect,
  expectAccessible,
  fixDay,
  personOfItsOwn,
  test,
  visit,
} from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #209, "How to verify", in the browser: an account's bank is one of the user's banks, picked
// in the account's dialog or made there; a bank's logo, uploaded in Settings, Banks, shows beside
// each of its accounts, and the accounts page groups them by bank, each with its total; the export
// carries the banks, their colours and their logos. The MCP door's half is banks-mcp.spec.ts, the
// update's tools/check-upgrade.sh. Each test has a user of its own; every name is invented and the
// logo is made in code (src/pictures.ts).

/** The interface's words these tests read, in one place while they are settled (#209). */
const WORDS = {
  addAnAccount: "Add an account",
  addTheAccount: "Add the account",
  /** The account dialog's field, a combobox of the user's banks. */
  bank: "Bank",
  /** The option the combobox offers first for a name none of the user's banks has. */
  create: (name: string) => `Create "${name}"`,
  /** The accounts page's segmented choice of grouping. */
  byUse: "By use",
  byBank: "By bank",
  /** Settings, Banks: its list, a bank's sheet (opened from its row), the sheet's logo field. */
  banks: "Banks",
  bankSheet: (name: string) => name,
  logo: "Logo",
  save: "Save",
  /** A bank's sheet: the bank to merge it into, the button, then its confirmation's button. */
  mergeInto: "Merge into another bank",
  merge: "Merge",
} as const;

const TODAY = "2026-11-15";

/** The folder an export writes each bank's logo in, as `<bank id>.png`, `.jpg` or `.webp`. */
const BANK_LOGOS_FOLDER = "institution-logos";

/** A logo made here: a 64 px square of one blue. */
const LOGO = { name: "northbank.png", mimeType: "image/png", buffer: solidPng(64, [30, 80, 140]) };

const versionOf = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 16);

const AVATAR = '[data-slot="avatar"]';

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** A user of the test's own, with nothing yet. */
async function newcomer(app: { baseURL: string }, admin: TestUser, local: string) {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(local));

  return { person, owner: await data.ownerOf(person.email) };
}

/** Banks of `owner`'s, written as the app writes them; their ids, in the order given. */
async function addBanks(
  owner: string,
  banks: ReadonlyArray<{ name: string; color?: string }>,
): Promise<Array<string>> {
  const made = await data.asUser(owner, (transaction) =>
    transaction
      .insert(institution)
      .values(banks.map((bank) => ({ userId: owner, name: bank.name, color: bank.color ?? null })))
      .returning({ id: institution.id, name: institution.name }),
  );

  return banks.map((bank) => made.find((row) => row.name === bank.name)?.id ?? "");
}

type MadeAccount = {
  name: string;
  kind: "current" | "savings";
  bank: string;
  openingMinor: number;
};

/**
 * Accounts of `owner`'s in euros, each at one of their banks, with no line: each one's balance is
 * its opening balance.
 */
async function addAccounts(owner: string, accounts: ReadonlyArray<MadeAccount>): Promise<void> {
  await data.asUser(owner, (transaction) =>
    transaction.insert(account).values(
      accounts.map((each) => ({
        userId: owner,
        name: each.name,
        kind: each.kind,
        currency: "EUR",
        openingBalanceMinor: each.openingMinor,
        institutionId: each.bank,
      })),
    ),
  );
}

/** The page, signed in as `person`, on the fixed day. */
async function signedInAs(page: Page, person: TestUser) {
  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
}

/** An account's link on the accounts page: its accessible name starts with the account's name. */
const accountLink = (within: Page | Locator, name: string) =>
  within.getByRole("link", { name: new RegExp(`^${name}( |$)`) });

/**
 * One of the user's banks the combobox offers: its name first, then how many accounts it holds.
 */
const bankOption = (page: Page, name: string) =>
  page.getByRole("option", { name: new RegExp(`^${name}( |$)`) });

/** An account's row on the accounts page, its avatar beside its link. */
const accountRow = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: accountLink(page, name) });

/** The account dialog, opened from the accounts page. */
async function openAddAccount(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: WORDS.addAnAccount, exact: true }).click();

  const dialog = page.getByRole("dialog", { name: WORDS.addAnAccount });

  await expect(dialog).toBeVisible();

  return dialog;
}

/** A bank's sheet in Settings, Banks, opened from its row in the list. */
async function editBank(page: Page, name: string): Promise<Locator> {
  await visit(page, "/settings/banks");
  await page.getByRole("list", { name: WORDS.banks }).getByText(name, { exact: true }).click();

  const sheet = page.getByRole("dialog", { name: WORDS.bankSheet(name) });

  await expect(sheet).toBeVisible();

  return sheet;
}

/** An avatar showing the bank's uploaded logo, at its own address, drawn by the browser. */
async function expectLogoShown(avatar: Locator, bankId: string, version: string): Promise<void> {
  const image = avatar.locator("img");

  await expect(image).toHaveAttribute("src", `/api/institutions/${bankId}/logo?v=${version}`);
  await expect
    .poll(async () => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
    .toBeGreaterThan(0);
  await expect(avatar).not.toHaveAttribute("data-fallback");
}

/** An avatar of initials, no logo. */
async function expectInitials(avatar: Locator, initials: string): Promise<void> {
  await expect(avatar.locator("img")).toHaveCount(0);
  await expect(avatar).toHaveAttribute("data-fallback", "true");
  await expect(avatar).toHaveText(initials);
}

test("Adding an account offers the user's banks and creates a new one inline in its dialog", async ({
  page,
  app,
  user,
}) => {
  const { person, owner } = await newcomer(app, user, "banks.inline");

  // A bank of theirs already, and another user's bank, which is never offered to them.
  await addBanks(owner, [{ name: "Harbor Broker" }]);

  const other = await newcomer(app, user, "banks.inline.other");

  await addBanks(other.owner, [{ name: "Riverside Bank" }]);

  await signedInAs(page, person);
  await visit(page, "/accounts");

  // The first account: its bank, unknown yet, made from the dialog itself.
  const first = await openAddAccount(page);
  const bank = first.getByRole("combobox", { name: WORDS.bank });

  await first.getByRole("textbox", { name: "Name" }).fill("Everyday account");
  await bank.click();
  await expect(bankOption(page, "Harbor Broker")).toBeVisible();
  await expect(bankOption(page, "Riverside Bank")).toHaveCount(0);

  // A name none of theirs has: its creation is offered first.
  await bank.pressSequentially("Northbank");
  await expect(page.getByRole("option").first()).toContainText(WORDS.create("Northbank"));
  await page.getByRole("option", { name: WORDS.create("Northbank"), exact: true }).click();

  // Made inline: the dialog stays open, the only one, with the new bank in its field.
  await expect(bank).toHaveValue("Northbank");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expectAccessible(page);

  await first.getByRole("button", { name: WORDS.addTheAccount }).click();
  await expect(first).toBeHidden();
  await expect(accountRow(page, "Everyday account").locator(AVATAR)).toBeVisible();

  // The second account: the bank just made is offered beside the other one, and picked.
  const second = await openAddAccount(page);
  const again = second.getByRole("combobox", { name: WORDS.bank });

  await second.getByRole("textbox", { name: "Name" }).fill("Rainy day pot");
  await second.getByRole("combobox", { name: "Kind" }).click();
  await page.getByRole("option", { name: "Savings", exact: true }).click();
  await again.click();
  await expect(bankOption(page, "Harbor Broker")).toBeVisible();
  await expect(bankOption(page, "Northbank")).toBeVisible();
  await expect(bankOption(page, "Riverside Bank")).toHaveCount(0);

  await again.pressSequentially("North");
  await bankOption(page, "Northbank").click();
  await expect(again).toHaveValue("Northbank");
  await second.getByRole("button", { name: WORDS.addTheAccount }).click();
  await expect(second).toBeHidden();
  await expect(accountRow(page, "Rainy day pot").locator(AVATAR)).toBeVisible();

  // One Northbank, made once, and both accounts at it.
  const banks = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: institution.id, name: institution.name })
      .from(institution)
      .orderBy(institution.name),
  );

  expect(banks.map((each) => each.name)).toEqual(["Harbor Broker", "Northbank"]);

  const northbank = banks.find((each) => each.name === "Northbank")?.id;

  const linked = await data.asUser(owner, (transaction) =>
    transaction
      .select({ name: account.name, bank: account.institutionId })
      .from(account)
      .orderBy(account.name),
  );

  expect(linked).toEqual([
    { name: "Everyday account", bank: northbank },
    { name: "Rainy day pot", bank: northbank },
  ]);
});

test("An uploaded logo shows beside each of that bank's accounts; grouping by bank shows each bank's total", async ({
  page,
  app,
  user,
}) => {
  const { person, owner } = await newcomer(app, user, "banks.grouped");

  const [northbank = "", riverside = ""] = await addBanks(owner, [
    { name: "Northbank" },
    { name: "Riverside Bank" },
  ]);

  // Northbank: €1,200 + €300 = €1,500; Riverside Bank: €250.
  await addAccounts(owner, [
    { name: "Everyday account", kind: "current", bank: northbank, openingMinor: 120_000 },
    { name: "Rainy day pot", kind: "savings", bank: northbank, openingMinor: 30_000 },
    { name: "Joint account", kind: "current", bank: riverside, openingMinor: 25_000 },
  ]);

  await signedInAs(page, person);

  // Northbank's logo, picked in its sheet in Settings, Banks.
  const sheet = await editBank(page, "Northbank");

  await sheet
    .getByRole("group", { name: WORDS.logo })
    .locator('input[type="file"]')
    .setInputFiles(LOGO);
  await sheet.getByRole("button", { name: WORDS.save, exact: true }).click();
  await expect(sheet).toBeHidden();

  // Beside each of Northbank's accounts, its logo; beside Riverside Bank's, its initials.
  await visit(page, "/accounts");

  const version = versionOf(LOGO.buffer);

  for (const name of ["Everyday account", "Rainy day pot"]) {
    await expectLogoShown(accountRow(page, name).locator(AVATAR), northbank, version);
  }

  await expectInitials(accountRow(page, "Joint account").locator(AVATAR), "RB");

  // Grouped by bank: one group per bank, named after it, its accounts in it and its total beside
  // its heading.
  await page.getByRole("radio", { name: WORDS.byBank, exact: true }).click();
  await expect(page.getByRole("radio", { name: WORDS.byBank, exact: true })).toBeChecked();

  const north = page.getByRole("region", { name: "Northbank", exact: true });
  const river = page.getByRole("region", { name: "Riverside Bank", exact: true });

  await expect(accountLink(north, "Everyday account")).toBeVisible();
  await expect(accountLink(north, "Rainy day pot")).toBeVisible();
  await expect(accountLink(north, "Joint account")).toHaveCount(0);
  await expect(accountLink(river, "Joint account")).toBeVisible();
  await expect(accountLink(river, "Everyday account")).toHaveCount(0);
  await expect(north.locator("header")).toContainText("€1,500");
  await expect(river.locator("header")).toContainText("€250");
  await expect(page.getByRole("region", { name: "Available", exact: true })).toHaveCount(0);

  // And back to the groups by use.
  await page.getByRole("radio", { name: WORDS.byUse, exact: true }).click();
  await expect(page.getByRole("region", { name: "Available", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Northbank", exact: true })).toHaveCount(0);
});

test("Merging a bank in Settings moves its accounts to the bank kept and removes it", async ({
  page,
  app,
  user,
}) => {
  const { person, owner } = await newcomer(app, user, "banks.merge");

  // Two spellings of one bank, as an update leaves them, and a third bank the merge leaves alone.
  const [northbank = "", twin = "", riverside = ""] = await addBanks(owner, [
    { name: "Northbank" },
    { name: "NorthBank" },
    { name: "Riverside Bank" },
  ]);

  await addAccounts(owner, [
    { name: "Everyday account", kind: "current", bank: northbank, openingMinor: 120_000 },
    { name: "Rainy day pot", kind: "savings", bank: twin, openingMinor: 30_000 },
    { name: "Old savings", kind: "savings", bank: twin, openingMinor: 5_000 },
    { name: "Joint account", kind: "current", bank: riverside, openingMinor: 25_000 },
  ]);

  await signedInAs(page, person);

  // NorthBank's sheet: merged into Northbank, once confirmed.
  const sheet = await editBank(page, "NorthBank");

  await sheet.getByRole("combobox", { name: WORDS.mergeInto }).click();
  await expect(page.getByRole("option", { name: "NorthBank", exact: true })).toHaveCount(0);
  await page.getByRole("option", { name: "Northbank", exact: true }).click();
  await sheet.getByRole("button", { name: WORDS.merge, exact: true }).click();

  const confirmation = page.getByRole("alertdialog");

  await expect(confirmation).toContainText("NorthBank");
  await expect(confirmation).toContainText("Northbank");
  await confirmation.getByRole("button", { name: WORDS.merge, exact: true }).click();
  await expect(confirmation).toBeHidden();
  await expect(sheet).toBeHidden();

  // The list no longer has NorthBank; Northbank and Riverside Bank stay.
  const list = page.getByRole("list", { name: WORDS.banks });

  await expect(list.getByText("NorthBank", { exact: true })).toHaveCount(0);
  await expect(list.getByText("Northbank", { exact: true })).toBeVisible();
  await expect(list.getByText("Riverside Bank", { exact: true })).toBeVisible();

  // In the database: NorthBank gone, its two accounts at Northbank, the others untouched.
  const banks = await data.asUser(owner, (transaction) =>
    transaction.select({ id: institution.id }).from(institution).orderBy(institution.name),
  );

  expect(banks.map((each) => each.id).toSorted()).toEqual([northbank, riverside].toSorted());

  const linked = await data.asUser(owner, (transaction) =>
    transaction
      .select({ name: account.name, bank: account.institutionId })
      .from(account)
      .orderBy(account.name),
  );

  expect(linked).toEqual([
    { name: "Everyday account", bank: northbank },
    { name: "Joint account", bank: riverside },
    { name: "Old savings", bank: northbank },
    { name: "Rainy day pot", bank: northbank },
  ]);

  // And on the accounts page, grouped by bank: Northbank holds the three, NorthBank is no group.
  await visit(page, "/accounts");
  await page.getByRole("radio", { name: WORDS.byBank, exact: true }).click();

  const north = page.getByRole("region", { name: "Northbank", exact: true });

  for (const name of ["Everyday account", "Rainy day pot", "Old savings"]) {
    await expect(accountLink(north, name)).toBeVisible();
  }

  await expect(page.getByRole("region", { name: "NorthBank", exact: true })).toHaveCount(0);
});

const Banks = Schema.Array(
  Schema.Struct({ id: Schema.String, name: Schema.String, color: Schema.NullOr(Schema.String) }),
);

const Accounts = Schema.Array(
  Schema.Struct({ name: Schema.String, institution_id: Schema.NullOr(Schema.String) }),
);

test("Export carries institutions and their look", async ({ app, user }) => {
  const { person, owner } = await newcomer(app, user, "banks.export");

  const [northbank = "", riverside = ""] = await addBanks(owner, [
    { name: "Northbank", color: "teal" },
    { name: "Riverside Bank" },
  ]);

  await addAccounts(owner, [
    { name: "Everyday account", kind: "current", bank: northbank, openingMinor: 0 },
    { name: "Joint account", kind: "current", bank: riverside, openingMinor: 0 },
  ]);

  // Northbank's logo, uploaded to the app's route as its sheet sends it.
  const context = await request.newContext({
    baseURL: app.baseURL,
    storageState: { cookies: [...person.cookies], origins: [] },
  });

  try {
    const uploaded = await context.post(`/api/institutions/${northbank}/logo`, {
      headers: { "Content-Type": "application/octet-stream" },
      data: LOGO.buffer,
    });

    expect(uploaded.status()).toBe(200);
    expect(await uploaded.json()).toEqual({ version: versionOf(LOGO.buffer) });
  } finally {
    await context.dispose();
  }

  const archive = readArchive(await downloadExport(app.baseURL, person));

  // The banks, each with its colour, null for the automatic one.
  const file = EXPORT_TABLES.find((each) => each.table === "institution")?.file;

  expect(file, "institution is exported").toBeDefined();

  const banks = Schema.decodeUnknownSync(Banks)(JSON.parse(archive.text(`${file ?? ""}.json`)));

  const looks = banks.map(({ id, name, color }) => ({ id, name, color }));

  expect(looks.toSorted((one, other) => one.name.localeCompare(other.name))).toEqual([
    { id: northbank, name: "Northbank", color: "teal" },
    { id: riverside, name: "Riverside Bank", color: null },
  ]);

  // Each account names its bank.
  const linked = Schema.decodeUnknownSync(Accounts)(JSON.parse(archive.text("accounts.json")));
  const atBanks = linked.map(({ name, institution_id }) => ({ name, institution_id }));

  expect(atBanks.toSorted((one, other) => one.name.localeCompare(other.name))).toEqual([
    { name: "Everyday account", institution_id: northbank },
    { name: "Joint account", institution_id: riverside },
  ]);

  // Northbank's logo, byte for byte, named by its bank; Riverside Bank has none.
  const logos = Object.keys(archive.files).filter((path) =>
    path.startsWith(`${BANK_LOGOS_FOLDER}/`),
  );

  expect(logos).toEqual([`${BANK_LOGOS_FOLDER}/${northbank}.png`]);
  expect(archive.files[`${BANK_LOGOS_FOLDER}/${northbank}.png`]).toEqual(
    new Uint8Array(LOGO.buffer),
  );
  expect(archive.manifest.about).toContain(`${BANK_LOGOS_FOLDER}/`);
});
