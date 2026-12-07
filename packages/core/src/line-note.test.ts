import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";

import { MAX_NOTE, joinedNotes, noteLength, noteOf } from "./line-note";

describe("a line's note (#457)", () => {
  test("is trimmed, and nothing but space is no note", () => {
    expect(noteOf("  Skyforge + Tide Runner \n")).toBe("Skyforge + Tide Runner");
    expect(noteOf("")).toBeNull();
    expect(noteOf(" \n\t ")).toBeNull();
  });

  test("counts its characters as the database does, an emoji once", () => {
    expect(noteLength("🎮".repeat(MAX_NOTE))).toBe(500);
  });

  test("two notes that meet on one expense are both kept, the expense's first", () => {
    expect(joinedNotes("two games", "invoice 2026-118")).toBe("two games · invoice 2026-118");
    expect(joinedNotes(null, "invoice 2026-118")).toBe("invoice 2026-118");
    expect(joinedNotes("two games", null)).toBe("two games");
    expect(joinedNotes("two games", "two games")).toBe("two games");
    expect(joinedNotes(null, null)).toBeNull();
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
