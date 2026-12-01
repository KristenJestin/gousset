import { Result } from "effect";
import { describe, expect, test } from "vite-plus/test";

import {
  MAX_INSTITUTION_NAME,
  bankNamed,
  institutionName,
  institutionNamed,
  mergedLook,
} from "./names";

// The institutions' names and a merge's look (#209). Every bank here is made up.

/** The name kept, or why it is refused. */
function nameOrReason(name: string): string {
  const named = institutionName(name);

  return Result.isFailure(named) ? named.failure.reason : named.success;
}

describe("an institution's name", () => {
  test("is trimmed, and refused blank or over 100 characters", () => {
    const longest = "N".repeat(MAX_INSTITUTION_NAME);

    expect(nameOrReason("  Riverside Bank ")).toBe("Riverside Bank");
    expect(nameOrReason("   ")).toBe("blank");
    expect(nameOrReason(` ${longest} `)).toBe(longest);
    expect(nameOrReason(`${longest}N`)).toBe("too_long");
  });
});

describe("the bank an account names", () => {
  test("is trimmed, and none for null, left out or blank", () => {
    expect(bankNamed("  Harbor Broker ")).toBe("Harbor Broker");
    expect(bankNamed("   ")).toBeNull();
    expect(bankNamed("")).toBeNull();
    expect(bankNamed(null)).toBeNull();
    expect(bankNamed(undefined)).toBeNull();
  });

  test("is the institution of that very name: names that only look alike are two", () => {
    const institutions = [
      { id: "b1", name: "Northbank" },
      { id: "b2", name: "NorthBank" },
      { id: "b3", name: "Riverside Bank" },
    ];

    expect(institutionNamed("Northbank", institutions)?.id).toBe("b1");
    expect(institutionNamed("NorthBank", institutions)?.id).toBe("b2");
    expect(institutionNamed("Riverside Bank", institutions)?.id).toBe("b3");
    expect(institutionNamed("northbank", institutions)).toBeUndefined();
    expect(institutionNamed("Harbor Broker", institutions)).toBeUndefined();
  });
});

describe("a merge's look", () => {
  const kept = { color: "teal", logoSha: "ab".repeat(32) };
  const merged = { color: "pink", logoSha: "cd".repeat(32) };
  const plain = { color: null, logoSha: null };

  test("the institution kept keeps its own colour and logo", () => {
    expect(mergedLook(kept, merged)).toEqual({ color: "teal", takesLogo: false });
    expect(mergedLook(kept, plain)).toEqual({ color: "teal", takesLogo: false });
  });

  test("and takes the merged one's when it has none", () => {
    const noLogo = { ...kept, logoSha: null };
    const noColor = { ...kept, color: null };

    expect(mergedLook(plain, merged)).toEqual({ color: "pink", takesLogo: true });
    expect(mergedLook(noLogo, merged)).toEqual({ color: "teal", takesLogo: true });
    expect(mergedLook(noColor, merged)).toEqual({ color: "pink", takesLogo: false });
  });

  test("and has nothing to take from a merged one with neither", () => {
    expect(mergedLook(plain, plain)).toEqual({ color: null, takesLogo: false });
  });
});
