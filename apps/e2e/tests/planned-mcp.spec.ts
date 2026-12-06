import { account } from "@gousset/db/schema/ledger";
import type { Page } from "@playwright/test";

import type { WorkerEnvironment } from "../src/app-server";
import type { TestUser } from "../src/auth";
import { importsOn } from "../src/imports";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #278 through the MCP door: planned payments declared, read, paused, ended and skipped with
// the `planned` tool, and the holidays' country read and changed, by the official MCP client over
// the real OAuth flow, against the built app and a real Postgres. Each test has a user of its own
// and an empty current account. The occurrences are read over a span given in full (`from`, `to`),
// so that the server's own day changes nothing in what is asserted; the next occurrence of a list
// depends on that day, which a test cannot fix here (a client sends no cookie), so its test counts
// from the run's own. The four invented payments of #277; every name and amount is invented.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

const ACCOUNT = "Everyday account";

/** An account in a currency of no decimals, to move a payment to. */
const YEN = "Yen account";

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = { readonly [key: string]: string | number };

type Answer = { readonly text: string; readonly isError: boolean };

/** A user of the test's own, an empty current account, and their MCP client, allowed to write. */
async function planner(
  setup: {
    readonly app: WorkerEnvironment;
    readonly user: TestUser;
    readonly page: Page;
    readonly mcpClientId: string;
  },
  local: string,
) {
  const person = await addUser(setup.app.baseURL, setup.user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  await imports.createAccount(owner, ACCOUNT);

  await data.asUser(owner, (transaction) =>
    transaction
      .insert(account)
      .values({ userId: owner, name: YEN, kind: "current", currency: "JPY" }),
  );

  await setup.page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: setup.app.baseURL,
    page: setup.page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: setup.mcpClientId,
  });

  return async (args: Arguments): Promise<Answer> => {
    const result = await session.client.callTool({ name: "planned", arguments: args });
    const [answer] = result.content ?? [];

    return { text: answer?.type === "text" ? answer.text : "", isError: result.isError === true };
  };
}

/** #277's invented four, as `planned` `create` takes them. */
const FOUR: ReadonlyArray<Arguments> = [
  {
    name: "Salary - Example Corp",
    kind: "income",
    amount: "2150",
    approx: "5%",
    rhythm: "monthly",
    day_rule: "last_business_day",
    starts_on: "2026-01-31",
  },
  {
    name: "Phone - Mobileco",
    kind: "expense",
    amount: "9.99",
    rhythm: "monthly",
    starts_on: "2026-01-01",
  },
  {
    name: "Home loan",
    kind: "expense",
    amount: "612.40",
    rhythm: "monthly",
    starts_on: "2025-07-10",
    ends_on: "2045-06-10",
  },
  {
    name: "Car insurance",
    kind: "expense",
    amount: "640.00",
    approx: "5%",
    rhythm: "yearly",
    starts_on: "2024-03-15",
    shift: "after",
  },
];

/** The day `count` days before today, `YYYY-MM-DD`, today as the server's clock reads it. */
function daysAgo(count: number): string {
  const now = new Date();

  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() - count))
    .toISOString()
    .slice(0, 10);
}

/** The due days a `show` lists, in order. */
const dueDays = (text: string) =>
  [...text.matchAll(/^- (\d{4}-\d{2}-\d{2})/gmu)].map((each) => each[1]);

test("planned list says the next is an occurrence still to come, though its due day has passed", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  // Due three days ago, its window open for four more, and no line has paid it. The first
  // occurrence is `starts_on` itself, with no shift, so a month's start or end changes nothing; a
  // midnight passing during the test, or a server a day apart, still leaves it past due and open.
  const due = daysAgo(3);
  const planned = await planner({ app, user, page, mcpClientId }, "planned-next-to-come");

  const created = await planned({
    action: "create",
    account: ACCOUNT,
    name: "Phone - Mobileco",
    kind: "expense",
    amount: "9.99",
    rhythm: "monthly",
    starts_on: due,
  });

  expect(created.isError, created.text).toBe(false);

  const list = await planned({ action: "list" });

  expect(list.text).toContain(`Next: ${due}.`);
});

