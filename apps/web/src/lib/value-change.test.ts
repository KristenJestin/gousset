import { MINUS } from "@gousset/ui/lib/money";
import { describe, expect, test } from "vite-plus/test";

import { valueChangeNote } from "./value-change";

const eur = (minor: number) => ({ minor, currency: "EUR" });

const change = {
  accountId: "account-1",
  account: "Securities account",
  since: "2026-03-02",
  notedOn: "2026-11-25",
  amount: eur(6420),
};

describe("valueChangeNote", () => {
  test("says the change in value apart, signed, with the day it counts from (#270)", () => {
    expect(valueChangeNote(change, "en")).toBe(
      "Investments, Securities account: +€64.20 in value since March 2, 2026",
    );
  });

  test("counts from the account's opening when it has no day", () => {
    expect(valueChangeNote({ ...change, since: null, amount: eur(-2000) }, "en")).toBe(
      `Investments, Securities account: ${MINUS}€20.00 in value since it was opened`,
    );
  });
});
