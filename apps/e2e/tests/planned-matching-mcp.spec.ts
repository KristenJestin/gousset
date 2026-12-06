import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #279 through the MCP door: an imported line pays a planned payment's occurrence. Each test
// has a user of its own and a current account; the lines come from a statement of spring 2026
// imported as the import job runs it, never written in the database by hand; the planned payments
// are declared with `planned` `create`. The official MCP client over the real OAuth flow, against
// the built app and a real Postgres. The invented March of #277; every amount, label and name is
// invented.
//
// The MCP door and the import read today from the server's clock: every window of March 2026 has
// passed by then, so an occurrence no line paid is late.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

const CURRENT = "Everyday account";
const PHONE = "Phone - Mobileco";
const INSURANCE = "Car insurance";
const SALARY = "Salary - Example Corp";
const MARCH = { from: "2026-03-01", to: "2026-03-31" } as const;

/** The phone's bill, 9.99 out the day after its occurrence of 2026-03-01. */
const PHONE_LINE = {
  bookedOn: "2026-03-02",
  amountMinor: -999,
  label: "PRLV MOBILECO FACTURE 0326",
};

/** The car insurance, 652.10 out the day its yearly occurrence is due, moved off a Sunday. */
const INSURANCE_LINE = {
  bookedOn: "2026-03-16",
  amountMinor: -65_210,
  label: "PRLV CAR INSURANCE EXAMPLE 2026",
};

/** A line no planned payment expects. */
const BAKERY_LINE = { bookedOn: "2026-03-05", amountMinor: -420, label: "CB CORNER BAKERY" };

type Arguments = { readonly [key: string]: string | number };

/** The text of a tool's answer, and whether it is an error. */
async function callTool(client: Client, name: string, args: Arguments) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

/** A user of the test's own, an empty current account, and their MCP client, allowed to write. */
async function connected(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
  clientId: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const currentId = await imports.createAccount(owner, CURRENT);

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId,
  });

  return { client, owner, currentId };
}

/**
 * Imports a statement of March and April 2026 of the current account, with these lines, as the job
 * runs it.
 */
async function importSpring(
  owner: string,
  currentId: string,
  lines: ReadonlyArray<Omit<StatementLine, "reference">>,
  batch = 0,
) {
  const statement: Statement = {
    ...exampleStatement,
    from: "2026-03-01",
    to: "2026-04-30",
    lines: lines.map((line, index) => ({ ...line, reference: `PLAN2026${batch}${index + 1}` })),
  };

  const done = await imports.importFile(
    owner,
    currentId,
    statementFile("ofx", statement, `spring-2026-${batch}.ofx`),
  );

  expect(done.status).toBe("done");
}

/** Declares the phone of #277: 9.99 exact, monthly on the 1st, its lines' label holding MOBILECO. */
async function declarePhone(client: Client, more: Arguments = {}) {
  const created = await callTool(client, "planned", {
    action: "create",
    name: PHONE,
    account: CURRENT,
    kind: "expense",
    amount: "9.99",
    rhythm: "monthly",
    starts_on: "2026-01-01",
    label: "MOBILECO",
    ...more,
  });

  expect(created.isError, created.text).toBe(false);

  return created.text;
}

/** The handle of the one line whose label holds `text`, as `lines` `search` gives it. */
async function handleOf(client: Client, text: string) {
  const found = await callTool(client, "lines", { action: "search", text });
  const handles = [...found.text.matchAll(/; line: (\S+)$/gm)].map(([, id]) => id ?? "");

  expect(handles, found.text).toHaveLength(1);

  return handles[0] ?? "";
}

/** The occurrence of `day` in `planned` `show`'s answer, its line as written. */
const occurrenceOn = (shown: string, day: string) =>
  shown.split("\n").find((line) => line.startsWith(`- ${day}`));

/**
 * The phone's occurrence of March 2026 as `show` gives it now. A write answers with `show`'s
 * default span, from the first of the current month: March 2026 is not in it, so it is read apart.
 */