test("the four invented payments are declared through MCP, and their occurrences of 2026 read", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const planned = await planner({ app, user, page, mcpClientId }, "planned-four");

  for (const payment of FOUR) {
    const created = await planned({ action: "create", account: ACCOUNT, ...payment });

    expect(created.isError, created.text).toBe(false);
  }

  const list = await planned({ action: "list" });

  expect(list.text).toContain("4 planned payment(s)");
  expect(list.text).toContain("public holidays of FR");
  expect(list.text).toContain(
    "- Salary - Example Corp: income into Everyday account, 2,150.00 EUR about, ±5%; every month on the last business day, from 2026-01-31.",
  );

  // The last business day of each month: Saturday 31 January and 28 February move to the Friday.
  const salary = await planned({
    action: "show",
    name: "Salary - Example Corp",
    from: "2026-01-01",
    to: "2026-12-31",
  });

  expect(dueDays(salary.text)).toEqual([
    "2026-01-30",
    "2026-02-27",
    "2026-03-31",
    "2026-04-30",
    "2026-05-29",
    "2026-06-30",
    "2026-07-31",
    "2026-08-31",
    "2026-09-30",
    "2026-10-30",
    "2026-11-30",
    "2026-12-31",
  ]);
  expect(salary.text).toContain("- 2026-01-30 (its own day 2026-01-31):");

  // Sunday 15 March moves to Monday 16 March, after it.
  const insurance = await planned({
    action: "show",
    name: "car insurance",
    from: "2026-01-01",
    to: "2026-12-31",
  });

  expect(dueDays(insurance.text)).toEqual(["2026-03-16"]);

  const loan = await planned({
    action: "show",
    name: "Home loan",
    from: "2045-01-01",
    to: "2046-12-31",
  });

  expect(dueDays(loan.text).at(-1)).toBe("2045-06-10");
});

test("an occurrence skipped, a pause, an end, and the holidays' country, through MCP", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const planned = await planner({ app, user, page, mcpClientId }, "planned-states");
  const phone = { name: "Phone - Mobileco", from: "2026-01-01", to: "2026-06-30" };

  expect((await planned({ action: "create", account: ACCOUNT, ...FOUR[1] })).isError).toBe(false);

  const skipped = await planned({ action: "skip", name: phone.name, on: "2026-02-01" });

  expect(skipped.isError, skipped.text).toBe(false);
  expect((await planned({ action: "show", ...phone })).text).toContain("- 2026-02-01: skipped");

  await planned({ action: "unskip", name: phone.name, on: "2026-02-01" });
  expect((await planned({ action: "show", ...phone })).text).not.toContain("skipped");

  const paused = await planned({ action: "pause", name: phone.name, on: "2026-05-01" });

  expect(paused.text).toContain("is paused from 2026-05-01");
  expect((await planned({ action: "show", ...phone })).text).toContain("- 2026-06-01: paused");
  expect((await planned({ action: "pause", name: phone.name })).text).toContain("paused already");

  const ended = await planned({ action: "end", name: phone.name, on: "2026-03-20" });

  expect(ended.text).toContain("is ended on 2026-03-20");
  expect(dueDays((await planned({ action: "show", ...phone })).text)).toEqual([
    "2026-01-01",
    "2026-02-01",
    "2026-03-01",
  ]);

  const again = await planned({ action: "end", name: phone.name });

  expect(again.isError).toBe(true);
  expect(again.text).toContain("is ended");

  expect((await planned({ action: "country" })).text).toContain("public holidays of FR");
  expect((await planned({ action: "set_country", country: "DE" })).text).toBe(
    "Planned payments now move off the public holidays of DE.",
  );
  expect((await planned({ action: "list" })).text).toContain("public holidays of DE");
});

test("ending a paused payment skips what the pause covered: it never comes back late", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const planned = await planner({ app, user, page, mcpClientId }, "planned-end-paused");
  const phone = { name: "Phone - Mobileco", from: "2026-01-01", to: "2026-12-31" };

  expect((await planned({ action: "create", account: ACCOUNT, ...FOUR[1] })).isError).toBe(false);
  expect((await planned({ action: "pause", name: phone.name, on: "2026-03-01" })).isError).toBe(
    false,
  );

  const ended = await planned({ action: "end", name: phone.name, on: "2026-06-01" });

  expect(ended.isError, ended.text).toBe(false);
  expect(ended.text).toContain(
    "the occurrences of its pause are skipped: 2026-03-01, 2026-04-01, 2026-05-01, 2026-06-01",
  );

  const shown = (await planned({ action: "show", ...phone })).text;

  for (const day of ["2026-03-01", "2026-04-01", "2026-05-01", "2026-06-01"]) {
    expect(shown).toContain(`- ${day}: skipped`);
  }

  // What came before the pause stays expected, late with no line (#279): only what the pause
  // covered is skipped.
  expect(shown).toContain("- 2026-02-01: late (its window passed with no line)");
});

