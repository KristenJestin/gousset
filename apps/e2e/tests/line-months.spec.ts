import { LANGUAGE_COOKIE } from "@gousset/core";
import { account, statementLine } from "@gousset/db/schema/ledger";
import type { Page } from "@playwright/test";
import { sql } from "drizzle-orm";
import { Schema } from "effect";

import type { TestUser } from "../src/auth";
import { addUser, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #456, "How to verify": a list of lines says where each month starts, the month's name alone
// in the current year, with its year in another. Ombeline has the issue's five lines, seen on
// 2026-03-15; Anselme has 300, one every third day back, to scroll through. Both are the file's own
// users (`personOfItsOwn`); every name and amount is invented.

/** Ombeline's lines, newest first, as the lists order them. */
const LINES = [
  { bookedOn: "2026-03-02", label: "CB CORNER BAKERY" },
  { bookedOn: "2026-02-27", label: "CB HARBOR GROCER" },
  { bookedOn: "2026-02-03", label: "PRLV NIMBUS STREAMING" },
  { bookedOn: "2026-01-30", label: "CB RIVERSIDE BOOKSHOP" },
  { bookedOn: "2025-12-31", label: "CB LANTERN CAFE" },
] as const;

const ISSUE_DAY = "2026-03-15";

/** The separators the issue's lines have, and the line each is over; the third line has none. */
const SEPARATORS = {
  en: ["March", "February", "January", "December 2025"],
  fr: ["mars", "février", "janvier", "décembre 2025"],
} as const;

const OVER = [LINES[0], LINES[1], LINES[3], LINES[4]].map((line) => line.label);

/** The folds of the same lines on the account's page (#509): each month with its year. */
const FOLDS = {
  en: [/^March 2026/u, /^February 2026/u, /^January 2026/u, /^2025/u],
  fr: [/^mars 2026/u, /^février 2026/u, /^janvier 2026/u, /^2025/u],
} as const;

const SCROLL_DAY = "2026-11-15";

/** Anselme's newest line; line `i` is booked three days times `i` before it. */
const NEWEST = "2026-11-10";

/** More than one page of 200, over thirty months. */
const SCROLLED = 300;

const ROW_HEIGHT = 48;

const MONTH_HEIGHT = 32;

let data: ReturnType<typeof openUserData>;
let ombeline: TestUser;
let anselme: TestUser;
let accountId = "";

async function accountOf(owner: string, name: string): Promise<string> {
  return data.asUser(owner, async (each) => {
    const [created] = await each
      .insert(account)
      .values({ userId: owner, name, kind: "current", currency: "EUR" })
      .returning({ id: account.id });

    if (created === undefined) {
      throw new Error("The account was not created.");
    }

    return created.id;
  });
}

test.beforeAll(async ({ app, user }) => {
  data = openUserData(app.database);
  ombeline = await addUser(app.baseURL, user, personOfItsOwn("ombeline"));
  anselme = await addUser(app.baseURL, user, personOfItsOwn("anselme"));

  const first = await data.ownerOf(ombeline.email);

  accountId = await accountOf(first, "Daily spending");

  await data.asUser(first, (each) =>
    each.insert(statementLine).values(
      LINES.map((line, index) => ({
        userId: first,
        accountId,
        source: "manual" as const,
        bookedOn: line.bookedOn,
        amountMinor: -(500 + index),
        label: line.label,
      })),
    ),
  );

  const second = await data.ownerOf(anselme.email);
  const scrolled = await accountOf(second, "Daily spending");

  await data.asUser(second, (each) =>
    each.execute(sql`
      insert into statement_line (user_id, account_id, source, booked_on, amount_minor, label)
      select ${second}, ${scrolled}::uuid, 'manual', ${NEWEST}::date - i * 3, -(500 + i),
        'CB CORNER SHOP ' || lpad(i::text, 3, '0')
      from generate_series(0, ${SCROLLED - 1}) as i`),
  );
});

test.afterAll(async () => {
  await data.close();
});

/** The page, signed in as `person` on `day`, in `language`. */
async function signedIn(
  page: Page,
  baseURL: string,
  person: TestUser,
  day: string,
  language: "en" | "fr",
): Promise<void> {
  const chosen = { name: LANGUAGE_COOKIE, value: language, url: baseURL };

  await page.context().addCookies([...person.cookies, chosen]);
  await fixDay(page, day);
}

const separators = (page: Page) => page.locator('[data-slot="month-separator"]');

const operationRow = (page: Page, label: string) =>
  page.locator('[data-slot="operation-row"]').filter({ hasText: label });

/** The four separators, each over its month's first line, and none over the third. */
async function expectSeparators(
  page: Page,
  line: (page: Page, label: string) => ReturnType<typeof operationRow>,
  months: ReadonlyArray<string>,
): Promise<void> {
  await expect(separators(page)).toHaveText([...months]);

  for (const [index, label] of OVER.entries()) {
    await expect(line(page, label).locator('[data-slot="month-separator"]')).toHaveText(
      months[index] ?? "",
    );
  }

  await expect(line(page, LINES[2].label).locator('[data-slot="month-separator"]')).toHaveCount(0);
}

test("the issue's invented lines show the four separators, in English and in French", async ({
  page,
  app,
}) => {
  for (const language of ["en", "fr"] as const) {
    await signedIn(page, app.baseURL, ombeline, ISSUE_DAY, language);

    // In the server's markup, before any script: the month's name as the language writes it.
    const markup = await (await page.request.get("/operations")).text();

    for (const month of SEPARATORS[language]) {
      expect(markup).toMatch(new RegExp(`data-slot="month-separator"[^>]*>${month}<`));
    }

    await visit(page, "/operations");
    await expectSeparators(page, operationRow, SEPARATORS[language]);

    // An account's lines (#509, decision 10): folded by month, each fold its month with its year,
    // the latest open, the year before in one fold.
    await visit(page, `/accounts/${accountId}`);
    await expect(page.locator('[data-slot="account-month"] h3')).toHaveText([...FOLDS[language]]);
  }
});

/** The month line `i` of Anselme's is booked in, worded as its separator words it. */
function monthOf(index: number): string {
  const day = new Date(`${NEWEST}T00:00:00Z`);

  day.setUTCDate(day.getUTCDate() - index * 3);

  return new Intl.DateTimeFormat("en", {
    month: "long",
    year: day.getUTCFullYear() === 2026 ? undefined : "numeric",
    timeZone: "UTC",
  }).format(day);
}

/** Where each of Anselme's rows belongs: its separator if it starts a month, its top, its height. */
function expectedRows() {
  let top = 0;

  return Array.from({ length: SCROLLED }, (_, index) => {
    const month = index === 0 || monthOf(index) !== monthOf(index - 1) ? monthOf(index) : "";
    const height = month === "" ? ROW_HEIGHT : ROW_HEIGHT + MONTH_HEIGHT;
    const row = { position: index + 1, month, top, height };

    top += height;

    return row;
  });
}

const Drawn = Schema.Struct({
  scrollTop: Schema.Number,
  rows: Schema.Array(
    Schema.Struct({
      position: Schema.Number,
      month: Schema.String,
      top: Schema.Number,
      height: Schema.Number,
    }),
  ),
});

/** The list scrolled to `target`: where it is, and the rows in the page, as drawn. */
async function drawnAt(page: Page, target: number) {
  return Schema.decodeUnknownSync(Drawn)(
    await page.evaluate(`(() => {
      const scroller = document.querySelector('[data-slot="operations-scroller"]');

      scroller.scrollTop = ${String(target)};

      const start = scroller.querySelector("ul").getBoundingClientRect().top;

      return {
        scrollTop: Math.round(scroller.scrollTop),
        rows: [...scroller.querySelectorAll('[data-slot="operation-row"]')].map((row) => {
          const box = row.getBoundingClientRect();

          return {
            position: Number(row.getAttribute("aria-posinset")),
            month: row.querySelector('[data-slot="month-separator"]')?.textContent ?? "",
            top: Math.round(box.top - start),
            height: Math.round(box.height),
          };
        }),
      };
    })()`),
  );
}

test("scrolling a list of several months keeps each separator over its month's first line", async ({
  page,
  app,
}) => {
  await signedIn(page, app.baseURL, anselme, SCROLL_DAY, "en");
  await visit(page, "/operations");
  await expect(page.locator('[data-slot="operation-row"][style*="top"]').first()).toBeAttached();

  const expected = expectedRows();
  const total = expected.reduce((sum, row) => sum + row.height, 0);

  const shown = await page
    .locator('[data-slot="operations-scroller"]')
    .evaluate((scroller) => scroller.clientHeight);

  const end = total - shown;
  const down = Array.from({ length: Math.ceil(end / 400) + 1 }, (_, step) => step * 400);
  // Down to the last line, the next page read on the way, then back to the top.
  const targets = [...down, ...down.toReversed()].map((target) => Math.min(target, end));

  for (const target of targets) {
    await expect
      .poll(async () => {
        const drawn = await drawnAt(page, target);
        const tops = drawn.rows.map((row) => row.top);
        const bottoms = drawn.rows.map((row) => row.top + row.height);

        return {
          scrollTop: drawn.scrollTop,
          // The rows in the page fill what the list shows.
          filled: Math.min(...tops) <= target && Math.max(...bottoms) >= target + shown,
          // Any row not where its line belongs, or with another separator than its own.
          wrong: drawn.rows.filter((row) => {
            const own = expected[row.position - 1];

            return (
              own === undefined ||
              row.month !== own.month ||
              row.height !== own.height ||
              Math.abs(row.top - own.top) > 1
            );
          }),
        };
      })
      .toEqual({ scrollTop: target, filled: true, wrong: [] });
  }
});
