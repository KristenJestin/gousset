import { account, statementImport } from "@gousset/db/schema/ledger";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

import type { WorkerEnvironment } from "./app-server";
import type { TestUser } from "./auth";
import { addUser, personOfItsOwn } from "./auth";
import { fixDay } from "./clock";
import { visit } from "./accessibility";
import type { openUserData } from "./user-data";

// A user who has imported for two years (#510), as the 1.0 import screen's panel draws Morgan
// (`docs/prototypes/1.0/03-import.html`), read on Monday 2026-12-07: a file waiting for its
// account, December's files, three earlier months and the rest before them, and accounts imported
// to several days. Every name and count is invented; the imports' rows are written as an import
// leaves them, oldest first, so that their ids keep their order.

export const IMPORT_TODAY = "2026-12-07";

type Kind = "current" | "card" | "savings" | "loan" | "benefit";

/** The accounts: kept by their lines unless kept by their balance; one closed this month. */
const ACCOUNTS: ReadonlyArray<{
  readonly name: string;
  readonly kind: Kind;
  readonly mode: "lines" | "balance";
  readonly closedOn?: string;
}> = [
  { name: "Current account", kind: "current", mode: "lines" },
  { name: "Deferred card", kind: "card", mode: "lines" },
  { name: "Livret A", kind: "savings", mode: "lines" },
  { name: "Mortgage", kind: "loan", mode: "balance" },
  { name: "MealCard", kind: "benefit", mode: "balance" },
  { name: "Old savings", kind: "savings", mode: "lines", closedOn: "2026-12-05" },
];

type Done = {
  readonly file: string;
  readonly account: string;
  readonly from: string;
  readonly to: string;
  readonly added: number;
  readonly known: number;
  readonly held?: number;
  /** When it was imported, in the run's time zone (`Europe/Paris`). */
  readonly at: string;
};

const done = (
  file: string,
  account: string,
  to: string,
  added: number,
  known: number,
  at: string,
): Done => ({ file, account, from: `${to.slice(0, 7)}-01`, to, added, known, at });

/** The months before September 2026: one file a month, from January 2025 to August 2026. */
const EARLIER: ReadonlyArray<Done> = Array.from({ length: 20 }, (_, index) => {
  const month = new Date(Date.UTC(2025, index, 1)).toISOString().slice(0, 7);

  return done(
    `riverside-current-${month}.ofx`,
    "Current account",
    `${month}-28`,
    10,
    0,
    `${month}-28T10:00:00+01:00`,
  );
});

const MONTH = (month: string, count: number, added: number): ReadonlyArray<Done> =>
  Array.from({ length: count }, (_, index) =>
    done(
      `riverside-card-${month}-${String(index + 1).padStart(2, "0")}.qif`,
      "Deferred card",
      `${month}-${String(index + 20).padStart(2, "0")}`,
      added,
      2,
      `${month}-${String(index + 20).padStart(2, "0")}T10:00:00+01:00`,
    ),
  );

/** Oldest first: September, October and November folded, then December's three files. */
export const IMPORTED: ReadonlyArray<Done> = [
  ...EARLIER,
  ...MONTH("2026-09", 5, 11),
  ...MONTH("2026-10", 5, 12),
  ...MONTH("2026-11", 5, 10),
  done("livret-a-2026-11.ofx", "Livret A", "2026-11-30", 8, 0, "2026-11-30T18:00:00+01:00"),
  done(
    "old-savings-2026-12-05.ofx",
    "Old savings",
    "2026-12-05",
    1,
    3,
    "2026-12-05T09:00:00+01:00",
  ),
  done(
    "riverside-card-2026-12-06.qif",
    "Deferred card",
    "2026-12-06",
    5,
    38,
    "2026-12-06T09:00:00+01:00",
  ),
  {
    ...done(
      "riverside-current-2026-12-07.ofx",
      "Current account",
      "2026-12-07",
      3,
      41,
      "2026-12-07T09:00:00+01:00",
    ),
    held: 1,
  },
];

/** The file waiting for its account: it names none. */
export const WAITING_FILE = "northbank-export-2026-12-07.ofx";

/** Writes the accounts and the imports of a user of the test's own; signs them in on Dec 7. */
export async function seedImports(
  page: Page,
  app: WorkerEnvironment,
  admin: TestUser,
  data: ReturnType<typeof openUserData>,
  name: string,
  { history = true }: { readonly history?: boolean } = {},
) {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(name));
  const owner = await data.ownerOf(person.email);

  const ids = await data.asUser(owner, async (transaction) => {
    const made = await transaction
      .insert(account)
      .values(
        ACCOUNTS.map((each) => ({
          userId: owner,
          name: each.name,
          kind: each.kind,
          mode: each.mode,
          currency: "EUR",
          closedOn: each.closedOn ?? null,
        })),
      )
      .returning({ id: account.id, name: account.name });

    return new Map(made.map((each) => [each.name, each.id]));
  });

  if (history) {
    await data.asUser(owner, async (transaction) => {
      // One at a time, oldest first: an import's id is ordered by its creation.
      for (const [index, each] of IMPORTED.entries()) {
        await transaction.insert(statementImport).values({
          userId: owner,
          accountId: ids.get(each.account) ?? null,
          fileName: each.file,
          fileSha256: `${name}-${String(index).padStart(4, "0")}`,
          format: each.file.endsWith(".qif") ? "qif" : "ofx",
          status: "done",
          periodFrom: each.from,
          periodTo: each.to,
          linesRead: each.added + each.known + (each.held ?? 0),
          linesAdded: each.added,
          linesDuplicate: each.known,
          linesHeld: each.held ?? 0,
          createdAt: new Date(each.at),
          finishedAt: new Date(each.at),
        });
      }

      await transaction.insert(statementImport).values({
        userId: owner,
        accountId: null,
        fileName: WAITING_FILE,
        fileSha256: `${name}-waiting`,
        format: "ofx",
        status: "waiting",
        createdAt: new Date("2026-12-07T09:30:00+01:00"),
      });
    });
  }

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, IMPORT_TODAY);
  await visit(page, "/import");
  await expect(page.getByRole("heading", { name: "Import", level: 1 })).toBeVisible();

  return { owner, ids };
}
