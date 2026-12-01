import { randomUUID } from "node:crypto";

import type { Page } from "@playwright/test";
import {
  DatabaseAccountStore,
  DatabaseCategoryStore,
  createAccount,
  noteBalance,
} from "@gousset/core";
import type { AccountStore, CategoryStore } from "@gousset/core";
import { lineAttachment, statementLine } from "@gousset/db/schema/ledger";
import type { Client } from "@modelcontextprotocol/client";
import { and, eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { strToU8 } from "fflate";

import type { TestUser } from "../src/auth";
import { detailAtRest, lineDetail } from "../src/frame";
import {
  addUser,
  animationsDone,
  connectMcp,
  expect,
  fixDay,
  personOfItsOwn,
  test,
  visit,
} from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #347: a noted balance's movement line, which Gousset makes again or deletes with its
// balance, takes no receipt, and the receipts already on one (attached before #347) are never
// deleted unsaid: removing the balance, or keeping the account by its lines, is refused until they
// are deleted, in the browser and through the official MCP client; correcting the balance keeps
// them, since the line stays, even when its movement falls to zero or a balance before it changes
// it. Each test has a user of its own, with a securities account kept by
// its balance, opened on 2026-03-02 with 1,000.00 on it. Every amount and name is invented.

const TODAY = "2026-11-15";
const ACCOUNT = "Securities account";
const MOVEMENT = "Balance movement";
const OCTOBER_END = "2026-10-31";

/** The name of the receipt attached to a movement before #347, as a test seeds it. */
const EARLIER = "statement-october.pdf";

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** Runs the accounts' logic on the worker's database. */
const run = <A, E>(effect: Effect.Effect<A, E, AccountStore | CategoryStore>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(DatabaseAccountStore, DatabaseCategoryStore).pipe(Layer.provide(data.layer)),
      ),
    ),
  );

/**
 * A user of the test's own with the securities account, its balance noted at 1,064.20 at the end of
 * October, signed in on `TODAY`: the user, the account and its movement line.
 */
async function withNotedSecurities(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  const created = await run(
    createAccount(owner, {
      name: ACCOUNT,
      choice: "securities",
      institution: "Riverside Bank",
      currency: "EUR",
      mode: "balance",
      openingBalanceMinor: 100_000,
      openedOn: "2026-03-02",
    }),
  );

  await run(noteBalance(owner, created.id, OCTOBER_END, 106_420));

  const [movement] = await data.asUser(owner, (each) =>
    each
      .select({ id: statementLine.id })
      .from(statementLine)
      .where(and(eq(statementLine.accountId, created.id), eq(statementLine.source, "balance"))),
  );

  if (movement === undefined) {
    throw new Error("The noted balance made no movement line.");
  }

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);

  return { owner, accountId: created.id, lineId: movement.id };
}

/**
 * A receipt's row on the line, as one attached before #347 is: its row alone, no file on disk (the
 * receipts' spec attaches real files). Its id.
 */
async function attachedBefore(owner: string, lineId: string): Promise<string> {
  const [row] = await data.asUser(owner, (each) =>
    each
      .insert(lineAttachment)
      .values({
        userId: owner,
        lineId,
        fileName: EARLIER,
        mediaType: "application/pdf",
        size: 2048,
        storedName: randomUUID(),
      })
      .returning({ id: lineAttachment.id }),
  );

  if (row === undefined) {
    throw new Error("The insert returned no row.");
  }

  return row.id;
}

/** The names of the receipts kept for a line. */
async function receiptsOf(owner: string, lineId: string): Promise<ReadonlyArray<string>> {
  const rows = await data.asUser(owner, (each) =>
    each
      .select({ fileName: lineAttachment.fileName })
      .from(lineAttachment)
      .where(eq(lineAttachment.lineId, lineId)),
  );

  return rows.map((row) => row.fileName);
}

/** Opens the movement's detail from the account's operations of October. */
async function openMovement(page: Page, accountId: string) {
  await visit(page, `/operations?month=2026-10&account=${accountId}`);
  // Once hydrated, the list places its rows itself, from script: a press on a row then opens it.
  await expect(page.locator('[data-slot="operation-row"][style*="top"]').first()).toBeAttached();
  await page
    .locator('[data-slot="operation-row"]')
    .filter({ hasText: MOVEMENT })
    .getByRole("button")
    .first()
    .click();

  const detail = lineDetail(page, MOVEMENT);

  await expect(detail).toBeVisible();
  await detailAtRest(detail);

  return detail;
}

test("attach a receipt to an investment account's movement line: refused", async ({
  page,
  app,
  user,
}) => {
  const { owner, accountId, lineId } = await withNotedSecurities(page, app, user, "movement-pdf");

  // Its detail offers no receipt: the line is the balance's, made again with it.
  const detail = await openMovement(page, accountId);

  await expect(detail).toContainText("Made from a noted balance");
  await expect(detail.getByRole("region", { name: "Receipts" })).toHaveCount(0);

  // Sent all the same, as the upload route takes it: refused, with a code the page says.
  const answer = await page.request.post(
    `${app.baseURL}/api/lines/${lineId}/receipts?${new URLSearchParams({ name: "statement.pdf" }).toString()}`,
    {
      headers: { "Content-Type": "application/octet-stream" },
      data: Buffer.from(strToU8("%PDF-1.7\nmade up")),
    },
  );

  expect(answer.status()).toBe(422);
  expect(await answer.json()).toEqual({ refused: "LINE_FROM_BALANCE" });
  expect(await receiptsOf(owner, lineId)).toEqual([]);
});

