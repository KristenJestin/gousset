import { describe, expect, test } from "vite-plus/test";

import { statementReachOf } from "./month-rows";

describe("statementReachOf", () => {
  // Issue #508, review: a loan with a schedule expects no statement until one is imported for it,
  // as an account kept by hand (#235).
  test("a loan kept by its schedule expects no statement, one with a done import still does", () => {
    const reach = statementReachOf({
      accountIds: ["mortgage", "car-loan", "personal-loan"],
      imported: [{ accountId: "car-loan", to: "2026-10-31" }],
      statements: [{ accountId: "personal-loan", to: "2026-10-15" }],
      manual: [],
      scheduled: ["mortgage", "car-loan", "personal-loan"],
    });

    expect(reach).toEqual([
      {
        accountId: "mortgage",
        importedTo: null,
        statementTo: null,
        keptByHand: false,
        keptBySchedule: true,
      },
      {
        accountId: "car-loan",
        importedTo: "2026-10-31",
        statementTo: null,
        keptByHand: false,
        keptBySchedule: false,
      },
      {
        accountId: "personal-loan",
        importedTo: null,
        statementTo: "2026-10-15",
        keptByHand: false,
        keptBySchedule: false,
      },
    ]);
  });
});
