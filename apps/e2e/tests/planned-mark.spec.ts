import type { Client } from "@modelcontextprotocol/client";
import type { Locator, Page } from "@playwright/test";
import { exampleStatement } from "@gousset/fixture";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #454: a line that pays a planned payment's occurrence says so in the lists of lines and in
// MCP's `lines` `search`. Each test has a user of its own and a current account; the planned
// payments are declared with `planned` `create`, then a statement is imported as the import job
// runs it. The invented lines of the issue; every name, label and amount is invented.
//
// The MCP door and the import read today from the server's clock: March 2026 is past by then. The
// browser's pages read a fixed day (`fixDay`), so that the days are written without their year.

const TODAY = "2026-04-15";
const CURRENT = "Everyday account";
const PHONE = "Phone - Mobileco";
const SALARY = "Salary - Example Corp";

const PHONE_MARK = `Planned: ${PHONE}, Mar 1`;
const SALARY_MARK = `Planned: ${SALARY}, Mar 31 · +€53.40 on €2,150.00`;

const LINES = [
  { bookedOn: "2026-03-01", amountMinor: -999, label: "PRLV MOBILECO" },
  { bookedOn: "2026-03-02", amountMinor: -4210, label: "CB GREENMARKET" },
  { bookedOn: "2026-03-31", amountMinor: 220_340, label: "VIR EXAMPLE CORP" },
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

type Arguments = { readonly [key: string]: string };

/** The text of a tool's answer, which is no error. */
async function answered(client: Client, name: string, args: Arguments) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];
  const text = first?.type === "text" ? first.text : "";

  expect(result.isError === true, text).toBe(false);

  return text;
}

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

/**
 * A user of the test's own with the issue's two planned payments and three lines, and their MCP
 * client.
 */
async function march(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
  clientId: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, CURRENT);

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId,
  });

  await answered(client, "planned", {
    action: "create",
    name: PHONE,
    account: CURRENT,
    kind: "expense",
    amount: "9.99",
    rhythm: "monthly",
    starts_on: "2026-01-01",
    label: "MOBILECO",
  });
  await answered(client, "planned", {
    action: "create",
    name: SALARY,
    account: CURRENT,
    kind: "income",
    amount: "2150.00",
    approx: "5%",
    rhythm: "monthly",
    day_rule: "last_business_day",
    starts_on: "2026-01-31",
    label: "EXAMPLE CORP",
  });

  const done = await imports.importFile(
    owner,
    accountId,
    statementFile(
      "ofx",
      {
        ...exampleStatement,
        from: "2026-03-01",
        to: "2026-03-31",
        lines: LINES.map((line, index) => ({ ...line, reference: `MARK2026${index + 1}` })),
      },
      "march-2026.ofx",
    ),
  );

  expect(done.status).toBe("done");

  return { client, accountId };
}

const heightOf = async (row: Locator) => (await row.boundingBox())?.height;

/** Reaches the row's mark by keyboard, from the row's own button, and reads what focus shows. */
async function focusedMark(page: Page, row: Locator, name: string) {
  const mark = row.getByRole("img", { name, exact: true });

  await row.getByRole("button").focus();

  // The merchant's name, when the line has one, is a link between the two.
  for (let press = 0; press < 2; press += 1) {
    await page.keyboard.press("Tab");

    if (await mark.evaluate((element) => element === document.activeElement)) {
      break;
    }
  }

  await expect(mark).toBeFocused();
  await expect(page.getByRole("tooltip")).toHaveText(name);
  // Motion: none. The mark is static.
  expect(await mark.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
}

test("e2e: the three invented lines above; the first two show the mark with their planned payment's name, the third none", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { accountId } = await march(page, app, user, "planned-mark-web", mcpClientId);

  await fixDay(page, TODAY);
  await visit(page, "/operations");

  const rows = page.getByRole("list", { name: "Operations" }).getByRole("listitem");
  const phone = rows.filter({ hasText: "PRLV MOBILECO" });
  const salary = rows.filter({ hasText: "VIR EXAMPLE CORP" });
  const groceries = rows.filter({ hasText: "CB GREENMARKET" });

  await expect(phone.getByRole("img", { name: PHONE_MARK, exact: true })).toBeVisible();
  await expect(salary.getByRole("img", { name: SALARY_MARK, exact: true })).toBeVisible();
  await expect(groceries).toBeVisible();
  await expect(groceries.getByRole("img", { name: /^Planned:/ })).toHaveCount(0);

  // The row keeps its height with the mark: the same as the row without one.
  expect(await heightOf(phone)).toBe(await heightOf(groceries));

  await focusedMark(page, phone, PHONE_MARK);

  // The account's own list of lines says it too.
  await visit(page, `/accounts/${accountId}`);

  await expect(page.getByRole("img", { name: PHONE_MARK, exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: SALARY_MARK, exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: /^Planned:/ })).toHaveCount(2);
});

test("e2e (MCP): `lines search` names the planned payment on the two lines", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client } = await march(page, app, user, "planned-mark-mcp", mcpClientId);

  const found = await answered(client, "lines", { action: "search" });

  const written = (label: string) =>
    found.split("\n").find((line) => line.startsWith("- ") && line.includes(label)) ?? "";

  expect(written("PRLV MOBILECO")).toContain(`; pays ${PHONE} (2026-03-01); line: `);
  expect(written("VIR EXAMPLE CORP")).toContain(`; pays ${SALARY} (2026-03-31); line: `);
  expect(written("CB GREENMARKET")).not.toContain("pays ");
});
