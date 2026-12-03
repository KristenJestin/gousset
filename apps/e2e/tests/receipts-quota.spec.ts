import { request } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";
import { deleteReceipt, receiptStorageLayer } from "@gousset/core";
import { lineAttachment, statementLine } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import { eq } from "drizzle-orm";
import { Effect, Layer, Schema } from "effect";
import { strToU8 } from "fflate";

import { receiptsDirectory } from "../src/app-server";
import type { TestUser } from "../src/auth";
import { lineDetail } from "../src/frame";
import { importsOn, statementFile } from "../src/imports";
import { addUser, animationsDone, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #394, a quota of receipts per user: past what the installation allows, in count or in
// bytes, attaching is refused with a message and nothing is kept; deleting one makes room again;
// another user's receipts count apart; two uploads at once are never both let through past it.
// This file's app takes 3 receipts of 1 MB at most, 2 MB in all, per user, so that a quota is
// reached with a few small files. Each test has a user of its own; every name is invented.
test.use({
  appEnvironment: { RECEIPT_MAX_MB: "1", RECEIPT_QUOTA_COUNT: "3", RECEIPT_QUOTA_MB: "2" },
});

const TODAY = "2026-11-15";
const PDF = strToU8("%PDF-1.7\n");

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(async ({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** An invented PDF: its signature, then bytes of nothing in particular. */
function madeUpFile(size: number): Buffer {
  const file = Buffer.alloc(size);

  file.set(PDF);

  for (let at = PDF.length; at < size; at += 1) {
    file[at] = (at * 31) % 256;
  }

  return file;
}

const Uploaded = Schema.Struct({ receipt: Schema.Struct({ id: Schema.String }) });

const Refused = Schema.Struct({
  refused: Schema.String,
  kind: Schema.optional(Schema.String),
  limit: Schema.optional(Schema.Number),
});

type Person = { person: TestUser; owner: string; lines: ReadonlyArray<string> };

/** A user of the test's own, with `count` lines in October: the label of each is "CB QUOTA n". */
async function personWithLines(
  app: { baseURL: string },
  admin: TestUser,
  local: string,
  count: number,
): Promise<Person> {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, "Everyday account");

  await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", {
      ...exampleStatement,
      lines: Array.from({ length: count }, (_, index) => ({
        bookedOn: `2026-10-${String(index + 1).padStart(2, "0")}`,
        amountMinor: -1000 - index,
        label: `CB QUOTA ${index + 1}`,
        reference: `E2E-QUOTA-${owner}-${index}`,
      })),
    }),
  );

  const rows = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: statementLine.id, label: statementLine.label })
      .from(statementLine)
      .where(eq(statementLine.accountId, accountId)),
  );

  return {
    person,
    owner,
    lines: rows.toSorted((a, b) => a.label.localeCompare(b.label)).map((row) => row.id),
  };
}

const signedIn = (app: { baseURL: string }, person: TestUser) =>
  request.newContext({
    baseURL: app.baseURL,
    storageState: { cookies: [...person.cookies], origins: [] },
  });

/** Uploads `content` to `lineId` as a page does: the status and the JSON answer. */
async function upload(http: APIRequestContext, lineId: string, name: string, content: Buffer) {
  const answer = await http.post(
    `/api/lines/${lineId}/receipts?${new URLSearchParams({ name }).toString()}`,
    { headers: { "Content-Type": "application/octet-stream" }, data: content },
  );

  return { status: answer.status(), body: await answer.json() };
}

/** Deletes a receipt as the page does, through the core, on the worker's database and directory. */
async function deleting(database: string, owner: string, receiptId: string) {
  const layer = Layer.mergeAll(data.layer, receiptStorageLayer(receiptsDirectory(database)));

  await Effect.runPromise(Effect.provide(deleteReceipt(owner, receiptId), layer));
}

async function kept(owner: string): Promise<ReadonlyArray<{ id: string; fileName: string }>> {
  return data.asUser(owner, (transaction) =>
    transaction
      .select({ id: lineAttachment.id, fileName: lineAttachment.fileName })
      .from(lineAttachment)
      .orderBy(lineAttachment.fileName),
  );
}

test("a user at the count quota is refused, and attaches again once one is deleted", async ({
  app,
  user,
}) => {
  const kim = await personWithLines(app, user, "quota-count", 4);
  const http = await signedIn(app, kim.person);

  try {
    const ids: Array<string> = [];

    for (const [index, line] of kim.lines.slice(0, 3).entries()) {
      const answer = await upload(http, line, `fuel-${index}.pdf`, madeUpFile(10_000));

      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      ids.push(Schema.decodeUnknownSync(Uploaded)(answer.body).receipt.id);
    }

    // The fourth is refused, the limit named, and nothing of it is kept.
    const fourth = await upload(http, kim.lines[3] ?? "", "fuel-3.pdf", madeUpFile(10_000));

    expect(fourth.status).toBe(413);
    expect(Schema.decodeUnknownSync(Refused)(fourth.body)).toEqual({
      refused: "RECEIPT_QUOTA",
      kind: "count",
      limit: 3,
    });
    expect((await kept(kim.owner)).map((row) => row.fileName)).toEqual([
      "fuel-0.pdf",
      "fuel-1.pdf",
      "fuel-2.pdf",
    ]);

    // Deleting keeps working at the quota, and makes room.
    await deleting(app.database, kim.owner, ids[0] ?? "");

    const again = await upload(http, kim.lines[3] ?? "", "fuel-3.pdf", madeUpFile(10_000));

    expect(again.status, JSON.stringify(again.body)).toBe(200);
  } finally {
    await http.dispose();
  }
});