async function phoneMarch(client: Client) {
  const shown = await callTool(client, "planned", { action: "show", name: PHONE, ...MARCH });

  return occurrenceOn(shown.text, "2026-03-01");
}

/** The line's category, as `lines` `show` writes it. */
const categoryOf = (shown: string) => /^Category: (.+)$/m.exec(shown)?.[1];

test("E2E: importing a statement pays the phone's occurrence; unlinking it makes it late again", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, currentId } = await connected(
    page,
    app,
    user,
    "planned-import-pays",
    mcpClientId,
  );

  await declarePhone(client);
  await importSpring(owner, currentId, [PHONE_LINE, BAKERY_LINE]);

  const handle = await handleOf(client, "MOBILECO");
  const paid = await callTool(client, "planned", { action: "show", name: PHONE, ...MARCH });

  expect(occurrenceOn(paid.text, "2026-03-01")).toBe(
    `- 2026-03-01: paid, by 9.99 EUR on 2026-03-02, "PRLV MOBILECO FACTURE 0326" (line: ${handle})`,
  );

  const shown = await callTool(client, "lines", { action: "show", line: handle });

  expect(shown.text).toContain(`Pays ${PHONE}, planned on 2026-03-01.`);

  const unlinked = await callTool(client, "planned", {
    action: "unlink",
    name: PHONE,
    on: "2026-03-01",
  });

  expect(unlinked.isError, unlinked.text).toBe(false);
  expect(await phoneMarch(client)).toBe("- 2026-03-01: late (its window passed with no line)");

  expect((await callTool(client, "lines", { action: "show", line: handle })).text).not.toContain(
    `Pays ${PHONE}`,
  );

  // An edit matches the payment again, but never a line the user unlinked from it.
  const edited = await callTool(client, "planned", {
    action: "edit",
    name: PHONE,
    approx: "exact",
  });

  expect(edited.isError, edited.text).toBe(false);
  expect(await phoneMarch(client)).toBe("- 2026-03-01: late (its window passed with no line)");

  const linked = await callTool(client, "planned", {
    action: "link",
    name: PHONE,
    on: "2026-03-01",
    line: handle,
  });

  expect(linked.isError, linked.text).toBe(false);
  expect(await phoneMarch(client)).toBe(
    `- 2026-03-01: paid, by 9.99 EUR on 2026-03-02, "PRLV MOBILECO FACTURE 0326", linked by hand (line: ${handle})`,
  );
});

test("the invented March of #277: the insurance paid with its amount changed, the phone late, the salary to come", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, currentId } = await connected(
    page,
    app,
    user,
    "planned-march",
    mcpClientId,
  );

  // The lines are there first: declaring the payments matches them over the past.
  await importSpring(owner, currentId, [INSURANCE_LINE, BAKERY_LINE]);

  const insurance = await callTool(client, "planned", {
    action: "create",
    name: INSURANCE,
    account: CURRENT,
    kind: "expense",
    amount: "640.00",
    approx: "5%",
    rhythm: "yearly",
    starts_on: "2024-03-15",
    shift: "after",
    label: "car insurance",
  });

  expect(insurance.isError, insurance.text).toBe(false);

  await declarePhone(client);

  const salary = await callTool(client, "planned", {
    action: "create",
    name: SALARY,
    account: CURRENT,
    kind: "income",
    amount: "2150",
    approx: "5%",
    rhythm: "monthly",
    day_rule: "last_business_day",
    starts_on: "2026-01-31",
    label: "EXAMPLE CORP",
  });

  expect(salary.isError, salary.text).toBe(false);

  const handle = await handleOf(client, "CAR INSURANCE");

  const shownInsurance = await callTool(client, "planned", {
    action: "show",
    name: INSURANCE,
    ...MARCH,
  });

  expect(occurrenceOn(shownInsurance.text, "2026-03-16")).toBe(
    `- 2026-03-16 (its own day 2026-03-15): paid, amount changed by +12.10 EUR, by 652.10 EUR on 2026-03-16, "PRLV CAR INSURANCE EXAMPLE 2026" (line: ${handle})`,
  );

  const phone = await callTool(client, "planned", { action: "show", name: PHONE, ...MARCH });

  expect(occurrenceOn(phone.text, "2026-03-01")).toBe(
    "- 2026-03-01: late (its window passed with no line)",
  );

  // No line came: the salary of 2026-03-31 is late too once the server's day is past its window.
  const salaryShown = await callTool(client, "planned", { action: "show", name: SALARY, ...MARCH });

  expect(occurrenceOn(salaryShown.text, "2026-03-31")).toBe(
    "- 2026-03-31: late (its window passed with no line)",
  );
});

