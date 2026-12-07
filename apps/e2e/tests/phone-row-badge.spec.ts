import { merchant, statementLine } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import { and, eq } from "drizzle-orm";

import { onPhone } from "../src/frame";
import { importsOn, statementFile } from "../src/imports";
import { addUser, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #474, "How to verify", on a phone: the badge of a line to review yields to its merchant's
// name. The line is held as a possible duplicate of an earlier one at the same shop. Motion: none.
// Every shop, label and amount is invented.

const TODAY = "2026-11-30";
const LABEL = "CB GREENMARKET";
const NAME = "Greenmarket";

const LINES = [
  { bookedOn: "2026-11-21", amountMinor: -5150, label: LABEL, reference: "GM2111" },
  { bookedOn: "2026-11-22", amountMinor: -5200, label: LABEL, reference: "GM2211" },
];

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

test("e2e (phone project): a line to review with a merchant shows the merchant's name, at least its first characters, beside or above its badge", async ({
  page,
  app,
  user,
}) => {
  test.skip(!onPhone(page), "A phone's width only");

  const imports = importsOn(data);
  const person = await addUser(app.baseURL, user, personOfItsOwn("phone-row-badge"));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, "Everyday account");

  const done = await imports.importFile(
    owner,
    accountId,
    statementFile(
      "ofx",
      { ...exampleStatement, from: "2026-11-01", to: "2026-11-28", lines: LINES },
      "everyday-2026-11.ofx",
    ),
  );

  expect(done.status).toBe("done");

  await data.asUser(owner, async (transaction) => {
    await transaction.update(merchant).set({ name: NAME }).where(eq(merchant.userId, owner));

    const [first] = await transaction
      .select({ id: statementLine.id })
      .from(statementLine)
      .where(and(eq(statementLine.userId, owner), eq(statementLine.amountMinor, -5150)));

    await transaction
      .update(statementLine)
      .set({ state: "held", duplicateOfLineId: first?.id })
      .where(and(eq(statementLine.userId, owner), eq(statementLine.amountMinor, -5200)));
  });

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
  await visit(page, "/operations?review=true");

  const row = page
    .getByRole("list", { name: "Operations" })
    .getByRole("listitem")
    .filter({ hasText: "€52.00" });

  const name = row.locator('[data-slot="operation-name"]');
  const icon = row.locator('[data-slot="row-badge-icon"]');

  await expect(name).toHaveText(NAME);
  await expect(icon).toBeVisible();

  const nameBox = await name.boundingBox();
  const iconBox = await icon.boundingBox();

  // Wide enough for a few characters and the ellipsis, the badge's icon after it.
  expect(nameBox?.width).toBeGreaterThanOrEqual(48);
  expect(iconBox?.x).toBeGreaterThanOrEqual((nameBox?.x ?? 0) + (nameBox?.width ?? 0));
  // The badge's words are still the row's.
  await expect(row.getByRole("button", { name: new RegExp(`${NAME}.*To review`) })).toBeVisible();
});
