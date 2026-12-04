import { describe, expect, it } from "vite-plus/test";

import { namesTheBank } from "./bank-lines";

// Issue #418: the operations that name no one by their label, and are the account's own bank's
// doing. Every label is invented.

describe("namesTheBank", () => {
  it("is true for a loan's instalment, a bank fee and interest", () => {
    expect(namesTheBank("ECH PRET 0001234567801")).toBe(true);
    expect(namesTheBank("F COTISATION CARTE")).toBe(true);
    expect(namesTheBank("FRAIS TENUE DE COMPTE")).toBe(true);
    expect(namesTheBank("INTERETS")).toBe(true);
  });

  it("is false for a line that names a merchant, a transfer or a withdrawal", () => {
    expect(namesTheBank("CB RIVERSIDE MARKET")).toBe(false);
    expect(namesTheBank("FNAC PARIS")).toBe(false);
    expect(namesTheBank("VIR DE EPARGNE")).toBe(false);
    expect(namesTheBank("RETRAIT DAB 12/04")).toBe(false);
  });
});
