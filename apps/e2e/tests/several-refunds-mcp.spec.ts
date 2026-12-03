import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";

import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issues #207 and #213 through the MCP door, with a real client and the real OAuth flow, against
// the built app and a real Postgres: one purchase refunded in several lines. `lines` `show` of any
// line coming back proposes the purchase with the other lines proposed with it, and writes the one
// `link` call that links them all; that call links them at once, or nothing when together they
// would pass the purchase's net cost. `review` `list` lists such a group once, and `review`
// `accept` links it whole. Before an answer, `month` `summary` counts none of them as received.
// Each test's user is its own, their statement imported as the import job runs it. Every name and
// amount is invented.
//
// The MCP door reads today from the server's clock: the lines are booked last month, so that they
// read the same whenever the test runs.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** The month `offset` months from the current one, `YYYY-MM`, as the server's clock reads it. */
function monthFromNow(offset: number): string {
  const now = new Date();

  return new Date(Date.UTC(now.getFullYear(), now.getMonth() + offset, 1))
    .toISOString()
    .slice(0, 7);
}

const LAST_MONTH = monthFromNow(-1);

type Line = Omit<StatementLine, "reference">;

/**
 * A shop's lines, what `lines` `search` finds them by, and how the purchase's row starts after its
 * date: its amount, which no refund's row shares (a row then reads by the merchant's name, #413).
 */
type Shop = {
  readonly lines: ReadonlyArray<Line>;
  readonly search: string;
  readonly purchase: string;
};

/** #207: a 90.00 purchase on the 3rd, then 30.00 and 30.00 back on the 4th. */
const PIXELPLAY = "CARD PIXELPLAY STORE";
const PIXELPLAY_BACK_DAY = `${LAST_MONTH}-04`;

const PIXELPLAY_SHOP = {
  search: "pixelplay",
  purchase: "-90.00 EUR, ",
  lines: [
    { bookedOn: `${LAST_MONTH}-03`, amountMinor: -9000, label: PIXELPLAY },
    { bookedOn: PIXELPLAY_BACK_DAY, amountMinor: 3000, label: PIXELPLAY },
    { bookedOn: PIXELPLAY_BACK_DAY, amountMinor: 3000, label: PIXELPLAY },
  ],
};

/** #213: three games at 19.99 bought on the 2nd, two of them refunded on the 3rd. */
const GAMESHOP = "CARD GAMESHOP";
const GAMESHOP_BACK_DAY = `${LAST_MONTH}-03`;

const GAMESHOP_SHOP = {
  search: "gameshop",
  purchase: "-59.97 EUR, ",
  lines: [
    { bookedOn: `${LAST_MONTH}-02`, amountMinor: -5997, label: GAMESHOP },
    { bookedOn: GAMESHOP_BACK_DAY, amountMinor: 1999, label: GAMESHOP },
    { bookedOn: GAMESHOP_BACK_DAY, amountMinor: 1999, label: GAMESHOP },
  ],
};

/** Three refunds of 40.00 against a 90.00 purchase: any two fit, all three would pass it. */
const AUDIO = "CARD BRIGHTWAVE AUDIO";

const AUDIO_SHOP = {
  search: "brightwave",
  purchase: "-90.00 EUR, ",
  lines: [
    { bookedOn: `${LAST_MONTH}-03`, amountMinor: -9000, label: AUDIO },
    { bookedOn: `${LAST_MONTH}-04`, amountMinor: 4000, label: AUDIO },
    { bookedOn: `${LAST_MONTH}-05`, amountMinor: 4000, label: AUDIO },
    { bookedOn: `${LAST_MONTH}-06`, amountMinor: 4000, label: AUDIO },
  ],
};

/** How a line that may be a refund, not answered yet, is flagged wherever it is listed. */
const FLAG = "maybe a refund, not counted as income until the user answers";

/** What `lines` `show` writes before the call that links every line proposed together. */
const LINK_THEM_ALL = "  Link them all at once (leave one out of lines to keep it apart): ";

/** What `lines` `show` says under the purchase when one other line is proposed with this one. */
const oneOtherCosting = (cost: string) =>
  `  With this line, 1 other line(s) coming back may refund it too, proposed together; all linked, it would cost ${cost} EUR:`;

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = { readonly [key: string]: string | number | ReadonlyArray<string> };

