// The image's `demo` command (docs/releases.md, "Trying Gousset with invented data"): makes the
// demonstration user, `demo@example.com`, filled with the invented data of `packages/fixture`, so
// that someone who installs Gousset can try it before importing their own statements. Run on the
// server by whoever runs the installation, through the image's entry point, which reads the
// database password from its secret:
//
//   docker compose exec web gousset demo [password]
//
// It logs in as DATABASE_URL names, and the app's role is derived from it, as the app does: the
// user's rows are written as the app writes them. It prints the password once when it drew it, and
// nothing else secret: never the URL, never a database error, which may quote it. Bundled into one
// file by `pnpm build`, with the fixture's code: no development dependency at run time.
import { createDb } from "@gousset/db";
import { Effect } from "effect";

import { DEMO_EMAIL, createDemoUser } from "./demo-user";
import { PASSWORD_LENGTH } from "./password";

const USAGE = "usage: demo [password]\n";

const url = process.env.DATABASE_URL;
const [given, ...rest] = process.argv.slice(2);

if (!url) {
  process.stderr.write("demo: DATABASE_URL is not set (or DATABASE_URL_FILE names no file).\n");
  process.exit(1);
}

if (rest.length > 0 || given === "") {
  process.stderr.write(USAGE);
  process.exit(1);
}

if (
  given !== undefined &&
  (given.length < PASSWORD_LENGTH.min || given.length > PASSWORD_LENGTH.max)
) {
  process.stderr.write(
    `demo: the password must have ${PASSWORD_LENGTH.min} to ${PASSWORD_LENGTH.max} characters.\n`,
  );
  process.exit(1);
}

const database = createDb({ DATABASE_URL: url });
const today = new Date().toISOString().slice(0, 10);

/** What the command says, and on which stream: a password on the standard output alone. */
type Outcome = { succeeded: boolean; text: string };

const outcome = await Effect.runPromise(
  createDemoUser(database, today, given).pipe(
    Effect.map((made): Outcome => {
      if (made.status === "untouched") {
        return {
          succeeded: true,
          text: `demo: ${DEMO_EMAIL} already exists with data; nothing was changed.\n`,
        };
      }

      if (made.status === "filled") {
        return {
          succeeded: true,
          text: `demo: ${DEMO_EMAIL} existed without data: it now has the invented data. Its password is unchanged.\n`,
        };
      }

      return {
        succeeded: true,
        text: [
          `demo: ${DEMO_EMAIL} is ready, with the invented accounts and the last six months.`,
          ...(made.password === undefined
            ? ["It signs in with the password you gave."]
            : [
                "It signs in with this password, shown once and kept nowhere:",
                "",
                `  ${made.password}`,
              ]),
          "",
        ].join("\n"),
      };
    }),
    Effect.catchTag("DemoUserFailed", () =>
      Effect.succeed<Outcome>({
        succeeded: false,
        text: "demo: the database could not be read or written; what was begun was taken back. Check that the database is up, that its migrations ran and that DATABASE_URL names its owner.\n",
      }),
    ),
  ),
);

try {
  (outcome.succeeded ? process.stdout : process.stderr).write(outcome.text);
  process.exitCode = outcome.succeeded ? 0 : 1;
} finally {
  await database.$client.end();
}
