import { afterEach, describe, expect, test } from "vite-plus/test";

import { dayRange, longDay, monthLabel, separatorMonth, shortDay } from "./account-day";

// A bank day has no time zone: it is parsed as UTC midnight and must be formatted in UTC too
// (docs/data-model.md, "Dates"), or a reader west of the bank sees the day before. `TZ` is read by
// Node's `Intl` for the machine's own zone: setting it to one west of UTC during the test is what
// would reveal the bug, without depending on whatever zone actually runs this test.

const WESTERN_ZONE = "Pacific/Honolulu"; // UTC−10

function inWesternZone<T>(run: () => T): T {
  const original = process.env["TZ"];

  process.env["TZ"] = WESTERN_ZONE;

  try {
    return run();
  } finally {
    if (original === undefined) {
      delete process.env["TZ"];
    } else {
      process.env["TZ"] = original;
    }
  }
}

afterEach(() => {
  delete process.env["TZ"];
});

describe("account-day", () => {
  test("names a bank day by itself, never the day before, in a zone west of UTC", () => {
    inWesternZone(() => {
      expect(shortDay("2026-11-01", "en", "2026-11")).toBe("Nov 1");
      expect(longDay("2026-11-01", "en")).toBe("November 1, 2026");
      expect(monthLabel("2026-11-01", "en")).toBe("November");
    });
  });

  // On a list over several years, "Jan 24" and "Jan 25" may be ten years apart (#288).
  test("writes a day's year only when it is not the current month's", () => {
    expect(shortDay("2026-01-23", "en", "2026-11")).toBe("Jan 23");
    expect(shortDay("2024-01-23", "en", "2026-11")).toBe("Jan 23, 2024");
    expect(shortDay("2026-01-23", "fr", "2026-11")).toBe("23 janv.");
    expect(shortDay("2024-01-23", "fr", "2026-11")).toBe("23 janv. 2024");
  });

  // A list of lines says where each month starts (#456).
  test("names a line's month, with its year only when it is not the current one", () => {
    inWesternZone(() => {
      expect(separatorMonth("2026-03-01", "en", "2026-03")).toBe("March");
      expect(separatorMonth("2025-12-31", "en", "2026-03")).toBe("December 2025");
      expect(separatorMonth("2026-03-01", "fr", "2026-03")).toBe("mars");
      expect(separatorMonth("2025-12-31", "fr", "2026-03")).toBe("décembre 2025");
    });
  });

  // The server and the browser format a range with their own ICU: Node puts thin spaces around
  // the dash where Chromium puts plain ones, and a page whose text differs from the server's is
  // drawn again from nothing once it runs (React's error #418), its line detail with it.
  test("writes a period with plain spaces, as every engine does", () => {
    expect(dayRange("2026-11-04", "2026-11-06", "en")).toBe("Nov 4 – 6, 2026");
    expect(dayRange("2026-10-01", "2026-11-30", "en")).toBe("Oct 1 – Nov 30, 2026");
  });
});