test("the bytes of a user's receipts are counted too", async ({ app, user }) => {
  const lou = await personWithLines(app, user, "quota-bytes", 3);
  const http = await signedIn(app, lou.person);

  try {
    // 1 MB, then 0.9 MB: 1.9 of the 2 MB.
    for (const [index, size] of [1_000_000, 900_000].entries()) {
      const answer = await upload(
        http,
        lou.lines[index] ?? "",
        `scan-${index}.pdf`,
        madeUpFile(size),
      );

      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    }

    const over = await upload(http, lou.lines[2] ?? "", "scan-2.pdf", madeUpFile(500_000));

    expect(over.status).toBe(413);
    expect(Schema.decodeUnknownSync(Refused)(over.body)).toEqual({
      refused: "RECEIPT_QUOTA",
      kind: "bytes",
      limit: 2_000_000,
    });

    // What fits is still taken.
    const fits = await upload(http, lou.lines[2] ?? "", "scan-2.pdf", madeUpFile(100_000));

    expect(fits.status, JSON.stringify(fits.body)).toBe(200);
  } finally {
    await http.dispose();
  }
});

test("another user's receipts count apart", async ({ app, user }) => {
  const [ann, bob] = await Promise.all([
    personWithLines(app, user, "quota-ann", 4),
    personWithLines(app, user, "quota-bob", 1),
  ]);

  const annHttp = await signedIn(app, ann.person);
  const bobHttp = await signedIn(app, bob.person);

  try {
    for (const [index, line] of ann.lines.slice(0, 3).entries()) {
      expect((await upload(annHttp, line, `ann-${index}.pdf`, madeUpFile(10_000))).status).toBe(
        200,
      );
    }

    expect(
      (await upload(annHttp, ann.lines[3] ?? "", "ann-3.pdf", madeUpFile(10_000))).status,
    ).toBe(413);

    // Ann's quota is reached; Bob's is not, and Ann's receipts are untouched.
    expect(
      (await upload(bobHttp, bob.lines[0] ?? "", "bob-0.pdf", madeUpFile(10_000))).status,
    ).toBe(200);
    expect(await kept(ann.owner)).toHaveLength(3);
    expect((await kept(bob.owner)).map((row) => row.fileName)).toEqual(["bob-0.pdf"]);
  } finally {
    await annHttp.dispose();
    await bobHttp.dispose();
  }
});

test("two uploads at once never pass the quota", async ({ app, user }) => {
  const eve = await personWithLines(app, user, "quota-race", 6);
  const http = await signedIn(app, eve.person);

  try {
    const answers = await Promise.all(
      eve.lines.map((line, index) => upload(http, line, `race-${index}.pdf`, madeUpFile(10_000))),
    );

    // Six at once, three allowed: exactly three are kept, the others refused for the quota.
    expect(answers.filter((each) => each.status === 200)).toHaveLength(3);
    expect(answers.filter((each) => each.status === 413)).toHaveLength(3);
    expect(await kept(eve.owner)).toHaveLength(3);
  } finally {
    await http.dispose();
  }
});

/** The page, signed in as `person`, on the fixed day. */
async function as(page: Page, person: TestUser, path: string) {
  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
  await visit(page, path);
}

test("the attach dialog says the room left, and the quota reached in the browser", async ({
  page,
  app,
  user,
}) => {
  const zoe = await personWithLines(app, user, "quota-ui", 4);
  const http = await signedIn(app, zoe.person);

  try {
    // Two of the three receipts kept, 1.5 MB of the 2 MB.
    for (const [index, size] of [1_000_000, 500_000].entries()) {
      expect(
        (await upload(http, zoe.lines[index] ?? "", `kept-${index}.pdf`, madeUpFile(size))).status,
      ).toBe(200);
    }

    await as(page, zoe.person, "/operations?month=2026-10");
    await expect(page.locator('[data-slot="operation-row"][style*="top"]').first()).toBeAttached();
    await page
      .locator('[data-slot="operation-row"]')
      .filter({ hasText: "CB QUOTA 3" })
      .getByRole("button")
      .first()
      .click();

    const detail = lineDetail(page, "CB QUOTA 3");

    await expect(detail).toBeVisible();
    await animationsDone(page);
    await detail
      .getByRole("region", { name: "Receipts" })
      .getByRole("button", { name: "Attach a receipt" })
      .click();

    const dialog = page.getByRole("dialog", { name: "Attach a receipt" });

    // The room left, in one line: one receipt, and 0.5 MB.
    await expect(dialog).toContainText("Receipts left: 1, space left: 0.5 MB.");

    // A file past the bytes left is refused with the limit named, and the dialog stays usable.
    await dialog.locator('[data-slot="file-button-input"]').setInputFiles({
      name: "big.pdf",
      mimeType: "application/pdf",
      buffer: madeUpFile(600_000),
    });
    await expect(dialog).toContainText("(2 MB)");
    await expect(dialog.getByRole("button", { name: "Choose a file" })).toBeEnabled();
    expect(await kept(zoe.owner)).toHaveLength(2);

    // One that fits is attached; the next attempt finds no room.
    await dialog.locator('[data-slot="file-button-input"]').setInputFiles({
      name: "small.pdf",
      mimeType: "application/pdf",
      buffer: madeUpFile(100_000),
    });
    await expect(dialog).toBeHidden();
    await expect.poll(async () => (await kept(zoe.owner)).length).toBe(3);

    await detail
      .getByRole("region", { name: "Receipts" })
      .getByRole("button", { name: "Attach a receipt" })
      .click();
    await expect(dialog).toContainText(
      "You have no room left: delete a receipt to attach another.",
    );
  } finally {
    await http.dispose();
  }
});
