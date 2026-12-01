import type { Locator, Page } from "@playwright/test";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";

import type { TestUser } from "../src/auth";
import { detailAtRest, lineDetail, sheetGone } from "../src/frame";
import { importsOn, statementFile } from "../src/imports";
import { closeBlock, openBlock } from "../src/review";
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

// Issues #207 and #213, web half, "How to verify": one purchase refunded in several lines. Every
// line coming back that may refund the purchase is proposed, and the proposal opened on one of
// them shows the others proposed with it, checked, as refunds of the same purchase; one
// confirmation links them all, one left out stays apart. The review lists such a group once. Each
// test has a user of its own, whose October holds a purchase and the lines coming back from it,
// imported as the import job runs them. Every amount and label is invented. The MCP half is
// several-refunds-mcp.spec.ts.

const TODAY = "2026-11-15";
const OCTOBER = "/?month=2026-10";

type Line = Omit<StatementLine, "reference">;

/** #207: a €90 purchase on the 3rd, then €30 and €30 back on the 4th (two items of three). */
const PIXELPLAY = "CARD PIXELPLAY STORE";

const PIXELPLAY_LINES = [
  { bookedOn: "2026-10-03", amountMinor: -9000, label: PIXELPLAY },
  { bookedOn: "2026-10-04", amountMinor: 3000, label: PIXELPLAY },
  { bookedOn: "2026-10-04", amountMinor: 3000, label: PIXELPLAY },
];

/** The other €30 back, as its checkbox names it in the proposal opened on either. */
const PIXELPLAY_OTHER = `Oct 4, ${PIXELPLAY}, €30.00`;

/** #213: three games at €19.99 bought on the 2nd, two of them refunded on the 3rd. */
const GAMESHOP = "CARD GAMESHOP";

const GAMESHOP_LINES = [
  { bookedOn: "2026-10-02", amountMinor: -5997, label: GAMESHOP },
  { bookedOn: "2026-10-03", amountMinor: 1999, label: GAMESHOP },
  { bookedOn: "2026-10-03", amountMinor: 1999, label: GAMESHOP },
];

const GAMESHOP_OTHER = `Oct 3, ${GAMESHOP}, €19.99`;

/** The card's button: it counts the checked lines, the opened one with them. */
const LINK_BOTH = "Link 2 refunds";
const LINK_ONE = "Link as a refund";

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** A user of the test's own, with these lines imported, signed in on the fixed day. */
async function withLines(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
  lines: ReadonlyArray<Line>,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, "Everyday account");

  const statement: Statement = {
    ...exampleStatement,
    lines: lines.map((line, index) => ({ ...line, reference: `${local}-${index + 1}` })),
  };

  const done = await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", statement, `${local}.ofx`),
  );

  expect(done.status).toBe("done");

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
}

const FLAG = '[data-slot="maybe-refund"]';

const rows = (page: Page) => page.getByRole("list", { name: "Operations" }).getByRole("listitem");

const flagged = (page: Page) => rows(page).filter({ has: page.locator(FLAG) });

/** The operations of the shop, its three lines, once the list places its rows itself. */
async function operations(page: Page, search: string) {
  await visit(page, `/operations?q=${search}`);
  await expect(page.locator('[data-slot="operation-row"][style*="top"]').first()).toBeAttached();
  await expect(rows(page)).toHaveCount(3);
}

/** Opens the `which`th line coming back, whose row says `amount`, and returns its detail. */
async function openRefund(page: Page, label: string, amount: string, which: number) {
  await rows(page).filter({ hasText: amount }).nth(which).getByRole("button").click();

  const detail = lineDetail(page, label);

  await expect(detail).toBeVisible();
  await detailAtRest(detail);

  return detail;
}

/** Closes the open detail, its exit over. */
async function closeDetail(page: Page) {
  await page.keyboard.press("Escape");
  await sheetGone(page);
}

/** The purchase proposed in a line's detail: its card, in the "Maybe a refund" section. */
const purchaseCard = (detail: Locator) =>
  detail.getByRole("region", { name: "Maybe a refund" }).locator('[data-slot="refund-proposal"]');

/** The lines coming back proposed together against the purchase, the opened one first. */
const refundsOfPurchase = (detail: Locator) =>
  purchaseCard(detail).getByRole("list", { name: "Refunds of this purchase" });

