import { attachSubject, createSubject } from "@gousset/core";
import { entryPart, statementLine } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import type { Client } from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #300's MCP scenario: `subjects` `list` and `show` through the official MCP client and the
// real OAuth flow, with a token that reads only. "Vehicles" is said to be a group of Van and Old
// hatchback, its page leads with each one's cost in the year, and Old hatchback, with nothing this
// year, gives its last expense's month. The door reads the server's own day, so the expenses are
// placed from the current year. Every name, label and amount is invented.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(async ({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** Expenses imported as the app imports them, in an account of their own; their entries. */
async function expenses(
  owner: string,
  name: string,
  lines: ReadonlyArray<{ readonly day: string; readonly minor: number; readonly label: string }>,
): Promise<ReadonlyArray<string>> {
  const accountId = await imports.createAccount(owner, name);

  await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", {
      ...exampleStatement,
      lines: lines.map((line, index) => ({
        bookedOn: line.day,
        amountMinor: -line.minor,
        label: line.label,
        reference: `E2E-SUBJECT-GROUP-MCP-${name}-${index}`,
      })),
    }),
  );

  const rows = await data.asUser(owner, (transaction) =>
    transaction
      .select({ entryId: entryPart.entryId })
      .from(statementLine)
      .innerJoin(entryPart, eq(entryPart.lineId, statementLine.id))
      .where(eq(statementLine.accountId, accountId)),
  );

  return rows.map((row) => row.entryId);
}

/** A subject made as the sheet makes one, its expenses attached; its id. */
async function subject(
  owner: string,
  name: string,
  parentId: string | null,
  entryIds: ReadonlyArray<string> = [],
): Promise<string> {
  const made = await Effect.runPromise(
    createSubject(owner, { name, parentId }).pipe(Effect.provide(data.layer)),
  );

  if (entryIds.length > 0) {
    await Effect.runPromise(
      attachSubject(owner, made.id, entryIds).pipe(Effect.provide(data.layer)),
    );
  }

  return made.id;
}

/** The text of the subjects tool's answer, and whether it is an error. */
async function callSubjects(client: Client, args: { readonly [key: string]: string | number }) {
  const result = await client.callTool({ name: "subjects", arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

test('subjects list and show: "Vehicles" is a group with Van and Old hatchback and their costs; "Old hatchback" gives its last expense\'s month', async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  // This year, as the app's server reads it, read when the test starts rather than when the file
  // loads: the harness runs on the same machine.
  const YEAR = new Date().getFullYear();
  const person = await addUser(app.baseURL, user, personOfItsOwn("ottoline"));
  const owner = await data.ownerOf(person.email);

  const van = await expenses(owner, "Van account", [
    { day: `${YEAR}-01-01`, minor: 43_200, label: "CB FUELSTOP 0101" },
    { day: `${YEAR}-01-01`, minor: 26_400, label: "PRLV ROADCOVER INSURANCE" },
    { day: `${YEAR}-01-01`, minor: 12_000, label: "CB TYREHOUSE 0101" },
  ]);

  const hatchback = await expenses(owner, "Hatchback account", [
    { day: `${YEAR - 5}-04-10`, minor: 30_000, label: "CB GARAGE LUMEN 1004" },
    { day: `${YEAR - 4}-06-18`, minor: 15_000, label: "CB GARAGE LUMEN 1806" },
  ]);

  const group = await subject(owner, "Vehicles", null);

  await subject(owner, "Van", group, van);
  await subject(owner, "Old hatchback", group, hatchback);
  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: (consenting) => consenting.getByRole("button", { name: "Allow read only" }).click(),
    scope: "read",
    clientId: mcpClientId,
  });

  const last = `${YEAR - 4}-06`;

  // The list: the group says so, and Old hatchback says when it last cost, not "0.00 EUR".
  const list = await callSubjects(client, { action: "list" });

  expect(list.isError).toBe(false);
  expect(list.text).toContain(
    "\n- Vehicles (a group of 2 subjects, its figure counting theirs): ",
  );
  expect(list.text).toContain(
    `\n- Vehicles > Old hatchback: nothing in ${YEAR}, last expense ${last}\n`,
  );
  expect(list.text).toMatch(/\n- Vehicles > Van: 816\.00 EUR in \d{4}/);

  // The group's page: its subjects first, each with its cost in the year, then by category.
  const shown = await callSubjects(client, { action: "show", subject: "Vehicles" });

  expect(shown.isError).toBe(false);
  expect(shown.text).toContain(
    `A group of 2 subjects. What each cost in ${YEAR}, an expense on several of them counted once in Vehicles:\n- Vehicles > Old hatchback: 0.00 EUR; nothing in ${YEAR}, last expense ${last}\n- Vehicles > Van: 816.00 EUR`,
  );
  expect(shown.text).not.toContain("Vehicles itself");
  expect(shown.text.indexOf("A group of 2 subjects")).toBeLessThan(
    shown.text.indexOf("By category"),
  );

  // Old hatchback's own page: nothing this year, the month of its last expense and the call that
  // reads that year.
  const hatch = await callSubjects(client, { action: "show", subject: "Vehicles > Old hatchback" });

  expect(hatch.isError).toBe(false);
  expect(hatch.text).toContain(
    `Nothing in ${YEAR}; its last expense was in ${last}: subjects {"action":"show","subject":"Vehicles > Old hatchback","period":${YEAR - 4}}`,
  );

  const thatYear = await callSubjects(client, {
    action: "show",
    subject: "Vehicles > Old hatchback",
    period: YEAR - 4,
  });

  expect(thatYear.text).toContain("Cost: 150.00 EUR");
  expect(thatYear.text).not.toContain("its last expense was in");
});
