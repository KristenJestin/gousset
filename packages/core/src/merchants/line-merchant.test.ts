import { describe, expect, test } from "vite-plus/test";
import { hasKeyIn, labelsOfKeys } from "./line-merchant";
import { merchantKey } from "./labels";

const LINES = [
  { label: "CB RIVERSIDE BAKERY 12/11", counterpartyName: null },
  { label: "CARD PAYMENT RIVERSIDE BAKERY LAKESIDE", counterpartyName: null },
  { label: "VIR SEPA 8841", counterpartyName: "Riverside Bakery" },
  { label: "CB CORNER GARAGE 03/11", counterpartyName: null },
  { label: "FRAIS TENUE DE COMPTE", counterpartyName: null },
  { label: "CB CORNER GARAGE 03/11", counterpartyName: "Corner Garage" },
];

describe("labelsOfKeys", () => {
  const keys = new Set(
    LINES.flatMap((line) => {
      const key = merchantKey(line.label, line.counterpartyName);

      return key !== null && /bakery/i.test(key) ? [key] : [];
    }),
  );

  test("finds, through the labels, the same lines as reading every line's key", () => {
    const wanted = LINES.filter((line) => hasKeyIn(line, keys));
    const labels = new Set(labelsOfKeys(LINES, keys));
    const ofLabels = LINES.filter((line) => labels.has(line.label));
    const read = ofLabels.filter((line) => hasKeyIn(line, keys));

    expect(wanted.length).toBeGreaterThan(0);
    expect(read).toEqual(wanted);
  });

  test("names no label for keys no line has", () => {
    expect(labelsOfKeys(LINES, new Set(["no such shop"]))).toEqual([]);
    expect(labelsOfKeys(LINES, new Set())).toEqual([]);
  });
});
