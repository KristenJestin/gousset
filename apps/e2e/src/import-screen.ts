import type { Page } from "@playwright/test";

// The import screen's files (#510), as the scenarios find them: those waiting for an answer, each
// with its question, and those imported, one line each.

/** A file waiting for the user, by its name. */
export const waitingFile = (page: Page, file: string) =>
  page.locator('[data-slot="import-waiting-file"]').filter({ hasText: file });

/**
 * The questions a waiting file asks, in the screen's words, and the component that asks each: one
 * question on one line (`ImportPrompt`), or one field per security (`ImportIsins`).
 */
const QUESTIONS = {
  account: { slot: "import-prompt", text: "This file does not say which account it belongs to." },
  columns: {
    slot: "import-prompt",
    text: "Gousset could not tell on its own how to read this file's columns.",
  },
  isins: { slot: "import-isins", text: "This file names its securities without their ISIN." },
} as const;

/** A waiting file's question: its account to choose, its CSV's columns, its securities' ISINs. */
export const question = (page: Page, which: keyof typeof QUESTIONS) =>
  page.locator(`[data-slot="${QUESTIONS[which].slot}"]`).filter({ hasText: QUESTIONS[which].text });

/** A file imported, by its name: one line, newest first. */
export const importedFile = (page: Page, file: string) =>
  page.locator('[data-slot="import-done"]').filter({ hasText: file });

/** A figure of the newest import of the file: "6 new", "0 already known", "1 to review". */
export const importedFigure = (page: Page, file: string, which: "added" | "known" | "review") =>
  importedFile(page, file).first().locator(`[data-figure="${which}"]`);

/** Undoes an import of the file from its line's menu: its newest, or its oldest with `last`. */
export async function undoImport(page: Page, file: string, which: "first" | "last" = "first") {
  const rows = importedFile(page, file);
  const row = which === "first" ? rows.first() : rows.last();

  await row.getByRole("button", { name: `Actions of ${file}` }).click();
  await page.getByRole("menuitem", { name: "Undo this import" }).click();
}
