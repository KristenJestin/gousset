import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { AccountLines } from "./account-lines";
import { OperationsList } from "./operations-list";

// #455: a trade's cash line reads as the trade, the security's name beneath, and says "Investment"
// where a category would be, which is no filter; the server's markup as the browser's.

const FUND = "EXAMPLE WORLD INDEX UCITS ETF - Acc EUR ACC";

const ROWS = [
  {
    id: "purchase",
    day: "Mar 12",
    label: "Purchase · 20 units",
    account: "PEA",
    amount: { minor: -12_200, currency: "EUR" },
    avatar: { name: "Northbroker" },
    trade: { security: FUND },
  },
  {
    id: "deposit",
    day: "Mar 2",
    label: "VERSEMENT",
    account: "PEA",
    amount: { minor: 50_000, currency: "EUR" },
    category: "Other",
  },
];

const marksIn = (markup: string) =>
  markup.match(/<span[^>]*data-slot="investment-mark"[^>]*>/g) ?? [];

const expectNamed = (markup: string) => {
  for (const mark of marksIn(markup)) {
    expect(mark).toContain('role="img"');
    expect(mark).toContain('tabindex="0"');
    expect(mark).toContain('aria-label="Investment: counts in no month&#x27;s figure"');
  }
};

describe("a trade's cash line", () => {
  it("names its security and says Investment in the operations, in place of a category", () => {
    const markup = renderToString(
      <OperationsList
        rows={ROWS}
        total={ROWS.length}
        onOpen={() => undefined}
        label="Operations"
        locale="en"
        withAvatars
        withCategory
      />,
    );

    expect(markup).toContain("Purchase · 20 units");
    expect(markup).toContain(FUND);
    // In the category's column, and under the name for a list too narrow for it.
    expect(marksIn(markup)).toHaveLength(2);
    expectNamed(markup);
  });

  it("names its security and says Investment in an account's lines", () => {
    const markup = renderToString(<AccountLines rows={ROWS} locale="en" />);

    expect(markup).toContain(FUND);
    expect(marksIn(markup)).toHaveLength(1);
    expectNamed(markup);
  });
});