test("a matched line takes the planned payment's category; a line classified by hand keeps its own", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, currentId } = await connected(
    page,
    app,
    user,
    "planned-category",
    mcpClientId,
  );

  await importSpring(owner, currentId, [
    PHONE_LINE,
    { bookedOn: "2026-04-01", amountMinor: -999, label: "PRLV MOBILECO FACTURE 0426" },
  ]);

  const april = await handleOf(client, "FACTURE 0426");

  const classified = await callTool(client, "lines", {
    action: "classify",
    line: april,
    kind: "expense",
    category: "Groceries > Bakery",
  });

  expect(classified.isError, classified.text).toBe(false);

  await declarePhone(client, { category: "Subscriptions > Phone and internet" });

  const march = await handleOf(client, "FACTURE 0326");

  expect(categoryOf((await callTool(client, "lines", { action: "show", line: march })).text)).toBe(
    "Subscriptions > Phone and internet (expense)",
  );

  const aprilShown = (await callTool(client, "lines", { action: "show", line: april })).text;

  expect(aprilShown).toContain(`Pays ${PHONE}, planned on 2026-04-01.`);
  expect(categoryOf(aprilShown)).toBe("Groceries > Bakery (expense)");
});

const LATE = "- 2026-03-01: late (its window passed with no line)";

/** A loan kept by its balance, with the bank's table whose March instalment is 640.00 out on the 10th. */
async function createLoanWithSchedule(client: Client) {
  const created = await callTool(client, "accounts", {
    action: "create",
    name: "Home loan",
    kind: "loan",
    institution: "Riverside Bank",
    mode: "balance",
    opening_balance: "-120000.00",
    opened_on: "2026-01-10",
  });

  expect(created.isError, created.text).toBe(false);

  const set = await callTool(client, "accounts", {
    action: "schedule",
    name: "Home loan",
    schedule: [
      "date;instalment;interest;insurance;capital;capital left",
      "2026-02-10;640.00;208.00;25.00;407.00;119593.00",
      "2026-03-10;640.00;207.00;25.00;408.00;119185.00",
    ].join("\n"),
  });

  expect(set.isError, set.text).toBe(false);
}

test("a line that pays a planned occurrence is not taken by a loan's schedule set afterwards", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, currentId } = await connected(
    page,
    app,
    user,
    "planned-before-loan",
    mcpClientId,
  );

  // No merchant, no label: the amount and the day are the proof, for the planned payment as for the loan.
  const declared = await callTool(client, "planned", {
    action: "create",
    name: "Rent - Example Housing",
    account: CURRENT,
    kind: "expense",
    amount: "640.00",
    rhythm: "monthly",
    starts_on: "2026-01-10",
  });

  expect(declared.isError, declared.text).toBe(false);

  await importSpring(owner, currentId, [
    { bookedOn: "2026-03-10", amountMinor: -64_000, label: "ECH PRET 0001234" },
  ]);

  await createLoanWithSchedule(client);

  const handle = await handleOf(client, "ECH PRET");
  const shown = (await callTool(client, "lines", { action: "show", line: handle })).text;

  expect(shown).toContain("Pays Rent - Example Housing, planned on 2026-03-10.");
  expect(shown).not.toContain("Pays the instalment");
});