test("removing a noted balance whose movement holds a receipt is refused, naming it", async ({
  page,
  app,
  user,
}) => {
  test.setTimeout(60_000);

  const { owner, accountId, lineId } = await withNotedSecurities(page, app, user, "movement-kept");

  await attachedBefore(owner, lineId);
  await visit(page, `/accounts/${accountId}`);
  await page.getByRole("button", { name: "Note a balance", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "Note a balance" });
  const calendar = page.locator('[data-slot="date-picker-content"]');

  await dialog.getByRole("button", { name: "Choose a date" }).click();
  await calendar.getByRole("button", { name: "Previous month" }).click();
  await calendar.getByRole("gridcell", { name: /October 31, 2026/ }).click();
  await dialog.getByRole("button", { name: "Remove", exact: true }).click();
  await page
    .getByRole("alertdialog", { name: /^Remove the balance of / })
    .getByRole("button", { name: "Remove", exact: true })
    .click();

  // The dialog stays, saying which receipt to delete first; the balance and its line stay too.
  await expect(dialog).toContainText(EARLIER);
  await expect(dialog).toBeVisible();
  expect(await receiptsOf(owner, lineId)).toEqual([EARLIER]);

  // That receipt is still shown on its line, where it is deleted.
  const detail = await openMovement(page, accountId);

  await expect(detail.getByRole("region", { name: "Receipts" })).toContainText(EARLIER);
  await animationsDone(page);
});

test("keeping the account by its lines while its movement holds a receipt is refused, naming it", async ({
  page,
  app,
  user,
}) => {
  const { owner, accountId, lineId } = await withNotedSecurities(page, app, user, "movement-mode");

  await attachedBefore(owner, lineId);
  await visit(page, `/accounts/${accountId}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();

  const form = page.getByRole("dialog", { name: "Edit the account" });

  await form.getByRole("combobox", { name: "Tracking" }).click();
  await page.getByRole("option", { name: "Lines", exact: true }).click();
  await form.getByRole("button", { name: "Save" }).click();

  // The form stays, saying which receipt to delete first; the account, its movement and the
  // receipt stay as they were.
  await expect(form).toContainText(EARLIER);
  await expect(form).toBeVisible();
  expect(await receiptsOf(owner, lineId)).toEqual([EARLIER]);
  await animationsDone(page);
});

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

/** The text of a tool's answer, and whether it is an error. */
async function callTool(client: Client, name: string, args: { readonly [key: string]: string }) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

test("through MCP, a balance whose movement holds a receipt is neither removed nor switched to lines, and a correction keeps it", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  const { owner, lineId } = await withNotedSecurities(page, app, user, "movement-mcp");
  const receipt = await attachedBefore(owner, lineId);

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const deleteFirst = `A valid call: lines ${JSON.stringify({ action: "delete_receipt", receipt })}`;

  // Removing the balance would delete its movement, and the receipt with it: refused.
  const removing = await callTool(client, "accounts", {
    action: "note_balance",
    name: ACCOUNT,
    day: OCTOBER_END,
    balance: "",
  });

  expect(removing.isError, removing.text).toBe(true);
  expect(removing.text).toContain(EARLIER);
  expect(removing.text).toContain(deleteFirst);

  // Kept by its lines, the account would lose its movements: refused the same way.
  const switching = await callTool(client, "accounts", {
    action: "edit",
    name: ACCOUNT,
    mode: "lines",
  });

  expect(switching.isError, switching.text).toBe(true);
  expect(switching.text).toContain(EARLIER);
  expect(switching.text).toContain(deleteFirst);

  // A correction keeps the line, and so its receipt.
  const correcting = await callTool(client, "accounts", {
    action: "note_balance",
    name: ACCOUNT,
    day: OCTOBER_END,
    balance: "1,100.00",
  });

  expect(correcting.isError, correcting.text).toBe(false);
  expect(correcting.text).toContain("Corrected:");
  expect(await receiptsOf(owner, lineId)).toEqual([EARLIER]);

  // Back to the opening balance, the movement is nothing: still a line, its receipt on it.
  const nothing = await callTool(client, "accounts", {
    action: "note_balance",
    name: ACCOUNT,
    day: OCTOBER_END,
    balance: "1,000.00",
  });

  expect(nothing.isError, nothing.text).toBe(false);
  expect(await receiptsOf(owner, lineId)).toEqual([EARLIER]);

  // A balance noted before it, then corrected, changes its movement again: the same line.
  for (const balance of ["1,050.00", "1,020.00"]) {
    const before = await callTool(client, "accounts", {
      action: "note_balance",
      name: ACCOUNT,
      day: "2026-09-30",
      balance,
    });

    expect(before.isError, before.text).toBe(false);
    expect(await receiptsOf(owner, lineId)).toEqual([EARLIER]);
  }

  // Once the receipt is deleted, on the user's word, the balance goes.
  const deleted = await callTool(client, "lines", { action: "delete_receipt", receipt });

  expect(deleted.isError, deleted.text).toBe(false);

  const removed = await callTool(client, "accounts", {
    action: "note_balance",
    name: ACCOUNT,
    day: OCTOBER_END,
    balance: "",
  });

  expect(removed.isError, removed.text).toBe(false);
  expect(removed.text).toContain("Removed:");
});
