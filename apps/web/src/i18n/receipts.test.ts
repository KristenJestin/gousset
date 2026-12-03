import { m } from "@gousset/i18n/messages";
import { describe, expect, test } from "vite-plus/test";

import { receiptRefusalMessage, receiptRoom } from "./receipts";

// A receipt refused (#217) is said in the user's words, naming the limit it passed. Their French is
// checked with every message's (`packages/i18n`).
describe("a receipt's refusals, as a page says them", () => {
  test("a file too large names its size and the limit", () => {
    expect(
      receiptRefusalMessage({ refused: "RECEIPT_TOO_LARGE", bytes: 63_000_000, limit: 50_000_000 }),
    ).toBe("This file is 63 MB; a receipt can be at most 50 MB.");
    expect(
      receiptRefusalMessage({ refused: "RECEIPT_TOO_LARGE", bytes: null, limit: 50_000_000 }),
    ).toBe("This file is too large: a receipt can be at most 50 MB.");
  });

  test("a quota reached names what it holds", () => {
    expect(receiptRefusalMessage({ refused: "RECEIPT_QUOTA", kind: "count", limit: 2000 })).toBe(
      "You have reached the limit of receipts (2,000): delete one to attach another.",
    );
    expect(
      receiptRefusalMessage({ refused: "RECEIPT_QUOTA", kind: "bytes", limit: 2_000_000_000 }),
    ).toBe(
      "This receipt would pass the space you may use for receipts (2,000 MB): delete one to attach another.",
    );
  });

  test("the room left is said in one line, or that there is none", () => {
    expect(receiptRoom({ count: 1998, bytes: 1_900_000_000 })).toBe(
      "Receipts left: 1,998, space left: 1,900 MB.",
    );
    expect(receiptRoom({ count: 1, bytes: 12_000_000 })).toBe(
      "Receipts left: 1, space left: 12 MB.",
    );
    expect(receiptRoom({ count: 0, bytes: 500 })).toBe(
      "You have no room left: delete a receipt to attach another.",
    );
  });

  test("a file of another kind names the kinds the installation takes", () => {
    expect(
      receiptRefusalMessage({ refused: "RECEIPT_TYPE", allowed: ["pdf", "jpeg", "png", "heic"] }),
      // As every list of the interface is written in English (`Intl.ListFormat`).
    ).toBe("Only PDF, JPEG, PNG, and HEIC files can be attached.");
    expect(receiptRefusalMessage({ refused: "RECEIPT_TYPE", allowed: ["pdf"] })).toBe(
      "Only PDF files can be attached.",
    );
  });

  test("each code has its own message", () => {
    const said = (
      [
        "RECEIPT_EMPTY",
        "LINE_NOT_FOUND",
        "LINE_FROM_BALANCE",
        "SUBJECT_NOT_FOUND",
        "RECEIPT_NOT_FOUND",
        "RECEIPT_UNAVAILABLE",
        "UPLOAD_FAILED",
        "SIGN_IN_REQUIRED",
        "PASSWORD_CHANGE_REQUIRED",
      ] as const
    ).map((refused) => receiptRefusalMessage({ refused }));

    expect(said).not.toContain(m.errorUnknown());
    expect(new Set(said).size).toBe(said.length);
  });
});