test("unlinking, and editing the category, put a matched line back where its defaults leave it", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, currentId } = await connected(
    page,
    app,
    user,
    "planned-give-back",
    mcpClientId,
  );

  await importSpring(owner, currentId, [PHONE_LINE]);

  // Matched by its label pattern alone: no merchant, so no default can say where the line goes back.
  await declarePhone(client, { category: "Subscriptions > Phone and internet" });

  const handle = await handleOf(client, "MOBILECO");

  const category = async () =>
    categoryOf((await callTool(client, "lines", { action: "show", line: handle })).text);

  expect(await category()).toBe("Subscriptions > Phone and internet (expense)");

  const moved = await callTool(client, "planned", {
    action: "edit",
    name: PHONE,
    category: "Groceries > Bakery",
  });

  expect(moved.isError, moved.text).toBe(false);
  expect(await category()).toBe("Groceries > Bakery (expense)");

  const cleared = await callTool(client, "planned", {
    action: "edit",
    name: PHONE,
    category: "none",
  });

  expect(cleared.isError, cleared.text).toBe(false);
  expect(await category()).toBe("Other (expense)");

  await callTool(client, "planned", {
    action: "edit",
    name: PHONE,
    category: "Subscriptions > Phone and internet",
  });

  expect(await category()).toBe("Subscriptions > Phone and internet (expense)");

  const unlinked = await callTool(client, "planned", {
    action: "unlink",
    name: PHONE,
    on: "2026-03-01",
  });

  expect(unlinked.isError, unlinked.text).toBe(false);
  expect(await category()).toBe("Other (expense)");
});

test("an edit drops a line the user linked when it no longer fits the payment's account or way", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, currentId } = await connected(
    page,
    app,
    user,
    "planned-stale-link",
    mcpClientId,
  );

  await importSpring(owner, currentId, [BAKERY_LINE]);
  await declarePhone(client);

  const handle = await handleOf(client, "CORNER BAKERY");

  const link = () =>
    callTool(client, "planned", { action: "link", name: PHONE, on: "2026-03-01", line: handle });

  const linked = await link();

  expect(linked.isError, linked.text).toBe(false);
  expect(await phoneMarch(client)).toContain("linked by hand");

  // A hand link survives an edit that leaves it fitting the payment.
  const looser = await callTool(client, "planned", { action: "edit", name: PHONE, approx: "50%" });

  expect(looser.isError, looser.text).toBe(false);
  expect(await phoneMarch(client)).toContain("linked by hand");

  // Money out no longer fits an income.
  const income = await callTool(client, "planned", { action: "edit", name: PHONE, kind: "income" });

  expect(income.isError, income.text).toBe(false);
  expect(await phoneMarch(client)).toBe(LATE);

  await callTool(client, "planned", { action: "edit", name: PHONE, kind: "expense" });
  expect((await link()).isError).toBe(false);

  // Nor does the line of the euro account fit the payment moved to a yen account.
  const yen = await callTool(client, "accounts", {
    action: "create",
    name: "Yen account",
    kind: "current",
    institution: "Example Bank",
    currency: "JPY",
  });

  expect(yen.isError, yen.text).toBe(false);

  const moved = await callTool(client, "planned", {
    action: "edit",
    name: PHONE,
    account: "Yen account",
    amount: "1000",
  });

  expect(moved.isError, moved.text).toBe(false);
  expect(await phoneMarch(client)).toBe(LATE);
});

// Issue #448: a refund linked to a debit's expense is a part of the entry, but it does not change
// which line paid the occurrence. The works council pays back each debit of the gym.
const GYM = "Gym - Fitclub";