/** The proposal opened on one refund shows the other, checked, and what the purchase would cost. */
async function expectProposedTogether(detail: Locator, other: string, cost: string) {
  const together = refundsOfPurchase(detail);
  const opened = together.getByRole("checkbox", { name: "This line" });

  await expect(opened).toBeChecked();
  await expect(opened).toBeDisabled();
  await expect(together.getByRole("checkbox", { name: other })).toBeChecked();
  await expect(purchaseCard(detail)).toContainText(`It would then cost ${cost}`);
  await expect(purchaseCard(detail).getByRole("button", { name: LINK_BOTH })).toBeVisible();
}

/** Presses the card's link button, `button`, and confirms its question. */
async function confirmLink(page: Page, detail: Locator, button: string) {
  await purchaseCard(detail).getByRole("button", { name: button }).click();

  const question = page.getByRole("alertdialog", { name: `${button}?` });

  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Link", exact: true }).click();
  await expect(question).toHaveCount(0);
}

/** The line is one of the purchase's `refunds` refunds, which costs `net` once counted. */
async function expectExpense(detail: Locator, refunds: number, net: string) {
  const expense = detail.getByRole("region", { name: "One expense, counted once" });

  await expect(expense).toContainText("Refunds");
  // Its second list holds the refunds, under the payments.
  await expect(expense.getByRole("list").nth(1).getByRole("listitem")).toHaveCount(refunds);
  await expect(expense.locator('[data-slot="expense-net"]')).toContainText(net);
  await expect(detail.getByRole("region", { name: "Maybe a refund" })).toHaveCount(0);
}

test("opening either refund proposes both against the purchase; one confirmation links both; the purchase then costs 30.00", async ({
  page,
  app,
  user,
}) => {
  await withLines(page, app, user, "aurele", PIXELPLAY_LINES);
  await operations(page, "pixelplay");
  await expect(flagged(page)).toHaveCount(2);

  // Either line coming back proposes the purchase, with the other beside it.
  const first = await openRefund(page, PIXELPLAY, "30.00", 0);

  await expectProposedTogether(first, PIXELPLAY_OTHER, "€30.00");
  await closeDetail(page);

  const second = await openRefund(page, PIXELPLAY, "30.00", 1);

  await expectProposedTogether(second, PIXELPLAY_OTHER, "€30.00");

  // One confirmation links both: the purchase, its two refunds, a net cost of €30.
  await confirmLink(page, second, LINK_BOTH);
  await expectExpense(second, 2, "€30.00");
  await closeDetail(page);

  // Nothing is flagged any more, and the other refund opened shows the same expense.
  await expect(flagged(page)).toHaveCount(0);

  const other = await openRefund(page, PIXELPLAY, "30.00", 0);

  await expectExpense(other, 2, "€30.00");
});

test("import the three invented lines; both refunds are suggested; once both are linked the expense costs 19.99 EUR", async ({
  page,
  app,
  user,
}) => {
  await withLines(page, app, user, "bettina", GAMESHOP_LINES);
  await operations(page, "gameshop");

  // Both refunds are suggested: flagged, and each proposes the purchase with the other.
  await expect(flagged(page)).toHaveCount(2);

  const first = await openRefund(page, GAMESHOP, "19.99", 0);

  await expectProposedTogether(first, GAMESHOP_OTHER, "€19.99");
  await closeDetail(page);

  const second = await openRefund(page, GAMESHOP, "19.99", 1);

  await expectProposedTogether(second, GAMESHOP_OTHER, "€19.99");

  await confirmLink(page, second, LINK_BOTH);
  await expectExpense(second, 2, "€19.99");
  await closeDetail(page);
  await expect(flagged(page)).toHaveCount(0);
});

