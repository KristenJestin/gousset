import { Result } from "effect";
import { describe, expect, test } from "vite-plus/test";

import { checkHandPrice } from "./hand-prices";

// A price entered by hand (#251): a day of the calendar, never after today, and a price checked as
// a quantity is, above zero. Every price is invented.

const TODAY = "2026-11-30";

const checked = (day: string, price: string) =>
  Result.match(checkHandPrice({ day, price }, TODAY), {
    onSuccess: (each) => `${each.day} ${each.price}`,
    // A refusal of the day has a reason; one of the price, the text given.
    onFailure: (refused) =>
      "reason" in refused ? `refused: ${refused.reason}` : "InvalidQuantity",
  });

describe("checkHandPrice", () => {
  test("keeps a price as Postgres writes it, a comma read as the point", () => {
    expect(checked("2026-11-27", "112,4500")).toBe("2026-11-27 112.45");
    expect(checked(TODAY, " 98 ")).toBe("2026-11-30 98");
  });

  test("refuses a day after today, and a day off the calendar", () => {
    expect(checked("2026-12-01", "100")).toBe("refused: future");
    expect(checked("2026-02-30", "100")).toBe("refused: day");
    expect(checked("30/11/2026", "100")).toBe("refused: day");
  });

  test("refuses a price that is no exact decimal above zero", () => {
    expect(checked(TODAY, "0")).toBe("InvalidQuantity");
    expect(checked(TODAY, "-5")).toBe("InvalidQuantity");
    expect(checked(TODAY, "1.12345678901")).toBe("InvalidQuantity");
  });
});