/** The text of the tool's answer, and whether it is an error. */
async function callTool(client: Client, name: string, args: Arguments) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

/** The handles a result gives at the end of its rows, in order. */
const handlesOf = (text: string) =>
  [...text.matchAll(/; line: (\S+)$/gm)].map(([, id]) => id ?? "");

/** The row of a result that ends with `lineId`'s handle. */
const rowOf = (text: string, lineId: string) =>
  text.split("\n").find((each) => each.endsWith(`; line: ${lineId}`)) ?? "";

/** The call a result writes after `before`, as it is written. */
const writtenCall = (text: string, before: string) =>
  text
    .split("\n")
    .find((each) => each.startsWith(before))
    ?.slice(before.length) ?? "";

/** A row of `review` `list`: its text, the line's handle and the proposal's. */
type ReviewRow = { readonly row: string; readonly line: string; readonly proposal: string };

function reviewRowsOf(text: string): ReadonlyArray<ReviewRow> {
  return text.split("\n").flatMap((row) => {
    const match = /; line: (\S+); proposal: (\S+)$/.exec(row);

    return match === null ? [] : [{ row, line: match[1] ?? "", proposal: match[2] ?? "" }];
  });
}

/**
 * A new user of the test's own, the shop's lines imported; their client, the purchase's handle and
 * those of the lines coming back, as the search lists them (newest first).
 */
async function shopper(
  page: Page,
  app: { readonly baseURL: string },
  user: Parameters<typeof addUser>[1],
  mcpClientId: string,
  local: string,
  shop: Shop,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, "Everyday account");

  const statement: Statement = {
    ...exampleStatement,
    from: `${LAST_MONTH}-01`,
    to: `${LAST_MONTH}-28`,
    lines: shop.lines.map((line, index) => ({ ...line, reference: `${local}-${index + 1}` })),
  };

  const done = await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", statement, `${local}.ofx`),
  );

  expect(done.status).toBe("done");

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const found = await callTool(client, "lines", { action: "search", text: shop.search });
  const handles = handlesOf(found.text);
  const purchase = handles.find((each) => rowOf(found.text, each).includes(shop.purchase));

  expect(handles, found.text).toHaveLength(shop.lines.length);

  if (purchase === undefined) {
    throw new Error(`No purchase in the search:\n${found.text}`);
  }

  const backs = handles.filter((each) => each !== purchase);

  return { client, purchase, backs, found };
}

/**
 * `lines` `show` of `opened`: the purchase proposed, `other` proposed with it under it, the
 * purchase's cost once both are linked, and the one call that links both.
 */
async function expectProposedWith(
  client: Client,
  opened: string,
  other: string,
  purchase: string,
  proposed: { readonly amount: string; readonly day: string; readonly cost: string },
) {
  const shown = await callTool(client, "lines", { action: "show", line: opened });
  const rows = shown.text.split("\n");
  const purchaseAt = rows.findIndex((row) => row.includes(`line: ${purchase}`));
  const togetherAt = rows.indexOf(oneOtherCosting(proposed.cost));
  const otherRow = rowOf(shown.text, other);

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain("Maybe a refund");
  expect(purchaseAt, shown.text).toBeGreaterThanOrEqual(0);
  expect(togetherAt, shown.text).toBeGreaterThan(purchaseAt);
  expect(otherRow, shown.text).toContain(`  - ${proposed.amount} EUR on ${proposed.day}, `);
  expect(writtenCall(shown.text, LINK_THEM_ALL)).toBe(
    `lines {"action":"link","lines":["${opened}","${other}"],"into":"${purchase}"}`,
  );
}

/** `lines` `show` says the line is one of the purchase's refunds, proposed no more. */
async function expectLinked(client: Client, line: string) {
  const shown = await callTool(client, "lines", { action: "show", line });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain("This line is one of its refunds.");
  expect(shown.text).not.toContain("Maybe a refund");
}

/** What `month` `summary` says of last month. */
async function summary(client: Client) {
  const said = await callTool(client, "month", { action: "summary", month: LAST_MONTH });

  expect(said.isError, said.text).toBe(false);

  return said.text;
}