test("a refund left out stays apart", async ({ page, app, user }) => {
  await withLines(page, app, user, "clement", PIXELPLAY_LINES);
  await operations(page, "pixelplay");

  const detail = await openRefund(page, PIXELPLAY, "30.00", 0);

  await expectProposedTogether(detail, PIXELPLAY_OTHER, "€30.00");

  // Left out, the other no longer counts: one refund to link, as when it is alone.
  await refundsOfPurchase(detail).getByRole("checkbox", { name: PIXELPLAY_OTHER }).uncheck();
  await expect(purchaseCard(detail)).toContainText("It would then cost €60.00");
  await expect(purchaseCard(detail).getByRole("button", { name: LINK_BOTH })).toHaveCount(0);

  await confirmLink(page, detail, LINK_ONE);
  await expectExpense(detail, 1, "€60.00");
  await closeDetail(page);

  // The one left out is still proposed, alone, against the purchase that now costs €60.
  await expect(flagged(page)).toHaveCount(1);
  await flagged(page).getByRole("button").click();

  const apart = lineDetail(page, PIXELPLAY);

  await expect(apart).toBeVisible();
  await detailAtRest(apart);
  await expect(purchaseCard(apart)).toHaveCount(1);
  await expect(purchaseCard(apart)).toContainText("costs €60.00");
  await expect(refundsOfPurchase(apart)).toHaveCount(0);
  await expect(purchaseCard(apart).getByRole("button", { name: LINK_ONE })).toBeVisible();
});

/** What the group's one line says of the refund it stands for too. */
const REFUNDS_WITH = "with 1 other refund of this purchase";

/** The month's lines to review: the two refunds are one line, which says so, visibly. */
async function expectGroupToReview(page: Page) {
  await visit(page, OCTOBER);

  const toReview = await openBlock(page, "To review");
  const group = toReview.locator('[data-slot="review-line"]').filter({ has: page.locator(FLAG) });

  await expect(group).toHaveCount(1);
  await expect(group.locator('[data-slot="refunds-with"]')).toBeVisible();
  await expect(group.locator('[data-slot="refunds-with"]')).toContainText(REFUNDS_WITH);
  await closeBlock(page);
}

/**
 * The operations page's review mode: one row for both refunds, which says so, visibly (in the
 * category's column when there is one, under the label otherwise).
 */
async function expectGroupInReviewMode(page: Page) {
  await visit(page, "/operations?review=true");
  await expect(page.locator('[data-slot="operation-row"][style*="top"]').first()).toBeAttached();
  await page.waitForLoadState("networkidle");
  await expect(flagged(page)).toHaveCount(1);
  await expect(flagged(page).getByText(REFUNDS_WITH).filter({ visible: true })).toHaveCount(1);
}

test("the review lists the group once", async ({ page, app, user }) => {
  await withLines(page, app, user, "delphine", PIXELPLAY_LINES);
  await expectGroupToReview(page);
  await expectGroupInReviewMode(page);

  // Its proposal says the other is linked with it; accepted, it links both.
  await flagged(page).getByRole("button").click();

  const proposal = lineDetail(page, PIXELPLAY).locator('[data-slot="review-proposal"]');

  await expect(proposal).toContainText("The other refund proposed with it is linked too.");
  await proposal.getByRole("button", { name: `Accept the proposal for ${PIXELPLAY}` }).click();
  await expect(flagged(page)).toHaveCount(0);

  await operations(page, "pixelplay");
  await expect(flagged(page)).toHaveCount(0);

  const first = await openRefund(page, PIXELPLAY, "30.00", 0);

  await expectExpense(first, 2, "€30.00");
  await closeDetail(page);

  const second = await openRefund(page, PIXELPLAY, "30.00", 1);

  await expectExpense(second, 2, "€30.00");
});

test("the group's mention is visible on a phone", async ({ page, app, user }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await withLines(page, app, user, "fantine", PIXELPLAY_LINES);
  await expectGroupToReview(page);
  await expectGroupInReviewMode(page);
});

/** One frame of the purchase's card from the press on: what it says the purchase would cost. */
type CardFrame = {
  readonly at: number;
  readonly cost: string;
  readonly moving: ReadonlyArray<string>;
  readonly transforms: string;
};

/**
 * What an animation may change without moving anything: a colour, as a hover or a press fades it
 * (`getKeyframes`' names), and the keyframes' own fields.
 */
const STILL = [
  "offset",
  "computedOffset",
  "easing",
  "composite",
  "color",
  "backgroundColor",
  "borderColor",
  "borderTopColor",
  "borderRightColor",
  "borderBottomColor",
  "borderLeftColor",
  "outlineColor",
  "textDecorationColor",
  "fill",
  "stroke",
  "boxShadow",
];

