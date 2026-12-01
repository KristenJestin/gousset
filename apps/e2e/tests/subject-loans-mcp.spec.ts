import type { Page } from "@playwright/test";
import { DatabaseAccountStore, DatabaseCategoryStore, createAccount } from "@gousset/core";
import type { AccountStore, CategoryStore } from "@gousset/core";
import type { Client } from "@modelcontextprotocol/client";
import { Effect, Layer } from "effect";
import type { Schema } from "effect";

import type { TestUser } from "../src/auth";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #295 through the MCP door: a subject bought with several loans, `subjects` `create` with
// `loans` and `show`, called by the official MCP client over the real OAuth flow, against the built
// app and a real Postgres. Each test has a user of its own, with the two loans of the flat kept by
// their balance. Every name and amount is invented.

const HOME_LOAN = "Home loan";
const ZERO_RATE_LOAN = "Zero-rate loan";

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

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = { readonly [key: string]: Schema.Json };

async function callTool(client: Client, name: string, args: Arguments) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

/** How many times `name` is written in `text`. */
const timesIn = (text: string, name: string) => text.split(name).length - 1;

/**
 * A user of the test's own with the flat's two loans (-98,000.00 and -12,000.00 EUR) and an
 * everyday account, and their MCP client connected.
 */
async function withLoans(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  mcpClientId: string,
  local: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  const add = (name: string, choice: "loan" | "current", openingBalanceMinor: number) =>
    run(
      createAccount(owner, {
        name,
        choice,
        currency: "EUR",
        mode: choice === "loan" ? "balance" : "lines",
        openingBalanceMinor,
        openedOn: "2026-01-10",
      }),
    );

  await add(HOME_LOAN, "loan", -9_800_000);
  await add(ZERO_RATE_LOAN, "loan", -1_200_000);
  await add("Everyday account", "current", 0);
  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  return (name: string, args: Arguments) => callTool(client, name, args);
}

test("through MCP, the invented flat with both loans shows owed 110,000.00 EUR and owned 40,000.00 EUR; Home loan appears once", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const call = await withLoans(page, app, user, mcpClientId, "subject-loans-mcp");

  const created = await call("subjects", {
    action: "create",
    name: "Flat",
    value: "150000",
    loans: [HOME_LOAN, ZERO_RATE_LOAN],
    accounts: ["Everyday account"],
  });

  expect(created.isError, created.text).toBe(false);

  const shown = await call("subjects", { action: "show", subject: "Flat" });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain("Value: 150,000.00 EUR.");
  expect(shown.text).toContain("110,000.00 EUR");
  expect(shown.text).toContain("40,000.00 EUR");
  expect(shown.text).toContain(`${HOME_LOAN}, balance -98,000.00 EUR`);
  expect(shown.text).toContain(`${ZERO_RATE_LOAN}, balance -12,000.00 EUR`);
  expect(shown.text).toContain("Everyday account, balance 0.00 EUR");
  expect(timesIn(shown.text, HOME_LOAN)).toBe(1);
  expect(timesIn(shown.text, ZERO_RATE_LOAN)).toBe(1);
});

test("through MCP, the ticket's call with the loan among the linked accounts lists Home loan once", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const call = await withLoans(page, app, user, mcpClientId, "subject-loans-mcp-shorthand");

  // The call of #295's example: `loan`, kept a release as a one-item `loans`, and the loan ticked
  // among the linked accounts too.
  const created = await call("subjects", {
    action: "create",
    name: "Flat",
    value: "150000",
    loan: HOME_LOAN,
    accounts: [HOME_LOAN, ZERO_RATE_LOAN],
  });

  expect(created.isError, created.text).toBe(false);

  const shown = await call("subjects", { action: "show", subject: "Flat" });

  expect(shown.isError, shown.text).toBe(false);
  expect(timesIn(shown.text, HOME_LOAN)).toBe(1);
  expect(timesIn(shown.text, ZERO_RATE_LOAN)).toBe(1);
  // Owed on its one loan; the zero-rate one is only linked.
  expect(shown.text).toContain("98,000.00 EUR");
  expect(shown.text).toContain("52,000.00 EUR");
});

test("through MCP, loan and loans together are refused with a valid call", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const call = await withLoans(page, app, user, mcpClientId, "subject-loans-mcp-both");

  const refused = await call("subjects", {
    action: "create",
    name: "Flat",
    value: "150000",
    loan: HOME_LOAN,
    loans: [HOME_LOAN, ZERO_RATE_LOAN],
  });

  expect(refused.isError).toBe(true);
  expect(refused.text.length).toBeLessThan(2000);
  expect(refused.text).toContain('"loans"');
});
