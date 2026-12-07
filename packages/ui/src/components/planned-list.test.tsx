import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { PlannedList, PlannedListItem } from "./planned-list";

// #485: what a row of the planned payments says, in the server's markup as in the browser's. Where
// it sits and what a width leaves out are checked in a browser (`e2e/planned-list.e2e.ts`).

const row = (props: { account?: string; shortAmount?: string }) =>
  renderToString(
    <PlannedList label="Your planned payments">
      <PlannedListItem
        href="#salary"
        name="Salary - Example Corp"
        rhythm="monthly, on the 1st"
        next="Apr 1"
        amount="about +€2,150.00 ±5%"
        latest={{ label: "paid", tone: "done", detail: "Mar 1 · €2,148.60" }}
        {...props}
      />
    </PlannedList>,
  );

/** The words a markup shows or says, its tags and React's comments taken out. */
const textOf = (markup: string) => markup.replaceAll(/<!-- -->|<[^>]*>/g, "");

describe("a row of the planned payments", () => {
  it("shows an approximate amount as ≈ and says it in words to screen readers", () => {
    const markup = row({ shortAmount: "≈ +€2,150.00 ±5%" });

    expect(markup).toMatch(/<span aria-hidden="true">≈ \+€2,150\.00 ±5%<\/span>/);
    expect(markup).toMatch(/<span class="sr-only">about \+€2,150\.00 ±5%<\/span>/);
  });

  it("says the account beside the rhythm only when it is given one", () => {
    expect(textOf(row({ account: "Everyday account" }))).toContain(
      "Everyday account · monthly, on the 1st",
    );
    expect(textOf(row({}))).toContain("monthly, on the 1st");
    expect(textOf(row({}))).not.toContain("· monthly");
    expect(textOf(row({}))).not.toContain("Account");
  });

  it("keeps the latest occurrence's detail for screen readers, its chip alone shown", () => {
    expect(row({})).toMatch(/<span class="sr-only">Mar 1 · €2,148\.60<\/span>/);
  });

  it("keeps the card behind the state's chip, so that a hovered row does not darken it", () => {
    expect(row({})).toMatch(/<span class="[^"]*\bbg-card\b[^"]*"><span data-slot="status-chip"/);
  });
});