test("opening either refund proposes both against the purchase; one confirmation links both; the purchase then costs 30.00", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client, purchase, backs } = await shopper(
    page,
    app,
    user,
    mcpClientId,
    "gaspard",
    PIXELPLAY_SHOP,
  );

  const [first = "", second = ""] = backs;
  const proposed = { amount: "30.00", day: PIXELPLAY_BACK_DAY, cost: "30.00" };

  // Either line coming back proposes the purchase with the other.
  await expectProposedWith(client, first, second, purchase, proposed);
  await expectProposedWith(client, second, first, purchase, proposed);

  // One call links both: the purchase is counted once, at 30.00.
  const linked = await callTool(client, "lines", {
    action: "link",
    lines: [first, second],
    into: purchase,
  });

  expect(linked.isError, linked.text).toBe(false);
  expect(linked.text).toMatch(/^Linked 2 lines at once\./);
  expect(linked.text).toContain("counted once at its net cost of 30.00 EUR");

  await expectLinked(client, first);
  await expectLinked(client, second);

  const month = await summary(client);

  expect(month).toContain("Spent 30.00 EUR");
  expect(month).not.toContain("may be refunds");
});

test("import the three invented lines; both refunds are suggested; once both are linked the expense costs 19.99 EUR", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client, purchase, backs, found } = await shopper(
    page,
    app,
    user,
    mcpClientId,
    "hippolyte",
    GAMESHOP_SHOP,
  );

  const [first = "", second = ""] = backs;
  const proposed = { amount: "19.99", day: GAMESHOP_BACK_DAY, cost: "19.99" };

  // Both refunds are suggested: flagged in the search, each proposing the purchase with the other.
  expect(rowOf(found.text, first)).toContain(FLAG);
  expect(rowOf(found.text, second)).toContain(FLAG);
  expect(rowOf(found.text, purchase)).not.toContain("maybe a refund");

  await expectProposedWith(client, first, second, purchase, proposed);
  await expectProposedWith(client, second, first, purchase, proposed);

  const linked = await callTool(client, "lines", {
    action: "link",
    lines: [first, second],
    into: purchase,
  });

  expect(linked.isError, linked.text).toBe(false);
  expect(linked.text).toMatch(/^Linked 2 lines at once\./);
  expect(linked.text).toContain("counted once at its net cost of 19.99 EUR");

  await expectLinked(client, first);
  await expectLinked(client, second);
  expect(await summary(client)).toContain("Spent 19.99 EUR");
});

/** `lines` `show` of one of the three refunds of 40.00: one other proposed with it, never two. */
async function expectOneOther(client: Client, opened: string, purchase: string) {
  const shown = await callTool(client, "lines", { action: "show", line: opened });
  const call = writtenCall(shown.text, LINK_THEM_ALL);
  const together = /"lines":\[([^\]]*)\]/.exec(call)?.[1] ?? "";
  const parts = shown.text.split("\n").filter((row) => row.startsWith("  - 40.00 EUR on "));

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain(oneOtherCosting("10.00"));
  expect(shown.text).not.toContain("2 other line(s)");
  expect(parts, shown.text).toHaveLength(1);
  expect(call.startsWith(`lines {"action":"link","lines":["${opened}","`), call).toBe(true);
  expect(call.endsWith(`"],"into":"${purchase}"}`), call).toBe(true);
  expect(together.split(","), call).toHaveLength(2);
}

test("three refunds of 40.00 against 90.00 are never proposed all together", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client, purchase, backs } = await shopper(
    page,
    app,
    user,
    mcpClientId,
    "isaure",
    AUDIO_SHOP,
  );

  const [first = "", second = "", third = ""] = backs;

  expect(backs).toHaveLength(3);

  // Whichever is opened, one other is proposed with it: all three would cost less than nothing.
  await expectOneOther(client, first, purchase);
  await expectOneOther(client, second, purchase);
  await expectOneOther(client, third, purchase);

  // Asked to link all three at once, nothing is linked.
  const refused = await callTool(client, "lines", {
    action: "link",
    lines: [first, second, third],
    into: purchase,
  });

  expect(refused.isError, refused.text).toBe(true);
  expect(refused.text).toMatch(/^Nothing was linked\./);

  const month = await summary(client);

  expect(month).toContain("Spent 90.00 EUR");
  expect(month).toContain(
    "Not in received: 3 line(s) coming back that may be refunds, 120.00 EUR in all",
  );

  const shown = await callTool(client, "lines", { action: "show", line: first });

  expect(shown.text).toContain("Maybe a refund");
  expect(shown.text).not.toContain("This line is one of its refunds.");
});

