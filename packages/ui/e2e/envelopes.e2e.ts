import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

const rules = (name: string) => `/iframe.html?id=accounts-enveloperules--${name}&viewMode=story`;

const fields = (name: string) => `/iframe.html?id=forms-envelopefields--${name}&viewMode=story`;

/** The cap's bar, in the cap's row. */
const CAP_FILL = '[data-slot="envelope-cap"] [data-slot="envelope-bar-fill"]';

/**
 * Presses "Show again", which draws the PEA's block anew, and from that press reads its cap's bar
 * `width` at every frame for half a second, while there is a bar. Returns the values seen.
 */
async function capWidthsWhileAppearing(page: Page) {
  await page.goto(rules("appears"));
  // Settled before the press measured: 142,000 of 150,000.
  await expect(page.locator(CAP_FILL)).toHaveAttribute("width", /^94\.66/);

  const samples = page.evaluate(
    ({ selector }) =>
      new Promise<Array<string>>((resolve) => {
        const seen: Array<string> = [];

        document.addEventListener(
          "pointerdown",
          () => {
            const start = performance.now();

            const sample = () => {
              const width = document.querySelector(selector)?.getAttribute("width");

              if (width !== null && width !== undefined) {
                seen.push(width);
              }

              if (performance.now() - start < 500) {
                requestAnimationFrame(sample);
              } else {
                resolve(seen);
              }
            };

            requestAnimationFrame(sample);
          },
          { once: true, capture: true },
        );
      }),
    { selector: CAP_FILL },
  );

  await page.getByRole("button", { name: "Show again" }).click();

  return samples;
}

