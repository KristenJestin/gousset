import { exampleStatement } from "@gousset/fixture";
import type { Statement } from "@gousset/fixture";
import type { Page } from "@playwright/test";
import { Schema } from "effect";

import type { TestUser } from "../src/auth";
import type { WorkerEnvironment } from "../src/app-server";
import { importsOn, statementFile } from "../src/imports";
import {
  addUser,
  animationsDone,
  expect,
  fixDay,
  fullMotion,
  personOfItsOwn,
  test,
  visit,
} from "../src/test";
import { openUserData } from "../src/user-data";

// Reviewing the first line of a month (#456, docs/design.md "Motion"), filmed: only the `motion-*`
// projects run this file. The separator stays still, the accepted line alone folds under it and the
// next slides up; a month of another year does the same; under reduced motion nothing moves. Each
// test has a user of its own, with six invented lines to review.

const TODAY = "2026-11-15";

const line = (bookedOn: string, amountMinor: number, label: string) => ({
  bookedOn,
  amountMinor,
  label,
});

/** The first two lines of each month, newest first: the one accepted and the one below it. */
const MONTHS = [
  {
    month: "October",
    first: line("2026-10-22", -2999, "PRLV CITYGYM MEMBERSHIP"),
    second: line("2026-10-20", -1899, "PRLV NIMBUS STREAMING"),
    people: ["perrine", "amaury"],
  },
  {
    month: "December 2025",
    first: line("2025-12-22", -2450, "CB RIVERSIDE BOOKSHOP 2212"),
    second: line("2025-12-18", -640, "CB CORNER BAKERY 1812"),
    people: ["ysolde", "fabrice"],
  },
] as const;

const THIRDS = [
  line("2026-10-09", -4320, "CB HARBOR GROCER 0910"),
  line("2025-12-09", -1150, "CB LANTERN CAFE 0912"),
];

const LINES = [...MONTHS.flatMap(({ first, second }) => [first, second]), ...THIRDS];

/** A row's height with its month's separator, and its separator's alone, its border left out. */
const WITH_SEPARATOR = 79;
const SEPARATOR_ALONE = 31;

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** The review of a user of the test's own, signed in on `page`, once the list is placed. */
async function openReview(page: Page, app: WorkerEnvironment, admin: TestUser, name: string) {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(name));
  const owner = await data.ownerOf(person.email);
  const imports = importsOn(data);
  const accountId = await imports.createAccount(owner, "Review current");

  const statement: Statement = {
    ...exampleStatement,
    lines: LINES.map((each, index) => ({ ...each, reference: `${name}-${index + 1}` })),
  };

  const imported = await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", statement, `${name}.ofx`),
  );

  expect(imported.status).toBe("done");

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
  await visit(page, "/operations?review=true");
  await expect(page.locator('[data-slot="operations-count"]')).toHaveText("6 lines");
  await expect(page.locator('[data-slot="operation-row"][style*="top"]').first()).toBeAttached();
  await page.waitForLoadState("networkidle");
}

const row = (page: Page, label: string) =>
  page
    .getByRole("list", { name: "Operations" })
    .getByRole("listitem")
    .filter({ has: page.getByText(label, { exact: true }) });

const Frame = Schema.Struct({
  /** Where the month's separators are drawn, from the list's top. */
  separators: Schema.Array(Schema.Number),
  /** The accepted row's height, its border left out; none once it is gone. */
  height: Schema.NullOr(Schema.Number),
  /** How far the accepted row covers the next row's line. */
  covered: Schema.Number,
});

