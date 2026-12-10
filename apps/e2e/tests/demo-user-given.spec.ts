import { signInStatus } from "../src/auth";
import { createDemoUser, DEMO_EMAIL } from "../src/demo-user";
import { expect, test } from "../src/test";

// The scenarios of issue #563 with a password given to the command: a short one is refused and
// nothing is made; the one given signs in and is never printed. The demonstration user's address is
// fixed, so this file runs in a worker of its own, apart from `demo-user.spec.ts`, which lets the
// command draw the password; its tests one after the other.
test.use({ appEnvironment: { GOUSSET_E2E_WORKER: "demo-user-given" } });

test.describe.configure({ mode: "serial" });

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