const GYM_MARCH_LINE = { bookedOn: "2026-03-06", amountMinor: -1999, label: "PRLV FITCLUB 0326" };
const GYM_APRIL_LINE = { bookedOn: "2026-04-03", amountMinor: -1999, label: "PRLV FITCLUB 0426" };

const GYM_REFUND_LINE = {
  bookedOn: "2026-03-10",
  amountMinor: 1999,
  label: "VIR COMITE ENTREPRISE EXAMPLE",
};

const GYM_SPAN = { from: "2026-03-01", to: "2026-04-30" } as const;

/** Declares the gym: 19.99 exact, every 4 weeks from Friday 2026-03-06, its lines' label holding FITCLUB. */
const declareGym = (client: Client) =>
  callTool(client, "planned", {
    action: "create",
    name: GYM,
    account: CURRENT,
    kind: "expense",
    amount: "19.99",
    rhythm: "weekly",
    every: 4,
    starts_on: "2026-03-06",
    label: "FITCLUB",
  });

/** Links the refund of the works council into the debit of `debitLabel`, as the user does. */
async function linkGymRefund(client: Client, debitLabel: string) {
  const refund = await handleOf(client, "COMITE ENTREPRISE");
  const debit = await handleOf(client, debitLabel);
  const linked = await callTool(client, "lines", { action: "link", line: refund, into: debit });

  expect(linked.isError, linked.text).toBe(false);
  expect(linked.text).toContain("Linked as a refund.");

  return debit;
}

test("a debit whose expense has a refund linked pays its planned occurrence, when the payment is created", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, currentId } = await connected(
    page,
    app,
    user,
    "planned-refunded-created",
    mcpClientId,
  );

  await importSpring(owner, currentId, [GYM_MARCH_LINE, GYM_APRIL_LINE, GYM_REFUND_LINE]);

  const refunded = await linkGymRefund(client, "FITCLUB 0326");
  const created = await declareGym(client);

  expect(created.isError, created.text).toBe(false);

  const other = await handleOf(client, "FITCLUB 0426");
  const shown = await callTool(client, "planned", { action: "show", name: GYM, ...GYM_SPAN });

  expect(occurrenceOn(shown.text, "2026-03-06")).toBe(
    `- 2026-03-06: paid, by 19.99 EUR on 2026-03-06, "PRLV FITCLUB 0326" (line: ${refunded})`,
  );
  expect(occurrenceOn(shown.text, "2026-04-03")).toBe(
    `- 2026-04-03: paid, by 19.99 EUR on 2026-04-03, "PRLV FITCLUB 0426" (line: ${other})`,
  );
});

test("a debit whose refund is linked after its import pays its occurrence at the next import", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, owner, currentId } = await connected(
    page,
    app,
    user,
    "planned-refunded-next-import",
    mcpClientId,
  );

  const created = await declareGym(client);

  expect(created.isError, created.text).toBe(false);

  // Skipped, the occurrence is not matched by the import that brings its debit and its refund.
  const skipped = await callTool(client, "planned", {
    action: "skip",
    name: GYM,
    on: "2026-03-06",
  });

  expect(skipped.isError, skipped.text).toBe(false);

  await importSpring(owner, currentId, [GYM_MARCH_LINE, GYM_REFUND_LINE]);

  const refunded = await linkGymRefund(client, "FITCLUB 0326");

  const unskipped = await callTool(client, "planned", {
    action: "unskip",
    name: GYM,
    on: "2026-03-06",
  });

  expect(unskipped.isError, unskipped.text).toBe(false);

  // Unskipping matches nothing: the next import does.
  await importSpring(owner, currentId, [BAKERY_LINE], 1);

  const shown = await callTool(client, "planned", { action: "show", name: GYM, ...GYM_SPAN });

  expect(occurrenceOn(shown.text, "2026-03-06")).toBe(
    `- 2026-03-06: paid, by 19.99 EUR on 2026-03-06, "PRLV FITCLUB 0326" (line: ${refunded})`,
  );
});