/**
 * Presses `trigger` and reads `card` at every frame for 800 ms from the press: the cost it says,
 * every animation under way in it that changes more than a colour, and its elements' inline
 * transforms (Motion's layout animations, which the page does not list). The pressed checkbox's own
 * mark is left aside: it is `Checkbox`'s motion, in packages/ui, not the card's.
 */
async function framesOfPress(card: Locator, trigger: Locator) {
  const frames = card.evaluate(
    (element, { duration, still }) => {
      // Runs in the page: everything it needs is in its arguments.
      const kept = new Set(still);
      const inline = (each: Element) => (each instanceof HTMLElement ? each.style.transform : "");

      const read = (pressed: Element | null) => {
        const said = /It would then cost\s*(€[\d,.]*\d)/.exec(element.textContent ?? "");
        const cost = said?.[1] ?? "";

        const moving = element.getAnimations({ subtree: true }).flatMap((animation) => {
          const effect = animation.effect;

          if (!(effect instanceof KeyframeEffect) || animation.playState === "finished") {
            return [];
          }

          const target = effect.target;

          if (target !== null && pressed !== null && pressed.contains(target)) {
            return [];
          }

          const changed = effect
            .getKeyframes()
            .flatMap((keyframe) => Object.keys(keyframe))
            .filter((key) => !kept.has(key) && !key.startsWith("--tw-gradient"));

          return changed.length === 0
            ? []
            : [`${target?.localName ?? "?"}: ${[...new Set(changed)].join(",")}`];
        });

        const styled = [...element.querySelectorAll('[style*="transform"]')];
        const transforms = styled.map(inline).join(" | ");

        return { cost, moving, transforms };
      };

      return new Promise<Array<CardFrame>>((resolve) => {
        const seen: Array<CardFrame> = [];

        document.addEventListener(
          "pointerdown",
          (event) => {
            const target = event.target instanceof Element ? event.target : null;
            const pressed = target?.closest('[role="checkbox"]') ?? target;
            const start = performance.now();

            const sample = () => {
              const at = performance.now() - start;

              seen.push({ at, ...read(pressed) });

              if (at < duration) {
                requestAnimationFrame(sample);
              } else {
                resolve(seen);
              }
            };

            requestAnimationFrame(sample);
          },
          { once: true, capture: true },
        );
      });
    },
    { duration: 800, still: STILL },
  );

  await trigger.click();

  return frames;
}

/** Nothing moved in the card, and its cost went from `from` to `to` at once, never between. */
function expectAtOnce(frames: ReadonlyArray<CardFrame>, from: string, to: string) {
  const costs = frames.map((frame) => frame.cost);

  expect(frames.flatMap((frame) => frame.moving)).toEqual([]);
  expect(new Set(frames.map((frame) => frame.transforms)).size).toBeLessThanOrEqual(1);
  expect(costs.filter((cost) => cost !== from && cost !== to)).toEqual([]);
  expect(costs.slice(costs.indexOf(to))).not.toContain(from);
  expect(costs.at(-1)).toBe(to);
}

test("motion: leaving a refund out moves nothing in its card, the cost changing at once; the same under reduced motion", async ({
  page,
  app,
  user,
}) => {
  await fullMotion(page);
  await withLines(page, app, user, "eloise", PIXELPLAY_LINES);
  await operations(page, "pixelplay");

  const detail = await openRefund(page, PIXELPLAY, "30.00", 0);
  const other = refundsOfPurchase(detail).getByRole("checkbox", { name: PIXELPLAY_OTHER });

  await expectProposedTogether(detail, PIXELPLAY_OTHER, "€30.00");
  await animationsDone(page);

  // Full motion: the other left out, the cost is €60 from one frame to the next.
  expectAtOnce(await framesOfPress(purchaseCard(detail), other), "€30.00", "€60.00");
  await expect(other).not.toBeChecked();

  // Under reduced motion, the same gesture.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await other.check();
  await expect(purchaseCard(detail)).toContainText("It would then cost €30.00");
  await animationsDone(page);

  expectAtOnce(await framesOfPress(purchaseCard(detail), other), "€30.00", "€60.00");
  await expect(other).not.toBeChecked();
});
