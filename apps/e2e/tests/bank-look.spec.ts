import { createHash } from "node:crypto";

import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import {
  DatabaseAccountStore,
  DatabaseCategoryStore,
  DatabaseLineStore,
  Today,
  createAccount,
  lineMerchant,
  merchantsLayer,
  searchLines,
  setLoanSchedule,
  showLine,
} from "@gousset/core";
import type { AccountStore, CategoryStore, LineStore, Merchants } from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";
import { account, institutionLogo, merchant, statementLine } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { solidPng } from "../src/pictures";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #418, "How to verify": a line that names no one by its operation (#194) shows the bank of its
// account, its logo set in Settings, Banks (#209), and is read as that bank, never as a merchant; a
// line paying a loan's instalment (#286) says which loan. Northbank, its logo set: the current account
// there pays a Mortgage there. On 2026-04-03 a card fee of 2.50 EUR, on 2026-04-10 the instalment of
// 612.40 EUR. Statements are imported as the import job runs them, the schedule set through the
// accounts' logic. Each test has a user of its own; the web's is the list and the detail, the MCP
// door's the official client over the real OAuth flow. Every bank, loan, amount and label is invented.

const TODAY = "2026-04-30";
const BANK = "Northbank";
const LOAN = "Mortgage";
const INSTALMENT = "ECH PRET 0001234567801";
const FEE = "F COTISATION CARTE";

/** The bank's table: 612.40 due on 2026-04-10, 100,000.00 borrowed. */
const SCHEDULE = [
  "date;instalment;interest;insurance;capital;capital left",
  "2026-04-10;612.40;200.00;12.40;400.00;99600.00",
].join("\n");

/** A logo made here: a 64 px square of one blue. */
const LOGO = solidPng(64, [30, 80, 140]);

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

type Services = AccountStore | CategoryStore | Merchants | LineStore | UserData;

const run = <A, E>(effect: Effect.Effect<A, E, Services>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(
          DatabaseAccountStore,
          DatabaseCategoryStore,
          merchantsLayer,
          DatabaseLineStore,
          data.layer,
        ).pipe(Layer.provide(data.layer)),
      ),
      Effect.provideService(Today, { day: Effect.succeed(TODAY) }),
    ),
  );

/**
 * A user of the test's own with Northbank, its logo set, a Mortgage there, and a current account
 * there whose statement of April 2026 holds the fee and the instalment, the schedule set after.
 */
async function withNorthbank(app: { baseURL: string }, admin: TestUser, local: string) {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  const loan = await run(
    createAccount(owner, {
      name: LOAN,
      choice: "loan",
      institution: BANK,
      currency: "EUR",
      mode: "balance",
      openingBalanceMinor: -10_000_000,
      openedOn: "2026-01-10",
    }),
  );

  const bank = await data.institutionId(owner, BANK);

  await data.asUser(owner, (transaction) =>
    transaction.insert(institutionLogo).values({
      institutionId: bank,
      userId: owner,
      mediaType: "image/png",
      content: LOGO,
      sha256: createHash("sha256").update(LOGO).digest("hex"),
    }),
  );

  const current = await imports.createAccount(owner, "Current account");

  await data.asUser(owner, (transaction) =>
    transaction.update(account).set({ institutionId: bank }).where(eq(account.id, current)),
  );

  const done = await imports.importFile(
    owner,
    current,
    statementFile(
      "ofx",
      {
        ...exampleStatement,
        from: "2026-04-01",
        to: "2026-04-30",
        lines: [
          { bookedOn: "2026-04-03", amountMinor: -250, label: FEE, reference: "BL1" },
          { bookedOn: "2026-04-10", amountMinor: -61_240, label: INSTALMENT, reference: "BL2" },
        ],
      },
      "april-2026.ofx",
    ),
  );

  expect(done.status).toBe("done");

  await run(setLoanSchedule(owner, loan.id, SCHEDULE));

  return { person, owner, bank, loanId: loan.id };
}

/** The id of the line of the user's with this label. */
async function lineOf(owner: string, label: string): Promise<string> {
  const [found] = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: statementLine.id })
      .from(statementLine)
      .where(eq(statementLine.label, label)),
  );

  if (found === undefined) {
    throw new Error(`The line ${label} was not imported.`);
  }

  return found.id;
}