test.describe("EnvelopeRules", () => {
  test("a PEA near its cap shows the room left, its key date and the time until it", async ({
    page,
  }) => {
    await page.goto(rules("pea-near-its-cap"));

    const block = page.locator('[data-slot="envelope-rules"]');
    const capRow = block.locator('[data-slot="envelope-cap"]');
    const keyDateRow = block.locator('[data-slot="envelope-key-date"]');

    await expect(block).toContainText("PEA");
    await expect(capRow).toContainText("€142,000 of €150,000");
    await expect(block.getByText("€8,000 left", { exact: true })).toBeVisible();
    await expect(page.getByRole("meter", { name: "Paid in" })).toHaveAttribute(
      "aria-valuenow",
      "95",
    );
    await expect(keyDateRow).toContainText("3 February 2031");
    await expect(
      block.getByText("In 4 years and 3 months · Opened on 3 February 2026", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("meter", { name: "Key date" })).toHaveAttribute(
      "aria-valuenow",
      "14",
    );
    await expect(block.getByText("Before 5 years, a withdrawal closes the plan.")).toBeVisible();
  });

  test("life insurance has no cap: what was paid in shows without a bar", async ({ page }) => {
    await page.goto(rules("life-insurance"));
    await expect(page.locator('[data-slot="envelope-cap"]')).toContainText("€38,400");
    await expect(page.getByText("No cap", { exact: true })).toBeVisible();
    await expect(page.getByRole("meter", { name: "Paid in" })).toHaveCount(0);
    await expect(page.getByRole("meter", { name: "Key date" })).toBeVisible();
    await expect(
      page.getByText("After 8 years, the gains of a withdrawal are taxed more lightly."),
    ).toBeVisible();
  });

  test("a Livret A over its cap: nothing left, what is over said, and no key date", async ({
    page,
  }) => {
    await page.goto(rules("livret-a-over-its-cap"));
    await expect(page.locator('[data-slot="envelope-cap"]')).toContainText("€23,180 of €22,950");
    await expect(page.getByText("€0 left · €230 over the cap", { exact: true })).toBeVisible();
    await expect(page.getByRole("meter", { name: "Balance" })).toHaveAttribute(
      "aria-valuenow",
      "100",
    );
    await expect(page.locator('[data-slot="envelope-key-date"]')).toHaveCount(0);
  });

  test("an envelope of the user's own, by its name", async ({ page }) => {
    await page.goto(rules("own-envelope"));
    await expect(page.locator('[data-slot="envelope-rules"]')).toContainText("LDDS");
    await expect(page.getByText("€5,500 left", { exact: true })).toBeVisible();
    await expect(
      page.getByText("An envelope of your own: its rules are the ones you set."),
    ).toBeVisible();
  });

  test("kept by its balance, the room left is unknown", async ({ page }) => {
    await page.goto(rules("kept-by-its-balance"));

    const cap = page.locator('[data-slot="envelope-cap"]');

    // What is paid in says it is unknown beside the cap, over an empty bar of its own (#399).
    await expect(cap).toContainText("Paid inUnknown, cap of €150,000");
    await expect(cap.locator('[data-slot="envelope-bar-unknown"]')).toBeVisible();
    await expect(page.getByText(/^Room left unknown/)).toBeVisible();
    await expect(page.getByRole("meter", { name: "Paid in" })).toHaveCount(0);
    // The key date's bar stands apart, under a rule: it never reads as the share paid in.
    await expect(page.locator('[data-slot="envelope-key-date"]')).toHaveCSS(
      "border-top-style",
      "solid",
    );
    await expect(page.getByRole("meter", { name: "Key date" })).toBeVisible();
  });

  test("deposits known since a transfer only: the room left is at most, and says why", async ({
    page,
  }) => {
    await page.goto(rules("paid-in-known-since"));
    await expect(page.locator('[data-slot="envelope-cap"]')).toContainText("€525 of €150,000");
    await expect(
      page.getByText(
        "At most €149,475 left · Paid in since 3 October 2025, its first transfer: earlier deposits may be missing",
        { exact: true },
      ),
    ).toBeVisible();
  });

  test("a key date reached says so, its bar full", async ({ page }) => {
    await page.goto(rules("key-date-reached"));
    await expect(page.getByText("Reached · Opened on 30 June 2015")).toBeVisible();
    await expect(page.getByRole("meter", { name: "Key date" })).toHaveAttribute(
      "aria-valuenow",
      "100",
    );
  });

  test("writes French on a French page", async ({ page }) => {
    await page.goto(rules("french"));
    await expect(page.locator('[data-slot="envelope-cap"]')).toContainText(
      /142\s000\s€ sur 150\s000\s€/,
    );
    await expect(page.getByText(/^8\s000\s€ restants$/)).toBeVisible();
    await expect(
      page.getByText("Dans 4 ans et 3 mois · Ouverte le 3 février 2026", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Avant 5 ans, un retrait clôt le plan.")).toBeVisible();
  });

  test("its bars fill from zero when it appears, over several frames", async ({ page }) => {
    const widths = await capWidthsWhileAppearing(page);
    const values = widths.map((width) => Number.parseFloat(width));

    // From near zero, through the steps between, to its value.
    expect(new Set(widths).size).toBeGreaterThan(3);
    expect(Math.min(...values)).toBeLessThan(20);
    expect(widths.at(-1)).toMatch(/^94\.66/);
  });

  test("its bars are drawn at their value at once under reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });

    const widths = await capWidthsWhileAppearing(page);

    expect(new Set(widths).size).toBeLessThanOrEqual(2);
    expect(widths.at(-1)).toMatch(/^94\.66/);
  });
});

test.describe("EnvelopeFields", () => {
  test("a value of the law's has no way back; a changed one goes back to the rule", async ({
    page,
  }) => {
    await page.goto(fields("pea"));
    await expect(page.getByRole("group", { name: "Tax envelope" })).toBeVisible();
    await expect(page.getByLabel("Cap", { exact: true })).toHaveValue("150,000.00");
    await expect(page.getByRole("button", { name: /^Back to the rule/ })).toHaveCount(0);

    await page.getByLabel("Cap", { exact: true }).fill("120000");
    await page.getByRole("button", { name: "Back to the rule (Cap)" }).click();
    await expect(page.getByLabel("Cap", { exact: true })).toHaveValue("150,000.00");
    await expect(page.getByRole("button", { name: /^Back to the rule/ })).toHaveCount(0);
  });

  test("an envelope of the user's own shows its cap and key date once named", async ({ page }) => {
    await page.goto(fields("securities-unnamed"));
    await expect(page.getByLabel("Cap", { exact: true })).toHaveCount(0);

    await page.getByLabel("Envelope's name").fill("Employee plan");
    await expect(page.getByLabel("Cap", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Key date", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Back to the rule/ })).toHaveCount(0);
  });

  test("writes French on a French page", async ({ page }) => {
    await page.goto(fields("french"));
    await expect(page.getByRole("group", { name: "Enveloppe fiscale" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Revenir à la règle (Cap)" })).toBeVisible();
  });
});
