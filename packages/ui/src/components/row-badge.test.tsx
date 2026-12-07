import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { OperationsList } from "./operations-list";

// #474: on a narrow row a badge is its icon, its words kept (said once) for screen readers, and a
// trade's "Investment" comes first on its second line, so that it starts where the title does.

const ROWS = [
  {
    id: "market",
    day: "Nov 22",
    label: "Greenmarket",
    bankLabel: "CB GREENMARKET",
    account: "Everyday account",
    amount: { minor: -5200, currency: "EUR" },
    toReview: true,
  },
  {
    id: "refund",
    day: "Nov 19",
    label: "Pixelplay",
    account: "Everyday account",
    amount: { minor: 3000, currency: "EUR" },
    maybeRefund: true,
  },
  {
    id: "value",
    day: "Nov 18",
    label: "Balance movement",
    account: "Index plan",
    amount: { minor: 4120, currency: "EUR" },
    valueChange: true,
  },
  {
    id: "dividend",
    day: "Nov 17",
    label: "Dividend",
    account: "PEA",
    amount: { minor: 840, currency: "EUR" },
    trade: { security: "EXAMPLE WORLD INDEX UCITS ETF" },
  },
];

const markup = () =>
  renderToString(
    <OperationsList
      rows={ROWS}
      total={ROWS.length}
      onOpen={() => undefined}
      label="Operations"
      locale="en"
    />,
  );

describe("a row's badges", () => {
  it("each have an icon for a narrow row, and keep their words, said once", () => {
    const written = markup();

    expect(written.match(/data-slot="row-badge-icon"/g)).toHaveLength(3);

    for (const words of ["To review", "Maybe a refund", "Change in value"]) {
      expect(written.split(`>${words}<`)).toHaveLength(2);
    }
  });

  it("leave a trade's Investment first under its title, before the security", () => {
    const written = markup();

    expect(written.indexOf('data-slot="investment-mark"')).toBeGreaterThan(-1);
    expect(written.indexOf('data-slot="investment-mark"')).toBeLessThan(
      written.indexOf('data-slot="operation-security"'),
    );
  });
});
