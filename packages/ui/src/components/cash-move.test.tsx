import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { AccountLines } from "./account-lines";
import { OperationsList } from "./operations-list";

// #482: a deposit's or a withdrawal's cash line says under its name the other account of its
// transfer, or that none is paired yet; paired, "Transfer" stands where a category would.

const ROWS = [
  {
    id: "withdrawal",
    day: "Mar 9",
    label: "Withdrawal",
    account: "PEA",
    amount: { minor: -5000, currency: "EUR" },
    avatar: { name: "Northbroker" },
    category: "Other",
    cashMove: { transfer: "No transfer paired yet", paired: false },
  },
  {
    id: "deposit",
    day: "Mar 2",
    label: "Deposit",
    account: "PEA",
    amount: { minor: 30_000, currency: "EUR" },
    avatar: { name: "Northbroker" },
    cashMove: { transfer: "from Everyday account", paired: true },
  },
  {
    id: "current-side",
    day: "Mar 2",
    label: "VIR S/ PEA 0000000000",
    account: "Everyday account",
    amount: { minor: -30_000, currency: "EUR" },
    // #557: a transfer's side on a current account reads the same, with its own label.
    cashMove: { transfer: "to PEA", paired: true },
  },
];

/** The words of each `data-slot="operation-transfer"` or alike, in order. */
const wordsOf = (markup: string, slot: string) =>
  [...markup.matchAll(new RegExp(`data-slot="${slot}"[^>]*>([^<]*)<`, "g"))].map((each) => each[1]);

describe("a deposit's or a withdrawal's cash line", () => {
  it("says its transfer under its name in the operations, and Transfer in the category's place", () => {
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

    expect(wordsOf(markup, "operation-transfer")).toEqual([
      "No transfer paired yet",
      "from Everyday account",
      "to PEA",
    ]);
    // Only the paired ones: the other keeps its category, as it counts in its month, and each mark
    // has the transfer icon.
    expect(wordsOf(markup, "operation-transfer-mark")).toEqual(["Transfer", "Transfer"]);
    expect(markup.match(/data-slot="operation-transfer-icon"/g)).toHaveLength(2);
    expect(markup).toContain("Other");
  });

  it("says the same in an account's lines", () => {
    const markup = renderToString(<AccountLines rows={ROWS} locale="en" />);

    expect(wordsOf(markup, "account-line-transfer")).toEqual([
      "No transfer paired yet",
      "from Everyday account",
      "to PEA",
    ]);
    expect(wordsOf(markup, "account-line-transfer-mark")).toEqual(["Transfer", "Transfer"]);
  });
});
