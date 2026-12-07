import { exampleStatement } from "@gousset/fixture";

import { importsOn, statementFile } from "../src/imports";
import { addUser, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #457, "How to verify": a note of the user's own on a line, written in its detail, shown under
// its label in the list, found by the search, kept through a re-import of the same file. The issue's
// invented lines; every name, label and amount is invented.

const TODAY = "2026-07-15";
const GAMES = "CARTE 11/06 STEAMSHOP";
const NOTE = "Skyforge + Tide Runner";

const LINES = [
  { bookedOn: "2026-06-12", amountMinor: -2998, label: GAMES, reference: "NOTE1" },
  { bookedOn: "2026-06-18", amountMinor: -4210, label: "CB GREENMARKET", reference: "NOTE2" },
];

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

test('e2e: the note added in the detail shows under the label in the list, is found by searching "Tide", and survives a re-import of the same file', async ({
  page,
  app,
  user,
}) => {
  const person = await addUser(app.baseURL, user, personOfItsOwn("line-note-web"));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, "Everyday account");
  const file = statementFile("ofx", { ...exampleStatement, lines: LINES });

  expect(await imports.importFile(owner, accountId, file)).toMatchObject({ linesAdded: 2 });

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
  await visit(page, "/operations");

  const rows = page.getByRole("list", { name: "Operations" }).getByRole("listitem");
  const games = rows.filter({ hasText: GAMES });
  const noted = games.locator('[data-slot="operation-note"]');

  await expect(noted).toHaveCount(0);
  await games.getByRole("button").click();

  const sheet = page.getByRole("dialog").first();

  await sheet.getByRole("button", { name: "Add a note" }).click();

  const form = page.getByRole("dialog", { name: "Note" });

  await form.getByRole("textbox", { name: "Note" }).fill(`  ${NOTE}  `);
  await form.getByRole("button", { name: "Save" }).click();

  await expect(form).toBeHidden();
  await expect(sheet.locator('[data-slot="line-note"]')).toHaveCount(1);
  await expect(sheet.locator('[data-slot="line-note"]')).toContainText(NOTE);
  await expect(noted).toHaveText(NOTE);

  await page.keyboard.press("Escape");
  await page.getByRole("searchbox", { name: "Search" }).fill("Tide");
  await expect(rows).toHaveCount(1);
  await expect(noted).toHaveText(NOTE);

  expect(await imports.importFile(owner, accountId, file)).toMatchObject({
    sameFile: true,
    linesAdded: 0,
    linesDuplicate: 2,
  });

  await visit(page, "/operations");
  await expect(rows).toHaveCount(2);
  await expect(noted).toHaveText(NOTE);

  // A refusal is gone once the dialog is closed and opened again.
  await games.getByRole("button").click();
  await sheet.getByRole("button", { name: "Edit the note" }).click();
  await form.getByRole("textbox", { name: "Note" }).fill("x".repeat(501));
  await form.getByRole("button", { name: "Save" }).click();

  const tooLong = form.getByText("A note is 500 characters at most.");

  await expect(tooLong).toBeVisible();
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toBeHidden();
  await sheet.getByRole("button", { name: "Edit the note" }).click();
  await expect(form.getByRole("textbox", { name: "Note" })).toHaveValue(NOTE);
  await expect(tooLong).toHaveCount(0);

  // Emptied, it is removed.
  await form.getByRole("textbox", { name: "Note" }).fill("");
  await form.getByRole("button", { name: "Save" }).click();

  await expect(form).toBeHidden();
  await expect(noted).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Add a note" })).toBeVisible();
});