/** The list as drawn now, around the accepted line and the next. */
async function frameOf(page: Page, month: string, accepted: string, next: string) {
  return Schema.decodeUnknownSync(Frame)(
    await page.evaluate(`(() => {
      const scroller = document.querySelector('[data-slot="operations-scroller"]');
      const top = scroller.getBoundingClientRect().top;
      const rows = [...scroller.querySelectorAll('[data-slot="operation-row"]')];
      const of = (label) =>
        rows.find((row) =>
          [...row.querySelectorAll("span")].some((span) => span.textContent === label),
        );
      const leaving = of(${JSON.stringify(accepted)});
      // The row's own box under its separator: its button is the day alone (#415).
      const line = of(${JSON.stringify(next)})?.lastElementChild;
      const separators = [...scroller.querySelectorAll('[data-slot="month-separator"]')]
        .filter(
          (each) =>
            each.textContent === ${JSON.stringify(month)} &&
            getComputedStyle(each).visibility === "visible" &&
            each.getBoundingClientRect().height > 0,
        )
        .map((each) => Math.round(each.getBoundingClientRect().top - top));

      return {
        separators,
        height: leaving === undefined ? null : leaving.clientHeight,
        covered:
          leaving === undefined || line === null || line === undefined
            ? 0
            : leaving.getBoundingClientRect().bottom - line.getBoundingClientRect().top,
      };
    })()`),
  );
}

/** One frame of the page's clock, and frames enough for a fold of 200 ms, and to spare. */
const FRAME_MS = 16;
const FOLD_FRAMES = 40;

for (const { month, first, second, people } of MONTHS) {
  for (const [reduced, name] of [
    [false, people[0]],
    [true, people[1]],
  ] as const) {
    const how = reduced
      ? "under reduced motion, nothing moves"
      : "the line alone folds, its month's separator staying still";

    test(`motion: accepting the first line of ${month}: ${how}`, async ({ page, app, user }) => {
      if (reduced) {
        await page.emulateMedia({ reducedMotion: "reduce" });
      } else {
        await fullMotion(page);
      }

      await openReview(page, app, user, name);
      await row(page, first.label).getByRole("button").click();

      const accept = page.getByRole("button", { name: `Accept the proposal for ${first.label}` });

      await expect(accept).toBeVisible();
      await animationsDone(page);

      const read = () => frameOf(page, month, first.label, second.label);
      const before = await read();

      expect(before.height).toBe(WITH_SEPARATOR);
      expect(before.separators).toHaveLength(1);

      const frames: Array<typeof Frame.Type> = [];

      // The clock moved a frame at a time, so that every frame of the fold is run and read, however
      // slow the machine (#338).
      await page.clock.pauseAt(new Date(`${TODAY}T12:00:00Z`));

      try {
        await accept.click();
        await expect(
          page.locator('[data-slot="operation-row"][aria-setsize="5"]').first(),
        ).toBeAttached();

        for (let frame = 0; frame < FOLD_FRAMES; frame += 1) {
          await page.clock.runFor(FRAME_MS);
          frames.push(await read());

          if (frames.at(-1)?.height === null) {
            break;
          }
        }
      } finally {
        await page.clock.resume();
      }

      await expect(row(page, first.label)).toHaveCount(0);
      await animationsDone(page);

      // The next line has the separator now, where it was.
      await expect(row(page, second.label).locator('[data-slot="month-separator"]')).toHaveText(
        month,
      );

      const after = await read();
      const seen = [...frames, after];

      // One separator at every frame, never two nor none, and still.
      expect(seen.filter((frame) => frame.separators.length !== 1)).toEqual([]);

      const tops = seen.flatMap((frame) => frame.separators);

      expect(Math.max(...tops, ...before.separators)).toBeLessThanOrEqual(
        Math.min(...tops, ...before.separators) + 1,
      );

      const heights = frames.flatMap((frame) => (frame.height === null ? [] : [frame.height]));

      const folding = heights.filter(
        (height) => height > SEPARATOR_ALONE && height < WITH_SEPARATOR,
      );

      // On its way out, its height only goes down, never under its separator's.
      expect(heights).toEqual(heights.toSorted((a, b) => b - a));
      expect(heights.filter((height) => height < SEPARATOR_ALONE)).toEqual([]);

      if (reduced) {
        expect(folding).toEqual([]);
      } else {
        // Frames drawn on its way, covering nothing of the line under it.
        expect(folding.length).toBeGreaterThan(0);
        expect(Math.max(...frames.map((frame) => frame.covered))).toBeLessThanOrEqual(1);
      }
    });
  }
}