test("moving a payment to an account of another currency takes a new amount", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const planned = await planner({ app, user, page, mcpClientId }, "planned-currency");
  const name = "Phone - Mobileco";

  expect((await planned({ action: "create", account: ACCOUNT, ...FOUR[1] })).isError).toBe(false);

  const refused = await planned({ action: "edit", name, account: YEN });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("another currency");
  expect(refused.text).toContain('"account":"Yen account"');
  expect((await planned({ action: "show", name })).text).toContain("9.99 EUR");

  const moved = await planned({ action: "edit", name, account: YEN, amount: "1500" });

  expect(moved.isError, moved.text).toBe(false);
  expect(moved.text).toContain("1,500 JPY");
});

test("changing the days drops the skips that are no occurrence of the new ones", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const planned = await planner({ app, user, page, mcpClientId }, "planned-skips");
  const phone = { name: "Phone - Mobileco", from: "2026-01-01", to: "2026-06-30" };

  expect((await planned({ action: "create", account: ACCOUNT, ...FOUR[1] })).isError).toBe(false);
  expect((await planned({ action: "skip", name: phone.name, on: "2026-03-01" })).isError).toBe(
    false,
  );

  // The same days with an earlier start: the skip stays.
  await planned({ action: "edit", name: phone.name, starts_on: "2025-12-01" });
  expect((await planned({ action: "show", ...phone })).text).toContain("- 2026-03-01: skipped");

  // The 15th: 1 March is no occurrence any more, and does not come back with the 1st.
  await planned({ action: "edit", name: phone.name, starts_on: "2025-12-15" });
  expect((await planned({ action: "show", ...phone })).text).not.toContain("skipped");

  await planned({ action: "edit", name: phone.name, starts_on: "2025-12-01" });
  expect((await planned({ action: "show", ...phone })).text).not.toContain("skipped");
});

test("a first day after the day it was paused or ended, or its last, is refused", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const planned = await planner({ app, user, page, mcpClientId }, "planned-order");
  const name = "Phone - Mobileco";

  expect((await planned({ action: "create", account: ACCOUNT, ...FOUR[1] })).isError).toBe(false);
  expect((await planned({ action: "pause", name, on: "2026-03-01" })).isError).toBe(false);

  const late = await planned({ action: "edit", name, starts_on: "2026-04-01" });

  expect(late.isError).toBe(true);
  expect(late.text).toContain("after the day this planned payment was paused or ended");

  const ending = await planned({ action: "edit", name, ends_on: "2025-12-31" });

  expect(ending.isError).toBe(true);
  expect(ending.text).toContain("ends_on is from starts_on on");
});

test("show of an ended payment with no occurrence in its span writes no skip call, a running one keeps it", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const planned = await planner({ app, user, page, mcpClientId }, "planned-show-skip-hint");
  const phone = { name: "Phone - Mobileco", from: "2026-01-01", to: "2026-06-30" };
  const ended = { name: phone.name, from: "2026-04-01", to: "2026-06-30" };

  expect((await planned({ action: "create", account: ACCOUNT, ...FOUR[1] })).isError).toBe(false);

  // Running: the hint's call names a listed occurrence's day, and skip takes it.
  const running = (await planned({ action: "show", ...phone })).text;
  const hint = running.match(/Skip one with planned (\{[^}]*\})/u)?.[1];

  expect(dueDays(running)).toContain("2026-01-01");
  expect(hint, running).toBe('{"action":"skip","name":"Phone - Mobileco","on":"2026-01-01"}');
  expect((await planned({ action: "skip", name: phone.name, on: "2026-01-01" })).isError).toBe(
    false,
  );

  expect((await planned({ action: "end", name: phone.name, on: "2026-03-20" })).isError).toBe(
    false,
  );

  // Ended: nothing in the span after the end, so no skip call, a show of another span instead.
  const after = (await planned({ action: "show", ...ended })).text;

  expect(dueDays(after)).toEqual([]);
  expect(after).toContain("- none");
  expect(after).not.toContain('"action":"skip"');
  expect(after).toContain('planned {"action":"show"');
});