test("the review lists the group once, and accepting it links both", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client, backs } = await shopper(
    page,
    app,
    user,
    mcpClientId,
    "josephine",
    PIXELPLAY_SHOP,
  );

  const [first = "", second = ""] = backs;
  const listed = await callTool(client, "review", { action: "list" });

  expect(listed.isError, listed.text).toBe(false);

  // One row for both refunds, saying the other is linked with it.
  const group = reviewRowsOf(listed.text).filter((each) => backs.includes(each.line));
  const [row] = group;

  expect(group, listed.text).toHaveLength(1);

  if (row === undefined) {
    throw new Error(`No refund to review:\n${listed.text}`);
  }

  expect(row.row).toContain(
    "with the 1 other line(s) coming back proposed with it, all linked at once",
  );

  const accepted = await callTool(client, "review", {
    action: "accept",
    line: row.line,
    proposal: row.proposal,
  });

  expect(accepted.isError, accepted.text).toBe(false);
  expect(accepted.text).toContain("with the 1 other line(s) proposed with it,");

  await expectLinked(client, first);
  await expectLinked(client, second);
  expect(await summary(client)).toContain("Spent 30.00 EUR");

  // Neither is left to review.
  const after = await callTool(client, "review", { action: "list" });

  expect(reviewRowsOf(after.text).filter((each) => backs.includes(each.line))).toHaveLength(0);
});

test("a group split across two pages is accepted once, the other page's line then accepted without error", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client, backs } = await shopper(page, app, user, mcpClientId, "mathis", PIXELPLAY_SHOP);
  const [first = "", second = ""] = backs;

  // One line a page: the group's newest line first, the other on the next page.
  const listedFirst = await callTool(client, "review", { action: "list", limit: 1 });
  const next = writtenCall(listedFirst.text, "More remain. Read them with: ");
  const after = /"after":"([^"]+)"/.exec(next)?.[1] ?? "";

  expect(listedFirst.isError, listedFirst.text).toBe(false);
  expect(after, listedFirst.text).not.toBe("");

  const listedNext = await callTool(client, "review", { action: "list", limit: 1, after });
  const [newest] = reviewRowsOf(listedFirst.text);
  const [older] = reviewRowsOf(listedNext.text);

  if (newest === undefined || older === undefined) {
    throw new Error(`A page without its line:\n${listedFirst.text}\n\n${listedNext.text}`);
  }

  expect(backs).toContain(newest.line);
  expect(backs).toContain(older.line);
  expect(older.line).not.toBe(newest.line);

  // Accepted on the first page, the group is linked whole.
  const accepted = await callTool(client, "review", {
    action: "accept",
    line: newest.line,
    proposal: newest.proposal,
  });

  expect(accepted.isError, accepted.text).toBe(false);
  expect(accepted.text).toContain("with the 1 other line(s) proposed with it,");

  // The other page's line, accepted with the proposal its page gave: no error, linked already.
  const again = await callTool(client, "review", {
    action: "accept",
    line: older.line,
    proposal: older.proposal,
  });

  expect(again.isError, again.text).toBe(false);
  expect(again.text).toContain("is linked as a refund of that expense");

  // Linked once: the purchase costs 30.00, not less.
  await expectLinked(client, first);
  await expectLinked(client, second);

  const month = await summary(client);

  expect(month).toContain("Spent 30.00 EUR");
  expect(month).not.toContain("may be refunds");
});

test("before confirmation, the refunds are not counted as received", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { client } = await shopper(page, app, user, mcpClientId, "leandre", PIXELPLAY_SHOP);
  const month = await summary(client);

  expect(month).toContain("Received 0.00 EUR.");
  expect(month).toContain(
    "Not in received: 2 line(s) coming back that may be refunds, 60.00 EUR in all",
  );
  expect(month).toContain("Spent 90.00 EUR");
  expect(month).not.toContain(", income: ");
});
