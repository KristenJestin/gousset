import { expect, test } from "@playwright/test";

const story = (id: string) => `/iframe.html?id=accounts-${id}&viewMode=story`;

test.describe("LoanSchedule", () => {
  // The list a phone shows in its place is read at a phone's width, set by its own test.
  test.skip(({ isMobile }) => isMobile, "A phone lists the instalments: no table");

  test("shows three instalments on each side of today, each paid, unmatched or to come", async ({
    page,
  }) => {
    await page.goto(story("loanschedule--default"));

    const table = page.getByRole("table");

    // Two header rows' worth: the column names and today's line, then six instalments.
    await expect(table.getByRole("row")).toHaveCount(8);
    await expect(table.getByText("Today, 30 Nov. 2026")).toBeVisible();
    await expect(table.getByText("ECH PRET 0001234")).toHaveCount(2);
    await expect(table.getByText("No line matched")).toHaveCount(1);
    await expect(table.getByText("To come")).toHaveCount(3);
  });

  test("a press shows the earlier, then the later, instalments, at once", async ({ page }) => {
    await page.goto(story("loanschedule--default"));

    const table = page.getByRole("table");

    await page.getByRole("button", { name: "Show the 8 earlier instalments" }).click();
    await expect(table.getByRole("row")).toHaveCount(16);
    await expect(page.getByRole("button", { name: /earlier instalments/ })).toHaveCount(0);

    // Motion: none of its own; the rows unfolded are there at once, nothing moving in them.
    const moving = await table.evaluate((node) => {
      const animations = node.getAnimations({ subtree: true });

      return animations.filter(({ playState }) => playState === "running").length;
    });

    expect(moving).toBe(0);
    await page.getByRole("button", { name: "Show the 10 later instalments" }).click();
    await expect(table.getByRole("row")).toHaveCount(26);
  });

  test("its button asks to replace the schedule", async ({ page }) => {
    await page.goto(story("loanschedule--default"));
    await page.getByRole("button", { name: "Replace the schedule" }).click();
    await expect(page.getByTestId("replaced")).toHaveText("Replace pressed: 1");
  });

  test("on a phone, a list in place of the table", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(story("loanschedule--phone"));
    await expect(page.getByRole("table")).toBeHidden();

    const list = page.getByRole("list", { name: "Instalments" });

    await expect(list.getByRole("listitem")).toHaveCount(7);
  });

  test("writes French", async ({ page }) => {
    await page.goto(story("loanschedule--french"));
    const table = page.getByRole("table");

    await expect(table.getByRole("columnheader", { name: "Mensualité" })).toBeVisible();
    await expect(table.getByText("À venir")).toHaveCount(3);
  });
});

test.describe("LoanScheduleSheet", () => {
  test("reads the table first, then saves it once read", async ({ page }) => {
    await page.goto(story("loanschedulesheet--blank"));

    const sheet = page.getByRole("dialog", { name: "Replace the schedule" });

    await sheet.getByRole("button", { name: "Read the table" }).click();
    await expect(page.getByTestId("events")).toHaveText("read");
    await page.goto(story("loanschedulesheet--read"));
    await expect(sheet.getByRole("region", { name: "What was read" })).toContainText(
      "240 instalments read",
    );
    await sheet.getByRole("button", { name: "Save the schedule" }).click();
    await expect(page.getByTestId("events")).toHaveText("save");
  });

  test("says a table starts mid-loan by a tick, and reads it as such (#396)", async ({ page }) => {
    await page.goto(story("loanschedulesheet--blank"));

    const sheet = page.getByRole("dialog", { name: "Replace the schedule" });
    const tick = sheet.getByRole("checkbox", { name: "The table starts mid-loan" });

    await expect(tick).not.toBeChecked();
    await tick.click();
    await expect(tick).toBeChecked();
    await expect(page.getByTestId("events")).toHaveText("mid-loan on");
    await page.goto(story("loanschedulesheet--read-mid-loan"));
    await expect(sheet.getByRole("region", { name: "What was read" })).toContainText(
      "Capital left on 5 Aug. 2026 €132,720.14",
    );
    await expect(sheet.getByRole("region", { name: "What was read" })).not.toContainText(
      "Borrowed",
    );
  });

  test("a refusal is said under the text, which is invalid", async ({ page }) => {
    await page.goto(story("loanschedulesheet--refused"));

    const text = page.getByLabel("The table, pasted");

    await expect(text).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText(/^Row 3: the instalment is not/)).toBeVisible();
  });
});
