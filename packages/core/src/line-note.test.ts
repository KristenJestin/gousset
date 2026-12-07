import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";

import { MAX_NOTE, noteLength, noteOf } from "./line-note";

describe("a line's note (#457)", () => {
  test("is trimmed, and nothing but space is no note", () => {
    expect(noteOf("  Skyforge + Tide Runner \n")).toBe("Skyforge + Tide Runner");
    expect(noteOf("")).toBeNull();
    expect(noteOf(" \n\t ")).toBeNull();
  });

  test("counts its characters as the database does, an emoji once", () => {
    expect(noteLength("🎮".repeat(MAX_NOTE))).toBe(500);
  });

  test("holds no NUL character, which the database refuses", () => {
    expect(noteOf("two\u0000 games")).toBe("two games");
    expect(noteOf(" \u0000 ")).toBeNull();
  });

  test("a note read twice is the same note", () => {
    fc.assert(
      fc.property(fc.string(), (typed) => {
        const note = noteOf(typed);

        expect(noteOf(note ?? "")).toBe(note);
      }),
    );
  });
});
