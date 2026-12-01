import type { Locator, Page } from "@playwright/test";
import { attachSubject, createSubject } from "@gousset/core";
import { entryPart, statementLine } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import { eq } from "drizzle-orm";
import { Effect, Schema } from "effect";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { addUser, animationsDone, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #300's screens: a subject that groups others reads as a group, in the tree and on its page,
// which leads with its subjects within and what each cost in the period; a subject with nothing in
// the period says when its last expense was. The issue's invented subjects: "Vehicles" holds "Van"
// (bought in 2024) and "Old hatchback" (sold in 2022). Each test has a user of its own. Every name,
// label and amount here is invented.

const TODAY = "2026-12-01";

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(async ({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** A user of the test's own, and its owner id for the rows made beside the pages. */
async function personFor(
  app: { baseURL: string },
  admin: TestUser,
  local: string,
): Promise<{ person: TestUser; owner: string }> {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(local));

  return { person, owner: await data.ownerOf(person.email) };
}

/** The page, signed in as `person`, on the fixed day, once its buttons work (#97). */
async function as(page: Page, person: TestUser, path: string) {
  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
  await visit(page, path);
  await expect(page.locator("button[data-hydrated]").first()).toBeAttached();
}

let files = 0;

/** Expenses imported as the app imports them, in an account of their own; their entries. */
async function expenses(
  owner: string,
  lines: ReadonlyArray<{ readonly day: string; readonly minor: number; readonly label: string }>,
): Promise<ReadonlyArray<string>> {
  files += 1;

  const accountId = await imports.createAccount(owner, `Account ${files}`);

  await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", {
      ...exampleStatement,
      lines: lines.map((line, index) => ({
        bookedOn: line.day,
        amountMinor: -line.minor,
        label: line.label,
        reference: `E2E-SUBJECT-GROUP-${files}-${index}`,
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

/**
 * The issue's subjects: Vehicles, holding Van (816 € in 2026, 68 € a month, and 500 € in 2024) and
 * Old hatchback (300 € in 2021, 150 € in June 2022, nothing since). Their ids.
 */
async function vehicles(owner: string) {
  const van = await expenses(owner, [
    { day: "2024-05-14", minor: 50_000, label: "CB VANWORKS 1405" },
    { day: "2026-03-14", minor: 43_200, label: "CB FUELSTOP 1403" },
    { day: "2026-06-02", minor: 26_400, label: "PRLV ROADCOVER INSURANCE" },
    { day: "2026-09-20", minor: 12_000, label: "CB TYREHOUSE 2009" },
  ]);

  const hatchback = await expenses(owner, [
    { day: "2021-04-10", minor: 30_000, label: "CB GARAGE LUMEN 1004" },
    { day: "2022-06-18", minor: 15_000, label: "CB GARAGE LUMEN 1806" },
  ]);

  const group = await subject(owner, "Vehicles", null);

  return {
    group,
    van: await subject(owner, "Van", group, van),
    hatchback: await subject(owner, "Old hatchback", group, hatchback),
  };
}

const tree = (page: Page) => page.getByRole("navigation", { name: "Your subjects" });

/** A subject's row in the tree, by its name. */
const treeRow = (page: Page, name: string) =>
  tree(page)
    .locator('[data-slot="subject-row"]')
    .filter({ has: page.getByText(name, { exact: true }) });

const block = (page: Page, title: string) => page.getByRole("region", { name: title });

const heading = (page: Page) => page.locator('[data-slot="subject-heading"]');

/** A subject's row in its group's block, by its name. */
const groupRow = (within: Locator, name: string) =>
  within.getByRole("link").filter({ hasText: name });

/** The names of the page's blocks, in their order. */
const labelsOf = (regions: ReadonlyArray<Element>) =>
  regions.map((region) => region.getAttribute("aria-label"));

/** Chooses `option` in the select `name` of `within`. */
async function choose(page: Page, within: Locator, name: string, option: string) {
  await within.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test('"Vehicles" is shown as a group with Van and Old hatchback and their costs; "Old hatchback" shows its last expense\'s month', async ({
  page,
  app,
  user,
}) => {
  const { person, owner } = await personFor(app, user, "subject-group");
  const { group, van, hatchback } = await vehicles(owner);

  await as(page, person, `/subjects/${group}`);

  // The tree: the group says it is one and that its figure is its subjects' together; the subject
  // with nothing this year says when its last expense was, never "no expense".
  await expect(treeRow(page, "Vehicles")).toHaveAttribute("data-group", "");
  await expect(treeRow(page, "Vehicles")).toHaveAccessibleName(/group of 2/);
  await expect(treeRow(page, "Vehicles")).toContainText("€68/month in all");
  await expect(treeRow(page, "Van")).toContainText("€68/month");
  await expect(treeRow(page, "Van")).not.toHaveAttribute("data-group");
  await expect(treeRow(page, "Old hatchback")).toContainText("last Jun 2022");
  await expect(treeRow(page, "Old hatchback")).not.toContainText("no expense");

  // Its page: what it is, then its subjects within and what each cost in 2026, before by category.
  await expect(heading(page)).toContainText("group of 2");

  const within = block(page, "In this group");

  await expect(groupRow(within, "Van")).toContainText("€816");
  await expect(groupRow(within, "Old hatchback")).toContainText(
    "nothing in 2026 · last expense Jun 2022",
  );
  await expect(groupRow(within, "Old hatchback")).toContainText("€0");
  await expect(block(page, "Figures")).toContainText("€816");

  const blocks = await page.getByRole("region").evaluateAll(labelsOf);

  expect(blocks.indexOf("In this group")).toBeGreaterThan(-1);
  expect(blocks.indexOf("In this group")).toBeLessThan(blocks.indexOf("By category"));
  expect(blocks).not.toContain("Inside it");

  // Each subject within leads to its own page.
  await groupRow(within, "Van").click();
  await expect(page).toHaveURL(new RegExp(`/subjects/${van}`));
  await expect(heading(page)).not.toContainText("group of");
  await expect(block(page, "In this group")).toHaveCount(0);

  // Old hatchback's page in 2026 says when it last cost, and its year still reads it.
  await treeRow(page, "Old hatchback").click();
  await expect(page).toHaveURL(new RegExp(`/subjects/${hatchback}`));
  await expect(block(page, "Figures")).toContainText("nothing in 2026 · last expense Jun 2022");

  await choose(page, heading(page), "Period", "2022");
  await expect(block(page, "Figures")).toContainText("€150");
  await expect(block(page, "Figures")).not.toContainText("last expense");
});

test("the group's page and its tree, at 1440 px and at 390 px, light", async ({
  page,
  app,
  user,
}, testInfo) => {
  const { person, owner } = await personFor(app, user, "subject-group-screens");
  const { group } = await vehicles(owner);

  for (const size of [
    { name: "desktop", width: 1440, height: 900 },
    { name: "phone", width: 390, height: 844 },
  ]) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.emulateMedia({ colorScheme: "light" });
    await as(page, person, `/subjects/${group}`);
    await expect(groupRow(block(page, "In this group"), "Van")).toContainText("€816");

    // Kept as CI artifacts (`screens`), the pull request's pictures.
    await page.screenshot({
      path: testInfo.outputPath("screens", `subject-group-${size.name}-light.png`),
      fullPage: true,
    });
  }
});

/** The width of Old hatchback's bar in its group's block, as drawn; "none" without one. */
const HATCHBACK_BAR = `() => {
  const row = [...document.querySelectorAll('[data-slot="subject-group-row"]')].find((each) =>
    (each.textContent ?? "").includes("Old hatchback"),
  );
  const fill = row?.querySelector('[data-slot="subject-group-fill"]');

  return fill === null || fill === undefined ? "none" : fill.getAttribute("width") ?? "none";
}`;

/** Reads `reader` at every frame until `stop`; what it read, in order. */
async function sample(page: Page, reader: string) {
  await page.evaluate(`(() => {
    window.__e2eFrames = [];
    window.__e2eStop = false;
    const read = ${reader};
    const tick = () => {
      window.__e2eFrames.push(read());

      if (!window.__e2eStop) {
        requestAnimationFrame(tick);
      }
    };

    requestAnimationFrame(tick);
  })()`);

  return {
    stop: async () => {
      await page.evaluate("window.__e2eStop = true");

      return Schema.decodeUnknownSync(Schema.Array(Schema.String))(
        await page.evaluate("window.__e2eFrames"),
      );
    },
  };
}

for (const reduced of [false, true]) {
  const how = reduced ? "cut under reduced motion" : "in full";

  test(`motion: a group's bars move to the period chosen; ${how}`, async ({ page, app, user }) => {
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });

    const { person, owner } = await personFor(app, user, `subject-group-motion-${String(reduced)}`);
    const { group } = await vehicles(owner);

    await as(page, person, `/subjects/${group}`);
    await expect(page.locator("html")).toHaveAttribute("data-motion", reduced ? "reduced" : "full");

    const within = block(page, "In this group");

    await expect(groupRow(within, "Van")).toContainText("€816");
    await animationsDone(page);

    // In 2026 the hatchback's bar is empty; all time it holds 450 € of the group's 1,766 €.
    const bars = await sample(page, HATCHBACK_BAR);

    await choose(page, heading(page), "Period", "All time");
    await expect(groupRow(within, "Old hatchback")).toContainText("€450");
    await animationsDone(page);

    const widths = [...new Set((await bars.stop()).filter((width) => width !== "none"))];
    const between = widths.slice(1, -1);

    expect(widths.at(-1)).not.toBe(widths.at(0));

    if (reduced) {
      expect(between).toEqual([]);
    } else {
      expect(between.length).toBeGreaterThan(1);
    }
  });
}