test("neither invented line gets a merchant: each reads as Northbank, the instalment as paying the Mortgage", async ({
  app,
  user,
}) => {
  const { owner, bank } = await withNorthbank(app, user, "bank-look-core");
  const fee = await lineOf(owner, FEE);
  const instalment = await lineOf(owner, INSTALMENT);

  // No merchant, though both read as the bank's.
  expect((await run(lineMerchant(owner, fee))).merchant).toBeNull();
  expect((await run(lineMerchant(owner, instalment))).merchant).toBeNull();

  const listed = (await run(searchLines(owner))).lines;
  const feeRow = listed.find((line) => line.id === fee);
  const instalmentRow = listed.find((line) => line.id === instalment);

  expect(feeRow?.merchant).toBeNull();
  expect(feeRow?.bank).toMatchObject({ institution: { id: bank, name: BANK }, loan: null });
  expect(instalmentRow?.merchant).toBeNull();
  expect(instalmentRow?.bank).toMatchObject({ institution: { id: bank, name: BANK }, loan: LOAN });

  // The bank's look is its logo's version.
  expect(feeRow?.bank?.institution?.look.logo).toBe(
    createHash("sha256").update(LOGO).digest("hex").slice(0, 16),
  );

  const shown = await run(showLine(owner, instalment));

  expect(shown.merchant).toBeNull();
  expect(shown.bank?.loan).toBe(LOAN);

  // They count in no merchant's figures: no merchant was made for either.
  const merchants = await data.asUser(owner, (transaction) =>
    transaction.select({ name: merchant.name }).from(merchant),
  );

  expect(merchants.map((each) => each.name)).not.toContain("Northbank");
  expect(merchants.map((each) => each.name).join(" ")).not.toMatch(/Ech Pret|Cotisation/i);
});

test("a fee on an account with no bank shows no bank", async ({ app, user }) => {
  const { owner } = await withNorthbank(app, user, "bank-look-none");
  const other = await imports.createAccount(owner, "Cash account");

  const done = await imports.importFile(
    owner,
    other,
    statementFile(
      "ofx",
      {
        ...exampleStatement,
        from: "2026-04-01",
        to: "2026-04-30",
        lines: [
          { bookedOn: "2026-04-05", amountMinor: -120, label: "F FRAIS TENUE", reference: "NB1" },
        ],
      },
      "cash-2026-04.ofx",
    ),
  );

  expect(done.status).toBe("done");

  const listed = (await run(searchLines(owner))).lines;

  // A fee on an account with no bank: nobody to name.
  expect(listed.find((line) => line.label === "F FRAIS TENUE")?.bank).toBeNull();
});

const operations = (page: Page) => page.getByRole("list", { name: "Operations" });

test("the list shows Northbank's logo on both lines and the instalment reads Instalment of Mortgage; the detail names the bank", async ({
  page,
  app,
  user,
}) => {
  const { person, bank } = await withNorthbank(app, user, "bank-look-web");

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
  await visit(page, "/operations");

  const logo = new RegExp(`/api/institutions/${bank}/logo\\?v=`);

  const instalment = operations(page).getByRole("listitem").filter({ hasText: INSTALMENT });

  await expect(instalment).toContainText("Instalment of Mortgage");
  await expect(instalment.locator('[data-slot="operation-avatar"] img')).toHaveAttribute(
    "src",
    logo,
  );

  const fee = operations(page).getByRole("listitem").filter({ hasText: FEE });

  await expect(fee).toContainText(BANK);
  await expect(fee.locator('[data-slot="operation-avatar"] img')).toHaveAttribute("src", logo);

  // The detail: the bank's row, with its logo, and the title of the loan.
  await instalment.getByRole("button").click();

  const detail = page.locator('[data-slot="line-detail"]');

  await expect(detail.locator('[data-slot="line-bank"]')).toContainText(BANK);
  await expect(detail.locator('[data-slot="line-bank"] img')).toHaveAttribute("src", logo);
  await expect(detail.locator('[data-slot="line-merchant"]')).toHaveCount(0);
});

type Arguments = { readonly [key: string]: string };

/** The text of a tool's answer. */
async function callTool(client: Client, name: string, args: Arguments) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  expect(result.isError === true, JSON.stringify(result)).toBe(false);

  return first?.type === "text" ? first.text : "";
}

test("lines names the bank of both lines and the loan of the instalment, through MCP", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { person } = await withNorthbank(app, user, "bank-look-mcp");

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: (consent) => consent.getByRole("button", { name: "Allow read only" }).click(),
    scope: "read",
    clientId: mcpClientId,
  });

  const searched = await callTool(client, "lines", { action: "search" });

  expect(searched).toContain(`"${BANK}" (bank label "${FEE}")`);
  expect(searched).toContain(`"Instalment of ${LOAN}" (${BANK}, bank label "${INSTALMENT}")`);

  const handle = new RegExp(`${INSTALMENT}".*line: (\\S+)$`, "m").exec(searched)?.[1] ?? "";
  const shown = await callTool(client, "lines", { action: "show", line: handle });

  expect(shown).toContain(`Bank: ${BANK}, which lends ${LOAN}: this line pays its instalment.`);
  expect(shown).not.toContain("Merchant:");
});
