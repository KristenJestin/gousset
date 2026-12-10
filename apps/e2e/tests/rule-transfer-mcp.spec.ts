import type { Page } from "@playwright/test";
import { account } from "@gousset/db/schema/ledger";
import { exampleStatement, writeStatement } from "@gousset/fixture";
import type { Schema } from "effect";

import type { WorkerEnvironment } from "../src/app-server";
import type { TestUser } from "../src/auth";
import { addUser, connectMcp, expect, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #214 through the MCP door: the `rules` tool makes a rule whose lines are transfers with an
// account kept by its balance (a PEA), and the next import's line is that transfer, set aside and
// never spending, as `lines` and `month` read it; the rule's account deleted turns the rule off.
// Called by the official MCP client over the real OAuth flow, against the built app, its job queue
// and a real Postgres. Each test has a user of its own. Every name, label and amount is invented.

const LABEL = "INSTANT TRANSFER TO NORTHBROKER";

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = { readonly [key: string]: Schema.Json };

/**
 * A user of the test's own, with a current account the example statement's IBAN names, a PEA at
 * NorthBroker and an empty "Old PEA", both kept by their balance; their MCP client allowed to read
 * and write, and the calls a test makes through it.
 */
async function peaHolder(
  setup: {
    readonly app: WorkerEnvironment;
    readonly user: TestUser;
    readonly page: Page;
    readonly mcpClientId: string;
    readonly repeat: number;
  },
  first: string,
) {
  const slug = first.toLowerCase();

  const person = await addUser(setup.app.baseURL, setup.user, {
    name: `${first} Example`,
    email: `${slug}.rule-transfer.worker${setup.app.slot}.${setup.repeat}@example.com`,
    password: `e2e-${slug}-password-${setup.app.slot}`,
  });

  const data = openUserData(setup.app.database);

  try {
    const owner = await data.ownerOf(person.email);
    const northBroker = await data.institutionId(owner, "NorthBroker");
    const oldbroker = await data.institutionId(owner, "Oldbroker");

    await data.asUser(owner, (transaction) =>
      transaction.insert(account).values([
        {
          userId: owner,
          name: "Everyday account",
          kind: "current",
          currency: "EUR",
          iban: exampleStatement.account.iban,
        },
        {
          userId: owner,
          name: "PEA",
          institutionId: northBroker,
          kind: "investment",
          mode: "balance",
          currency: "EUR",
        },
        {
          userId: owner,
          name: "Old PEA",
          institutionId: oldbroker,
          kind: "investment",
          mode: "balance",
          currency: "EUR",
        },
      ]),
    );
  } finally {
    await data.close();
  }

  await setup.page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: setup.app.baseURL,
    page: setup.page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: setup.mcpClientId,
  });

  /** The text of a tool's answer, and whether it is an error. */
  const call = async (name: string, args: Arguments) => {
    const result = await session.client.callTool({ name, arguments: args });
    const [answer] = result.content ?? [];

    return { text: answer?.type === "text" ? answer.text : "", isError: result.isError === true };
  };

  return { call };
}

/** The ids a rules tool's answer gives, in order. */
const idsOf = (text: string) => [...text.matchAll(/ Id: (\S+)$/gm)].map(([, id]) => id ?? "");

