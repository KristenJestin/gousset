import { describe, expect, test } from "vite-plus/test";

import { MAX_ZIP_BYTES, MAX_ZIP_ENTRIES, zipFits } from "./zip-stream";
import type { ZipEntry } from "./zip-stream";

// fflate writes no zip64 (#217's review): past 65,534 entries or 4 GiB the archive would come out
// corrupt, so a zip that may not fit is refused before a byte is written. The sizes are given, no
// file is read: nothing here writes gigabytes.

const never = () => Promise.reject(new Error("a zip that is only weighed opens no file"));

const receipt = (index: number, bytes: number): ZipEntry => ({
  path: `${index}/scan.pdf`,
  bytes,
  open: never,
});

describe("a zip that may not fit is known before it is written", () => {
  test("receipts of a few gigabytes fit, up to the limit with their headers", () => {
    expect(zipFits([receipt(1, 3 * 2 ** 30)])).toBe(true);
    expect(zipFits([receipt(1, MAX_ZIP_BYTES - 200)])).toBe(true);
  });

  test("past 4 GiB with their headers, they do not", () => {
    expect(zipFits([receipt(1, MAX_ZIP_BYTES)])).toBe(false);
    expect(zipFits(Array.from({ length: 1000 }, (_, index) => receipt(index, 5_000_000)))).toBe(
      false,
    );
    expect(zipFits([receipt(1, 2 ** 31), receipt(2, 2 ** 31)])).toBe(false);
  });

  test("a file made in memory weighs its bytes", () => {
    const content = new Uint8Array(1024);

    expect(zipFits([{ path: "rows.json", content }, receipt(1, MAX_ZIP_BYTES - 1000)])).toBe(false);
    expect(zipFits([{ path: "rows.json", content }, receipt(1, MAX_ZIP_BYTES - 1000 - 1024)])).toBe(
      true,
    );
  });

  test(`at most ${MAX_ZIP_ENTRIES} entries`, () => {
    const entries = Array.from({ length: MAX_ZIP_ENTRIES }, (_, index) => receipt(index, 10));

    expect(zipFits(entries)).toBe(true);
    expect(zipFits([...entries, receipt(MAX_ZIP_ENTRIES, 10)])).toBe(false);
  });

  test("the limit leaves room below 4 GiB", () => {
    expect(MAX_ZIP_BYTES).toBeLessThan(2 ** 32);
  });
});
