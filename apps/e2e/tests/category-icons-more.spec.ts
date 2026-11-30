import type { Page } from "@playwright/test";
import type { Client } from "@modelcontextprotocol/client";

import { connectMcp, expect, test, visit } from "../src/test";

// Issue #296: icons for a loan, cash, personal care, a move and a home purchase. Its "How to
// verify" scenario, through the official MCP client and the real OAuth flow, then the browser, on
// the worker's user; the category it makes has a name of its own, as other tests of the worker use
// the same user.

/** The new keys, and the name each tile says, in the order the grid offers them. */
const NEW_ICONS = [
  { key: "home-purchase", name: "Home purchase" },
  { key: "moving", name: "Moving" },
  { key: "personal-care", name: "Personal care" },
  { key: "loan", name: "Loan" },
  { key: "cash", name: "Cash" },
] as const;

type Arguments = { readonly [key: string]: string | number | boolean };

/** The text of a tool's answer, and whether it is an error. */
async function callTool(client: Client, name: string, args: Arguments) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

/** The line `categories list` writes for a top-level category. */
async function listedLine(client: Client, name: string): Promise<string> {
  const { text, isError } = await callTool(client, "categories", { action: "list" });

  expect(isError, text).toBe(false);

  return text.split("\n").find((line) => line.startsWith(`- ${name}:`)) ?? "";
}

const tileOf = (page: Page, name: string) =>
  page
    .locator('[data-slot="category-row"]')
    .filter({ hasText: new RegExp(`^${name}`) })
    .locator('[data-slot="category-icon"]');

test("each new key is offered in the picker and saved through categories edit", async ({
  userPage,
  baseURL,
  mcpClientId,
}) => {
  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page: userPage,
    consent: (page) => page.getByRole("button", { name: "Allow read and write" }).click(),
    scope: "read write",
    clientId: mcpClientId,
  });

  const name = `Life events ${crypto.randomUUID().slice(0, 6)}`;
  const made = await callTool(client, "categories", { action: "create", name });

  expect(made.isError, made.text).toBe(false);

  for (const { key } of NEW_ICONS) {
    const edited = await callTool(client, "categories", {
      action: "edit",
      category: name,
      icon: key,
    });

    expect(edited.isError, edited.text).toBe(false);
    expect(edited.text).toContain(`Shown with icon ${key},`);
    expect(await listedLine(client, name)).toMatch(new RegExp(`; icon ${key}, `));
  }

  // The browser shows the last one saved, and offers each new key in the sheet's grid.
  await visit(userPage, "/settings/categories");
  await expect(tileOf(userPage, name)).toHaveAttribute("data-icon", "cash");
  await userPage.getByRole("button", { name: `Actions on ${name}`, exact: true }).click();
  await userPage.getByRole("menuitem", { name: "Edit…" }).click();

  const sheet = userPage.getByRole("dialog", { name: `Edit ${name}` });
  const grid = sheet.getByRole("radiogroup", { name: "Icon" });

  for (const { key, name: said } of NEW_ICONS) {
    await expect(grid.getByRole("radio", { name: said, exact: true })).toHaveAttribute(
      "data-icon",
      key,
    );
  }

  await expect(grid.getByRole("radio", { name: "Cash", exact: true })).toBeChecked();

  // Chosen in the browser, read back through MCP.
  await grid.getByRole("radio", { name: "Personal care", exact: true }).click();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  await expect(tileOf(userPage, name)).toHaveAttribute("data-icon", "personal-care");
  expect(await listedLine(client, name)).toMatch(/; icon personal-care, /);
});