test("a rule on the invented label, through MCP; the next import's line is a transfer to the PEA, set aside, not spending", async ({
  app,
  user,
  page,
  mcpClientId,
}, testInfo) => {
  // An upload waiting for the app's import job, then the calls.
  test.setTimeout(120_000);

  const { call } = await peaHolder(
    { app, user, page, mcpClientId, repeat: testInfo.repeatEachIndex },
    "Noor",
  );

  const created = await call("rules", {
    action: "create",
    conditions: [{ field: "label", operator: "contains", value: LABEL }],
    transfer: "PEA",
  });

  expect(created.isError, created.text).toBe(false);
  expect(created.text).toMatch(
    /\n1\. If label contains "INSTANT TRANSFER TO NORTHBROKER", then transfer with PEA \(NorthBroker\)\. On\. Classified 0 lines\. Id: \S+\n/,
  );

  // The next import: one line, which the rule pairs with the PEA.
  const file = writeStatement("camt053", {
    ...exampleStatement,
    lines: [{ bookedOn: "2026-11-05", amountMinor: -10_000, label: LABEL, reference: "NB1105" }],
  });

  const uploaded = await call("imports", {
    action: "upload",
    file_name: file.fileName,
    content: file.contents,
  });

  expect(uploaded.isError, uploaded.text).toBe(false);
  expect(uploaded.text).toContain("1 lines read: 1 added");

  const found = await call("lines", { action: "search", text: "northbroker", limit: 100 });

  expect(found.isError, found.text).toBe(false);

  const row = found.text.split("\n").find((each) => each.includes("Everyday account")) ?? "";
  const handle = /; line: (\S+)$/.exec(row)?.[1] ?? "";

  expect(handle, found.text).not.toBe("");

  const shown = await call("lines", { action: "show", line: handle });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain(
    "Transfer to PEA (NorthBroker), paired by a rule: never counted as spending. Set aside: money moved to savings or investments.",
  );
  expect(shown.text).toContain("Category: transfer to PEA (NorthBroker)");

  const month = await call("month", { action: "summary", month: "2026-11" });

  expect(month.isError, month.text).toBe(false);
  expect(month.text).toContain("Set aside 100.00 EUR (net, onto savings and investment accounts).");
  expect(month.text).toContain("Spent 0.00 EUR");

  // The rule counts the line it made a transfer.
  const listed = await call("rules", { action: "list" });

  expect(listed.text).toContain("then transfer with PEA (NorthBroker). On. Classified 1 line.");
});

test("a rule's transfer account is one kept by its balance, and its deletion turns the rule off, still a transfer's", async ({
  app,
  user,
  page,
  mcpClientId,
}, testInfo) => {
  const { call } = await peaHolder(
    { app, user, page, mcpClientId, repeat: testInfo.repeatEachIndex },
    "Ilse",
  );

  // A transfer is in place of a category: never both.
  const both = await call("rules", {
    action: "create",
    conditions: [{ field: "label", operator: "contains", value: "OLDBROKER" }],
    transfer: "Old PEA",
    category: "Groceries",
  });

  expect(both.isError, both.text).toBe(true);

  // Its own lines have their statements: no account kept by its lines.
  const byLines = await call("rules", {
    action: "create",
    conditions: [{ field: "label", operator: "contains", value: "OLDBROKER" }],
    transfer: "Everyday account",
  });

  expect(byLines.isError, byLines.text).toBe(true);
  expect(byLines.text).toContain("kept by its lines");

  const created = await call("rules", {
    action: "create",
    conditions: [{ field: "label", operator: "contains", value: "OLDBROKER" }],
    transfer: "Old PEA",
  });

  expect(created.isError, created.text).toBe(false);

  const [rule = ""] = idsOf(created.text);

  const deleted = await call("accounts", { action: "delete", name: "Old PEA" });

  expect(deleted.isError, deleted.text).toBe(false);
  expect(deleted.text).toContain("turned off");
  expect(deleted.text).toContain(rule);

  const shown = await call("rules", { action: "show", rule });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain("then transfer with no account, as its account was deleted");
  expect(shown.text).toContain(". Off.");

  // Turned on again without an account: refused, with a valid call that gives one.
  const again = await call("rules", { action: "edit", rule, enabled: true });

  expect(again.isError, again.text).toBe(true);
  expect(again.text).toContain("its account was deleted");
  expect(again.text).toContain(`rules {"action":"edit","rule":"${rule}","transfer":"PEA"}`);

  const given = await call("rules", { action: "edit", rule, transfer: "PEA", enabled: true });

  expect(given.isError, given.text).toBe(false);
  expect(given.text).toContain("then transfer with PEA (NorthBroker). On.");
});
