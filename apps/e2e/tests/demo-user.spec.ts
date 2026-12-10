import { madeUpAccounts } from "@gousset/fixture";
import { Schema } from "effect";

import { signInStatus } from "../src/auth";
import { createDemoUser, DEMO_EMAIL, passwordIn } from "../src/demo-user";
import { expect, test, visit } from "../src/test";
import { keysOf, openUserData, USER_TABLES } from "../src/user-data";

// The scenarios of issue #563, "How to verify": whoever runs the installation makes a
// demonstration user from the invented data of `packages/fixture` with one command, which runs on
// the built image's database (the built command, or `E2E_APP_IMAGE`'s through its entry point);
// the user signs in and finds the fixture's accounts; running the command again changes no row.
//
// The demonstration user's address is fixed, so each describe runs in a worker of its own (a
// variable no other spec gives the app, which ignores it), its tests one after the other.
test.describe.configure({ mode: "serial" });

const SessionUser = Schema.Struct({
  user: Schema.Struct({
    email: Schema.String,
    role: Schema.NullOr(Schema.String),
    mustChangePassword: Schema.Boolean,
  }),
});

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** Every row of every table of the user's, by table: what "changes no row" is measured on. */
async function rowsOf(owner: string) {
  const rows = new Map<string, ReadonlyArray<string>>();

  for (const table of USER_TABLES) {
    rows.set(table.name, await data.asUser(owner, (transaction) => keysOf(transaction, table)));
  }

  return rows;
}

test.describe("with a password drawn by the command", () => {
  test.use({ appEnvironment: { GOUSSET_E2E_WORKER: "demo-user-drawn" } });

  test("the command makes the demonstration user, who signs in and finds the fixture's accounts", async ({
    app,
    user,
    browser,
  }) => {
    // The image's command, seeding six months, then a sign-in: more than the default 30 s on CI.
    test.setTimeout(90_000);
    expect(user.email).not.toBe(DEMO_EMAIL);

    const made = await createDemoUser(app.database);

    expect(made.code).toBe(0);
    expect(made.stderr).toBe("");

    const password = passwordIn(made.stdout);

    // Printed once, and nothing else of a secret: the database's own password stays out.
    expect(made.stdout.split(password)).toHaveLength(2);
    expect(made.stdout).not.toContain("postgres");

    const context = await browser.newContext({ baseURL: app.baseURL });
    const page = await context.newPage();

    try {
      await visit(page, "/sign-in");
      await page.getByLabel("E-mail").fill(DEMO_EMAIL);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in" }).click();

      // An ordinary user, who signs in at once: no temporary password to replace first.
      await expect(page.getByRole("heading", { level: 1, name: "Monthly review" })).toBeVisible();

      const { user: signedIn } = Schema.decodeUnknownSync(SessionUser)(
        await (await page.request.get("/api/auth/get-session")).json(),
      );

      expect(signedIn.email).toBe(DEMO_EMAIL);
      expect(signedIn.role).toBe("user");
      expect(signedIn.mustChangePassword).toBe(false);

      // The fixture's accounts, and only those.
      await visit(page, "/accounts");

      for (const made of madeUpAccounts) {
        await expect(
          page.getByRole("link", { name: new RegExp(`^${made.name}( |$)`) }),
        ).toBeVisible();
      }
    } finally {
      await context.close();
    }
  });

  test("running it a second time changes no row, and keeps the password", async ({ app }) => {
    test.setTimeout(90_000);

    const owner = await data.ownerOf(DEMO_EMAIL);
    const before = await rowsOf(owner);

    expect(before.get("account")).toHaveLength(madeUpAccounts.length);
    expect(before.get("statement_line")?.length).toBeGreaterThan(0);
    expect(before.get("category")?.length).toBeGreaterThan(0);

    const again = await createDemoUser(app.database);

    expect(again.code).toBe(0);
    expect(again.stderr).toBe("");
    expect(again.stdout).toContain(`${DEMO_EMAIL} already exists with data; nothing was changed`);

    expect(await rowsOf(owner)).toEqual(before);
    expect(await data.ownerOf(DEMO_EMAIL)).toBe(owner);
  });
});

test.describe("with a password given", () => {
  test.use({ appEnvironment: { GOUSSET_E2E_WORKER: "demo-user-given" } });

  test("a password that is too short is refused, and nothing is made", async ({ app, user }) => {
    expect(user.email).not.toBe(DEMO_EMAIL);

    const refused = await createDemoUser(app.database, "short");

    expect(refused.code).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refused.stderr).toContain("the password must have 8 to 128 characters");
    expect(await signInStatus(app.baseURL, { email: DEMO_EMAIL, password: "short" })).toBe(401);
  });

  test("the password given is the one that signs in, and is not printed", async ({ app }) => {
    test.setTimeout(90_000);

    const given = "demo-given-password-e2e";
    const made = await createDemoUser(app.database, given);

    expect(made.code).toBe(0);
    expect(made.stdout).not.toContain(given);
    expect(made.stderr).toBe("");
    expect(await signInStatus(app.baseURL, { email: DEMO_EMAIL, password: given })).toBe(200);
  });
});
