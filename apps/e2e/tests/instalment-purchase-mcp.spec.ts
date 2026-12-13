import type { Page } from "@playwright/test";
import {
  account,
  category,
  entry,
  entryPart,
  lineAttachment,
  merchant,
  statementLine,
} from "@gousset/db/schema/ledger";
import { and, eq, isNull } from "drizzle-orm";
import type { Schema } from "effect";

import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #576, "How to verify", through the MCP door: the series marked as paid in instalments with
// no count, then `lines` `show` on its April line names the purchase, its note, its total and its
// receipt; `month` `subscriptions` lists it as a purchase, apart. The official MCP client over the
// real OAuth flow, against the built app and a real Postgres. Every name, label and amount is
// invented.
//
// The MCP door reads today from the server's clock: the debits are written in the months before
// the current one ("March", "April" and "May" of the issue are four, three and two months ago), so
// that the test reads the same whenever it runs.

type Arguments = { readonly [key: string]: Schema.Json };

/** The month `offset` months from the current one, `YYYY-MM`, as the server's clock reads it. */
function monthFromNow(offset: number): string {
  const now = new Date();

  return new Date(Date.UTC(now.getFullYear(), now.getMonth() + offset, 1))
    .toISOString()
    .slice(0, 7);
}

const MARCH = monthFromNow(-4);
const APRIL = monthFromNow(-3);
const MAY = monthFromNow(-2);

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** The three debits of 41.30 to NordTech on the 15th, each its own expense; their lines by month. */
function seed(owner: string) {
  return data.asUser(owner, async (transaction) => {
    const [everyday] = await transaction
      .insert(account)
      .values({ userId: owner, name: "Everyday account", kind: "current", currency: "EUR" })
      .returning({ id: account.id });

    const [shop] = await transaction
      .insert(merchant)
      .values({ userId: owner, name: "NordTech" })
      .returning({ id: merchant.id });

    const [leisure] = await transaction
      .select({ id: category.id })
      .from(category)
      .where(
        and(eq(category.kind, "expense"), eq(category.name, "Leisure"), isNull(category.parentId)),
      );

    if (everyday === undefined || shop === undefined || leisure === undefined) {
      throw new Error("The account, the merchant or the category is missing.");
    }

    const lines = new Map<string, string>();

    for (const month of [MARCH, APRIL, MAY]) {
      const day = `${month}-15`;

      const [line] = await transaction
        .insert(statementLine)
        .values({
          userId: owner,
          accountId: everyday.id,
          source: "manual",
          bookedOn: day,
          amountMinor: -4130,
          label: `CARTE 14/${month.slice(5)} NORDTECH.COM`,
        })
        .returning({ id: statementLine.id });

      const [expense] = await transaction
        .insert(entry)
        .values({
          userId: owner,
          kind: "expense",
          happenedOn: day,
          categoryId: leisure.id,
          merchantId: shop.id,
          classifiedBy: "user",
        })
        .returning({ id: entry.id });

      if (line === undefined || expense === undefined) {
        throw new Error("The line or its expense was not made.");
      }

      await transaction.insert(entryPart).values({
        userId: owner,
        entryId: expense.id,
        lineId: line.id,
        role: "payment",
        amountMinor: 4130,
      });

      lines.set(month, line.id);
    }

    return lines;
  });
}

test("through MCP, the same mark with no count; lines show on the April line names the purchase, its note, its total and its receipt", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(120_000);

  const person = await addUser(app.baseURL, user, personOfItsOwn("purchase-mcp"));
  const owner = await data.ownerOf(person.email);
  const lines = await seed(owner);
  const april = lines.get(APRIL) ?? "";
  const may = lines.get(MAY) ?? "";

  // An invoice kept on the May line before the mark: no MCP tool attaches one, the browser does.
  await data.asUser(owner, (transaction) =>
    transaction.insert(lineAttachment).values({
      userId: owner,
      lineId: may,
      fileName: "nordtech-invoice.pdf",
      mediaType: "application/pdf",
      size: 2000,
      storedName: crypto.randomUUID(),
    }),
  );

  await page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const call = async (name: string, args: Arguments) => {
    const result = await session.client.callTool({ name, arguments: args });
    const [answer] = result.content ?? [];

    return { text: answer?.type === "text" ? answer.text : "", isError: result.isError === true };
  };

  const marked = await call("merchants", {
    action: "edit",
    merchant: "NordTech",
    paid_on: `${APRIL}-15`,
    instalments: "unknown",
  });

  expect(marked.isError, marked.text).toBe(false);
  expect(marked.text).toContain(
    `NordTech's series first paid on ${MARCH}-15 is a purchase paid in monthly instalments, count unknown`,
  );

  const noted = await call("lines", { action: "note", line: april, note: "27-inch monitor" });

  expect(noted.isError, noted.text).toBe(false);

  const shown = await call("lines", { action: "show", line: april });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain(
    "Instalment 2 of a purchase paid in instalments to NordTech, count unknown: 3 paid, 123.90 EUR so far",
  );
  expect(shown.text).toContain("Note: 27-inch monitor");
  expect(shown.text).toContain("- nordtech-invoice.pdf, PDF");

  const subscriptions = await call("month", { action: "subscriptions", month: MAY });

  expect(subscriptions.isError, subscriptions.text).toBe(false);
  expect(subscriptions.text).toContain(
    `- NordTech: 41.30 EUR a month, 3 paid, how many in all unknown, 123.90 EUR so far`,
  );
  expect(subscriptions.text).not.toContain("did not come");
});
