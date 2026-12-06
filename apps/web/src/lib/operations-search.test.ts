import { NO_OPERATIONS_FILTERS } from "@gousset/ui/lib/operations";
import { Schema } from "effect";
import { describe, expect, test } from "vite-plus/test";

import {
  OperationsSearch,
  filtersKey,
  filtersOf,
  lineFiltersOf,
  searchOf,
} from "./operations-search";

const decode = Schema.decodeUnknownSync(OperationsSearch);

describe("operations-search", () => {
  test("reads the older month address as the month's first to last day, February of a leap year too", () => {
    expect(filtersOf(decode({ month: "2025-02" }))).toMatchObject({
      from: "2025-02-01",
      to: "2025-02-28",
    });
    expect(filtersOf(decode({ month: "2024-02" }))).toMatchObject({
      from: "2024-02-01",
      to: "2024-02-29",
    });
    expect(filtersOf(decode({ month: "2026-12" }))).toMatchObject({ to: "2026-12-31" });
    // Days of its own win over the month.
    expect(filtersOf(decode({ month: "2025-02", from: "2025-02-10" }))).toMatchObject({
      from: "2025-02-10",
      to: null,
    });
  });

  test("drops what it cannot read, and reads a typed number as the text typed", () => {
    const search = decode({
      q: 12,
      account: "not an id",
      from: "2026-02-30",
      min: 12.5,
      review: "yes",
      line: "nope",
      month: "2026-13",
    });

    expect(filtersOf(search)).toEqual({ ...NO_OPERATIONS_FILTERS, search: "12", min: "12.5" });
    expect(search.line).toBeUndefined();
  });

  test("reads the merchant and the category of the address, and drops an id it cannot read (#415)", () => {
    const merchant = "0b3a8c1e-5f4d-4e0a-9c1b-2d7e6f8a9b01";
    const category = "7c1d2e3f-4a5b-4c6d-8e7f-90a1b2c3d4e5";

    const values = filtersOf(decode({ merchant, category }));

    expect(values).toEqual({
      ...NO_OPERATIONS_FILTERS,
      merchantId: merchant,
      categoryId: category,
    });
    expect(lineFiltersOf(values)).toMatchObject({ merchantId: merchant, categoryId: category });

    const search = searchOf(values, undefined);

    expect([search.merchant, search.category]).toEqual([merchant, category]);
    expect(filtersKey(filtersOf(search))).toBe(filtersKey(values));
    expect(filtersKey(values)).not.toBe(filtersKey(NO_OPERATIONS_FILTERS));
    expect(filtersOf(decode({ merchant: "riverside", category: 12 }))).toEqual(
      NO_OPERATIONS_FILTERS,
    );
  });

  test("cuts words and amounts longer than the server reads to its 200 characters", () => {
    const long = "a".repeat(201);
    const search = decode({ q: long, min: "1".repeat(250), max: "2".repeat(200) });

    expect(search.q).toBe("a".repeat(200));
    expect(search.min).toBe("1".repeat(200));
    expect(search.max).toBe("2".repeat(200));
    expect(lineFiltersOf(filtersOf(search)).text).toHaveLength(200);
  });

  test("puts the filters in the address and back, leaving out what is not set", () => {
    const values = {
      ...NO_OPERATIONS_FILTERS,
      search: "greenmarket",
      from: "2026-10-01",
      max: "50",
      toReview: true,
    };

    const search = searchOf(values, undefined);

    expect(Object.entries(search).filter(([, value]) => value !== undefined)).toEqual([
      ["q", "greenmarket"],
      ["from", "2026-10-01"],
      ["max", 50],
      ["review", true],
    ]);
    expect(filtersKey(filtersOf(search))).toBe(filtersKey(values));
    expect(lineFiltersOf(values)).toMatchObject({
      text: "greenmarket",
      from: "2026-10-01",
      amountMax: "50",
      toReview: true,
    });
  });

  test("keeps a subject's filter in the address and sends it to the server (#37)", () => {
    const van = "0190a1b2-0000-7000-8000-000000000037";
    const search = decode({ subject: van, from: "2026-10-01", to: "2026-10-31" });
    const values = filtersOf(search);

    expect(values).toMatchObject({ subjectId: van, from: "2026-10-01", to: "2026-10-31" });
    expect(searchOf(values, undefined).subject).toBe(van);
    expect(lineFiltersOf(values)).toMatchObject({ subjectId: van });
    // Another subject is another list.
    expect(filtersKey(values)).not.toBe(filtersKey({ ...values, subjectId: null }));
    // An id the address cannot read opens the page without that filter.
    expect(filtersOf(decode({ subject: "the van" })).subjectId).toBeNull();
  });

  test("writes an amount that is a plain number as a number, so the address reads ?min=100", () => {
    const search = searchOf({ ...NO_OPERATIONS_FILTERS, min: "100", max: "12.50" }, undefined);

    // The router quotes a string that looks like a number (`?min=%22100%22`); a number it does not.
    expect(search.min).toBe(100);
    // Written otherwise than the number reads back: kept as typed.
    expect(search.max).toBe("12.50");
    expect(filtersOf(search)).toMatchObject({ min: "100", max: "12.50" });
  });
});
